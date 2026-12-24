package expo.modules.geminisocket

import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.text.Selection
import android.util.Base64
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.widget.EditText
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.launch
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.InetSocketAddress
import java.net.SocketTimeoutException
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CharsetDecoder
import java.nio.charset.CodingErrorAction
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.KeyManager
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.SSLSocket
import javax.net.ssl.X509TrustManager

private const val MAX_BYTES = 32 * 1024 * 1024 // room for short videos

// Gemini capsules almost always use self-signed certs (TOFU model), so we accept
// any certificate here; JS pins fingerprints per host (trust-on-first-use, tofu.ts).
private object AcceptAll : X509TrustManager {
  override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {}
  override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {}
  override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

private fun pemBody(pem: String): ByteArray =
  Base64.decode(pem.replace(Regex("-----[A-Z ]+-----"), "").replace(Regex("\\s"), ""), Base64.DEFAULT)

/** Key managers presenting one client certificate (a Gemini "identity"). */
private fun keyManagersFor(certPem: String, keyPem: String): Array<KeyManager> {
  val cert = CertificateFactory.getInstance("X.509")
    .generateCertificate(ByteArrayInputStream(certPem.toByteArray(Charsets.US_ASCII)))
  val key = KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(pemBody(keyPem)))
  val password = CharArray(0)
  val store = KeyStore.getInstance("PKCS12").apply {
    load(null, null)
    setKeyEntry("identity", key, password, arrayOf(cert))
  }
  return KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
    .apply { init(store, password) }
    .keyManagers
}

private fun charsetOf(meta: String): java.nio.charset.Charset {
  val name = Regex("charset=([^;\\s]+)", RegexOption.IGNORE_CASE).find(meta)?.groupValues?.get(1)?.trim('"')
  return try {
    if (name != null) java.nio.charset.Charset.forName(name) else Charsets.UTF_8
  } catch (e: Exception) {
    Charsets.UTF_8
  }
}

// An AsyncFunction takes at most eight parameters, Promise included, so Titan's
// arguments travel as one JS object. A Record keeps the nullable fields type-safe.
internal class TitanRequest : Record {
  @Field val host: String = ""
  @Field val port: Int = 0
  @Field val url: String = ""
  @Field val payloadBase64: String = ""
  @Field val timeoutMs: Int = 0
  @Field val certPem: String? = null
  @Field val keyPem: String? = null
  @Field val progressId: String? = null
}

private val tls12Hosts: MutableSet<String> = java.util.Collections.synchronizedSet(HashSet())

private fun handshake(context: SSLContext, host: String, port: Int, timeoutMs: Int, tls12Only: Boolean): SSLSocket {
  val plain = java.net.Socket()
  plain.connect(InetSocketAddress(host, port), timeoutMs)
  plain.soTimeout = timeoutMs
  // Wrapping with the hostname enables SNI.
  val socket = context.socketFactory.createSocket(plain, host, port, true) as SSLSocket
  if (tls12Only) socket.enabledProtocols = arrayOf("TLSv1.2")
  try {
    socket.startHandshake()
  } catch (e: Exception) {
    socket.close()
    throw e
  }
  return socket
}

class GeminiSocketModule : Module() {
  private val anonymous: SSLContext by lazy {
    SSLContext.getInstance("TLS").apply { init(null, arrayOf(AcceptAll), SecureRandom()) }
  }

  // Expo runs every AsyncFunction on one shared thread, so a slow capsule (or a stream
  // that never ends) would hold up every other request. Network work gets its own threads.
  private val pool = Executors.newCachedThreadPool()
  private fun background(promise: Promise, code: String, work: () -> Any?) {
    pool.execute {
      try {
        promise.resolve(work())
      } catch (e: CodedException) {
        promise.reject(e)
      } catch (e: Exception) {
        promise.reject(CodedException(code, e.message ?: e.toString(), e))
      }
    }
  }

  // Guppy uses one UDP request followed by numbered, acknowledged response packets.
  // Stop-and-wait keeps this implementation small; out-of-order packets are buffered
  // so servers may still send a window without forcing duplicate retransmissions.
  private fun guppy(host: String, port: Int, url: String, timeoutMs: Int): Map<String, Any?> {
    val request = (url + "\r\n").toByteArray(Charsets.UTF_8)
    require(request.size <= 2048) { "Guppy request is too long." }
    java.net.DatagramSocket().use { socket ->
      socket.connect(InetSocketAddress(host, port)) // filter replies to the selected peer
      socket.soTimeout = 800
      val remote = socket.remoteSocketAddress as InetSocketAddress
      val started = System.nanoTime()
      var firstHeader: String? = null
      var firstSeq: Int? = null
      var expected: Int? = null
      var lastAck: Int? = null
      var attempts = 0
      var responseBytes = 0
      val body = ByteArrayOutputStream()
      val pending = java.util.TreeMap<Int, ByteArray>()
      socket.send(java.net.DatagramPacket(request, request.size, remote))
      while (System.nanoTime() - started < timeoutMs * 1_000_000L) {
        val packetBytes = ByteArray(65535)
        try {
          val packet = java.net.DatagramPacket(packetBytes, packetBytes.size)
          socket.receive(packet)
          attempts = 0
          val bytes = packet.data.copyOf(packet.length)
          var split = -1
          for (i in 1 until bytes.size) {
            if (bytes[i - 1] == 13.toByte() && bytes[i] == 10.toByte()) { split = i + 1; break }
          }
          if (split < 0) continue
          val header = String(bytes, 0, split - 2, Charsets.UTF_8)
          val data = bytes.copyOfRange(split, bytes.size)
          if (firstHeader == null && Regex("^[134](?: .*)?$").matches(header)) {
            return mapOf("header" to header, "bodyBase64" to "")
          }
          val seq = header.substringBefore(' ').toIntOrNull() ?: continue
          if (seq < 6 || seq > Int.MAX_VALUE) continue
          if (firstHeader == null) {
            val mime = header.substringAfter(' ', "").trim()
            if (mime.isEmpty()) continue
            firstHeader = header
            firstSeq = seq
            expected = seq
          }
          val ack = "$seq\r\n".toByteArray(Charsets.US_ASCII)
          socket.send(java.net.DatagramPacket(ack, ack.size, remote))
          lastAck = seq
          val next = expected ?: continue
          if (seq >= next) pending.putIfAbsent(seq, data)
          while (true) {
            val wanted = expected ?: break
            val chunk = pending.remove(wanted) ?: break
            val isEof = wanted != firstSeq && chunk.isEmpty()
            if (!isEof) {
              responseBytes += chunk.size
              if (responseBytes > MAX_BYTES) throw IllegalStateException("Guppy response is too large (over 32 MB).")
              body.write(chunk)
            }
            expected = wanted + 1
            if (isEof) {
              return mapOf("header" to firstHeader, "bodyBase64" to Base64.encodeToString(body.toByteArray(), Base64.NO_WRAP))
            }
          }
        } catch (_: java.net.SocketTimeoutException) {
          attempts++
          if (attempts > 8) throw java.net.SocketTimeoutException("Guppy request timed out")
          val retry = if (firstHeader == null) request else lastAck?.let { "$it\r\n".toByteArray(Charsets.US_ASCII) }
          if (retry != null) socket.send(java.net.DatagramPacket(retry, retry.size, remote))
        }
      }
      throw java.net.SocketTimeoutException("Guppy request timed out")
    }
  }

  // Activate Android's floating selection ActionMode (Copy/Share/Paste) and teardrop
  // handles on [start, end]. Calling Selection.setSelection() alone only highlights
  // text with no handles or toolbar. We wait until the EditText is attached, laid out,
  // visible and focused, then wrap ReactEditText's ActionMode callback so we narrow
  // from selectAll to [start, end] at the exact moment Android creates the ActionMode
  // (which is asynchronous on API 28+ because of TextClassifier).
  private fun startSelectionActionMode(view: EditText, start: Int, end: Int, attempt: Int) {
    val text = view.text ?: return
    val s = start.coerceIn(0, text.length)
    val e = end.coerceIn(s, text.length)
    if (s == e) return

    val ready = view.isAttachedToWindow &&
      view.layout != null &&
      view.width > 0 &&
      view.height > 0 &&
      view.windowVisibility == View.VISIBLE &&
      view.hasWindowFocus() &&
      view.hasFocus()
    if (!ready) {
      if (attempt >= 20) return
      if (!view.hasFocus()) view.requestFocus()
      view.postDelayed({ startSelectionActionMode(view, s, e, attempt + 1) }, 25L)
      return
    }

    val prevCallback = view.customSelectionActionModeCallback
    val prevHighlight = view.highlightColor
    // selectAll below may scroll the editor to reveal the whole (page-sized) selection.
    val scrollX = view.scrollX
    val scrollY = view.scrollY
    var finished = false

    val restore = {
      if (view.customSelectionActionModeCallback !== prevCallback) {
        view.customSelectionActionModeCallback = prevCallback
      }
      view.highlightColor = prevHighlight
    }

    val narrowToRange = { mode: ActionMode ->
      if (!finished) {
        finished = true
        restore()
        val editable = view.text
        if (editable != null) {
          val cs = s.coerceIn(0, editable.length)
          val ce = e.coerceIn(cs, editable.length)
          if (cs < ce) Selection.setSelection(editable, cs, ce)
        }
        view.post { view.scrollTo(scrollX, scrollY) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          view.post {
            try {
              mode.invalidate()
              mode.invalidateContentRect()
            } catch (_: Exception) {
              // ActionMode may already have been dismissed.
            }
          }
        }
      }
    }

    // Use plain ActionMode.Callback (not Callback2) so Android's Editor computes the
    // exact selected-line bounding rect for the floating toolbar automatically.
    val wrapper = object : ActionMode.Callback {
      override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean {
        val allowed = prevCallback?.onCreateActionMode(mode, menu) ?: true
        if (allowed) narrowToRange(mode) else restore()
        return allowed
      }

      override fun onPrepareActionMode(mode: ActionMode, menu: Menu): Boolean =
        prevCallback?.onPrepareActionMode(mode, menu) ?: false

      override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean =
        prevCallback?.onActionItemClicked(mode, item) ?: false

      override fun onDestroyActionMode(mode: ActionMode) {
        finished = true
        restore()
        prevCallback?.onDestroyActionMode(mode)
      }
    }

    // Hide the brief full-page selectAll flash while Android prepares the ActionMode.
    view.highlightColor = Color.TRANSPARENT
    view.customSelectionActionModeCallback = wrapper
    val started = view.onTextContextMenuItem(android.R.id.selectAll)
    if (!started) {
      finished = true
      restore()
      Selection.removeSelection(text)
      return
    }
    view.postDelayed({
      if (!finished && view.isAttachedToWindow) {
        finished = true
        restore()
        view.text?.let { Selection.removeSelection(it) }
      }
    }, 500L)
  }

  // Open streams by id, so JS can close them (cancelStream).
  private val streams = ConcurrentHashMap<String, SSLSocket>()

  // Sockets promoted from request() on idle timeout while waiting for JS to adopt them,
  // so no bytes arriving during the promise -> render hand-off are lost.
  private class PromotedStream(val socket: SSLSocket, val decoder: CharsetDecoder, val leftover: ByteBuffer)
  private val pendingPromoted = ConcurrentHashMap<String, PromotedStream>()
  private val promotedSeq = AtomicLong(0)
  private val cleanup = Executors.newSingleThreadScheduledExecutor { r ->
    Thread(r, "gemini-promoted-cleanup").apply { isDaemon = true }
  }

  private fun pumpStream(s: SSLSocket, decoder: CharsetDecoder, bytes: ByteBuffer, id: String) {
    val chars = CharBuffer.allocate(16 * 1024)
    val input = s.inputStream
    while (true) {
      val n = input.read(bytes.array(), bytes.position(), bytes.remaining())
      if (n < 0) break
      bytes.position(bytes.position() + n)
      bytes.flip()
      while (true) {
        val result = decoder.decode(bytes, chars, false) // a split multi-byte character waits for its rest
        chars.flip()
        if (chars.hasRemaining()) sendEvent("onStream", mapOf("id" to id, "text" to chars.toString()))
        chars.clear()
        if (result.isUnderflow) break
      }
      bytes.compact()
    }
  }

  // Shared text from Android's share sheet (ACTION_SEND). On cold start JS pulls it
  // once via getInitialSharedText(); subsequent shares while running arrive via onSharedText.
  private var initialSharedChecked = false
  private var pendingSharedText: String? = null

  private fun sharedTextOf(intent: Intent?): String? {
    if (intent?.action != Intent.ACTION_SEND) return null
    if (intent.type?.startsWith("text/") == false) return null
    val text = intent.getStringExtra(Intent.EXTRA_TEXT)
      ?: intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
    return text?.trim()?.takeIf { it.isNotEmpty() }
  }

  private fun contextFor(certPem: String?, keyPem: String?): SSLContext =
    if (certPem != null && keyPem != null) {
      SSLContext.getInstance("TLS").apply { init(keyManagersFor(certPem, keyPem), arrayOf(AcceptAll), SecureRandom()) }
    } else {
      anonymous
    }

  // Some capsules' TLS 1.3 is broken (alert 50, "decode error") while TLS 1.2
  // works: retry those once on 1.2 and remember them for the session.
  private fun connect(context: SSLContext, host: String, port: Int, timeoutMs: Int): SSLSocket =
    try {
      handshake(context, host, port, timeoutMs, tls12Hosts.contains(host))
    } catch (e: SSLException) {
      if (tls12Hosts.contains(host)) throw e
      handshake(context, host, port, timeoutMs, true).also { tls12Hosts.add(host) }
    }

  // Read a Gemini/Titan response header and body from an already-connected TLS socket.
  // When `allowPromote` is true and a 2x text/* response hits the idle timeout after
  // sending its header (e.g. a chat stream), keep the socket open and hand back a
  // `streamId` so JS can adopt the live connection without losing bytes or reconnecting.
  private fun readGeminiResponse(
    s: SSLSocket,
    certInfo: Map<String, Any?>,
    progressId: String?,
    allowPromote: Boolean = false,
  ): Map<String, Any?> {
    val input = s.inputStream
    val buf = ByteArrayOutputStream()
    val chunk = ByteArray(16 * 1024)
    var lastProgress = 0L
    try {
      while (true) {
        val n = input.read(chunk)
        if (n < 0) break
        buf.write(chunk, 0, n)
        if (buf.size() > MAX_BYTES) break
        val now = System.currentTimeMillis()
        if (progressId != null && now - lastProgress >= 100) {
          lastProgress = now
          sendEvent("onProgress", mapOf("id" to progressId, "bytes" to buf.size().toDouble()))
        }
      }
    } catch (e: SocketTimeoutException) {
      if (!allowPromote) throw e
      val bytes = buf.toByteArray()
      val crlf = (0 until bytes.size - 1).firstOrNull { bytes[it] == '\r'.code.toByte() && bytes[it + 1] == '\n'.code.toByte() }
        ?: throw e
      val header = String(bytes, 0, crlf, Charsets.UTF_8)
      val meta = header.drop(3).trim()
      val isText = header.startsWith("2") && (meta.isEmpty() || meta.startsWith("text/", ignoreCase = true))
      if (!isText) throw e
      val start = crlf + 2
      val bodyLen = bytes.size - start
      val decoder = charsetOf(meta).newDecoder()
        .onMalformedInput(CodingErrorAction.REPLACE)
        .onUnmappableCharacter(CodingErrorAction.REPLACE)
      val bodyBuf = ByteBuffer.allocate(maxOf(bodyLen, 16 * 1024))
      bodyBuf.put(bytes, start, bodyLen)
      bodyBuf.flip()
      val chars = CharBuffer.allocate(maxOf(bodyLen, 16 * 1024))
      val initialText = StringBuilder()
      while (true) {
        val result = decoder.decode(bodyBuf, chars, false)
        chars.flip()
        if (chars.hasRemaining()) initialText.append(chars)
        chars.clear()
        if (result.isUnderflow) break
      }
      val leftover = ByteBuffer.allocate(bodyBuf.remaining() + 16 * 1024)
      leftover.put(bodyBuf)
      val streamId = "p${promotedSeq.incrementAndGet()}"
      pendingPromoted[streamId] = PromotedStream(s, decoder, leftover)
      cleanup.schedule({
        pendingPromoted.remove(streamId)?.socket?.let { orphan ->
          try { orphan.close() } catch (_: Exception) {}
        }
      }, 15, TimeUnit.SECONDS)
      return mapOf(
        "header" to header,
        "body" to initialText.toString(),
        "bodyBase64" to null,
        "streamId" to streamId,
      ) + certInfo
    }
    val bytes = buf.toByteArray()
    val crlf = (0 until bytes.size - 1).firstOrNull { bytes[it] == '\r'.code.toByte() && bytes[it + 1] == '\n'.code.toByte() }
      ?: throw CodedException("ERR_GEMINI_HEADER", "Malformed response: no header line", null)
    val header = String(bytes, 0, crlf, Charsets.UTF_8)
    val start = crlf + 2
    val length = bytes.size - start
    // Text is decoded here (honouring charset=); anything else (images, files)
    // goes back as base64 so JS can display or save it untouched.
    val meta = header.drop(3).trim()
    val isText = header.startsWith("2") && (meta.isEmpty() || meta.startsWith("text/", ignoreCase = true))
    return if (isText || !header.startsWith("2")) {
      mapOf("header" to header, "body" to String(bytes, start, length, charsetOf(meta)), "bodyBase64" to null) + certInfo
    } else {
      mapOf("header" to header, "body" to "", "bodyBase64" to Base64.encodeToString(bytes, start, length, Base64.NO_WRAP)) + certInfo
    }
  }

  // The server's certificate, for trust-on-first-use pinning in JS.
  private fun certInfo(s: SSLSocket): Map<String, Any?> {
    val peer = s.session.peerCertificates.firstOrNull() as? X509Certificate
    val fingerprint = peer?.let { cert ->
      MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString(":") { "%02X".format(it) }
    }
    return mapOf("certFingerprint" to fingerprint, "certExpires" to peer?.notAfter?.time?.toDouble())
  }

  override fun definition() = ModuleDefinition {
    Name("GeminiSocket")

    // onProgress: download progress for a request that passed a progressId, { id, bytes }
    // at most every 100 ms. Gemini has no Content-Length, so bytes received, not a percentage.
    // onStream: a stream's header, then its text as it arrives (see "stream").
    // onSharedText: text shared to Joon from another app (ACTION_SEND) while running.
    Events("onProgress", "onStream", "onSharedText")

    OnNewIntent { intent ->
      val text = sharedTextOf(intent) ?: return@OnNewIntent
      intent.removeExtra(Intent.EXTRA_TEXT)
      if (!initialSharedChecked) {
        pendingSharedText = text
      } else {
        sendEvent("onSharedText", mapOf("text" to text))
      }
    }

    // Sends `<url>\r\n` to host:port over TLS and returns the response header and body.
    // When certPem/keyPem are given, they're presented as the client certificate.
    AsyncFunction("request") { host: String, port: Int, url: String, timeoutMs: Int, certPem: String?, keyPem: String?, progressId: String?, promise: Promise ->
      background(promise, "ERR_GEMINI_NETWORK") {
        val s = connect(contextFor(certPem, keyPem), host, port, timeoutMs)
        var promoted = false
        try {
          val certInfo = certInfo(s)
          s.outputStream.apply { write("$url\r\n".toByteArray(Charsets.UTF_8)); flush() }
          val reply = readGeminiResponse(s, certInfo, progressId, allowPromote = true)
          promoted = reply["streamId"] != null
          reply
        } finally {
          if (!promoted) {
            try { s.close() } catch (_: Exception) {}
          }
        }
      }
    }

    // Titan upload: sends `<url>\r\n<raw payload>` over TLS (same TOFU and client cert
    // model as Gemini) and reads the Gemini-format response.
    AsyncFunction("titan") { args: TitanRequest, promise: Promise ->
      background(promise, "ERR_TITAN_NETWORK") {
        val payload = if (args.payloadBase64.isEmpty()) ByteArray(0) else Base64.decode(args.payloadBase64, Base64.DEFAULT)
        connect(contextFor(args.certPem, args.keyPem), args.host, args.port, args.timeoutMs).use { s ->
          val certInfo = certInfo(s)
          try {
            s.outputStream.apply {
              write("${args.url}\r\n".toByteArray(Charsets.UTF_8))
              if (payload.isNotEmpty()) write(payload)
              flush()
            }
          } catch (_: java.io.IOException) {
            // Server may have rejected the Titan header (e.g. oversized upload) and
            // closed early; still try reading its status line below.
          }
          readGeminiResponse(s, certInfo, args.progressId)
        }
      }
    }

    // A response that never ends (chat rooms, live feeds): the header and then text as
    // it arrives, as onStream events { id, header, cert… } / { id, text }. No read
    // timeout once connected. Resolves when the server closes or cancelStream(id).
    AsyncFunction("stream") { host: String, port: Int, url: String, timeoutMs: Int, certPem: String?, keyPem: String?, id: String, promise: Promise ->
      background(promise, "ERR_GEMINI_NETWORK") {
        val socket = connect(contextFor(certPem, keyPem), host, port, timeoutMs)
        streams[id] = socket
        try {
          socket.use { s ->
            s.outputStream.apply { write("$url\r\n".toByteArray(Charsets.UTF_8)); flush() }
            val input = s.inputStream
            // The header line, byte by byte (the body after it may never end).
            val head = ByteArrayOutputStream()
            var prev = -1
            while (true) {
              val b = input.read()
              if (b < 0) break
              if (prev == '\r'.code && b == '\n'.code) break
              if (prev >= 0) head.write(prev)
              prev = b
              if (head.size() > 1100) throw CodedException("ERR_GEMINI_HEADER", "Malformed response: no header line", null)
            }
            val header = head.toString("UTF-8")
            sendEvent("onStream", mapOf("id" to id, "header" to header) + certInfo(s))
            s.soTimeout = 0 // from here on, silence just means nothing new yet
            val decoder = charsetOf(header.drop(3).trim()).newDecoder()
              .onMalformedInput(CodingErrorAction.REPLACE)
              .onUnmappableCharacter(CodingErrorAction.REPLACE)
            pumpStream(s, decoder, ByteBuffer.allocate(16 * 1024), id)
          }
        } catch (e: Exception) {
          if (streams.containsKey(id)) throw e // closed by cancelStream: not an error
        } finally {
          streams.remove(id)
        }
        null
      }
    }

    // Continue reading a live socket promoted from request() after idle timeout.
    AsyncFunction("resumeStream") { id: String, promise: Promise ->
      background(promise, "ERR_GEMINI_NETWORK") {
        val promoted = pendingPromoted.remove(id) ?: return@background null
        streams[id] = promoted.socket
        try {
          promoted.socket.use { s ->
            s.soTimeout = 0
            pumpStream(s, promoted.decoder, promoted.leftover, id)
          }
        } catch (e: Exception) {
          if (streams.containsKey(id)) throw e // closed by cancelStream: not an error
        } finally {
          streams.remove(id)
        }
        null
      }
    }

    Function("cancelStream") { id: String ->
      val socket = streams.remove(id) ?: pendingPromoted.remove(id)?.socket
      try {
        socket?.close()
      } catch (e: Exception) {
        // already closed
      }
      Unit
    }

    // Plain TCP for Gopher and Finger: send `payload`, read until the server closes.
    // Returns the bytes as UTF-8 text and as base64 (for images and files).
    AsyncFunction("tcp") { host: String, port: Int, payload: String, timeoutMs: Int, promise: Promise ->
      background(promise, "ERR_TCP") {
        java.net.Socket().use { s ->
          s.connect(InetSocketAddress(host, port), timeoutMs)
          s.soTimeout = timeoutMs
          s.getOutputStream().apply { write(payload.toByteArray(Charsets.UTF_8)); flush() }
          val input = s.getInputStream()
          val buf = ByteArrayOutputStream()
          val chunk = ByteArray(16 * 1024)
          while (true) {
            val n = input.read(chunk)
            if (n < 0) break
            buf.write(chunk, 0, n)
            if (buf.size() > MAX_BYTES) break
          }
          val bytes = buf.toByteArray()
          mapOf("text" to String(bytes, Charsets.UTF_8), "base64" to Base64.encodeToString(bytes, Base64.NO_WRAP))
        }
      }
    }

    AsyncFunction("guppy") { host: String, port: Int, url: String, timeoutMs: Int, promise: Promise ->
      background(promise, "ERR_GUPPY") { guppy(host, port, url, timeoutMs) }
    }

    // TLS TCP for Gophers (Gopher over TLS): send `payload`, read until EOF, and
    // return the server certificate info alongside text/base64 for TOFU pinning.
    AsyncFunction("tcpTls") { host: String, port: Int, payload: String, timeoutMs: Int, certPem: String?, keyPem: String?, promise: Promise ->
      background(promise, "ERR_TCP_TLS") {
        require((certPem == null) == (keyPem == null)) { "Client identity needs both a certificate and a private key." }
        connect(contextFor(certPem, keyPem), host, port, timeoutMs).use { s ->
          val info = certInfo(s)
          s.outputStream.apply { write(payload.toByteArray(Charsets.UTF_8)); flush() }
          val input = s.inputStream
          val buf = ByteArrayOutputStream()
          val chunk = ByteArray(16 * 1024)
          while (true) {
            val n = input.read(chunk)
            if (n < 0) break
            buf.write(chunk, 0, n)
            if (buf.size() > MAX_BYTES) break
          }
          val bytes = buf.toByteArray()
          mapOf("text" to String(bytes, Charsets.UTF_8), "base64" to Base64.encodeToString(bytes, Base64.NO_WRAP)) + info
        }
      }
    }

    // Select a range inside a native EditText and activate Android's ActionMode +
    // drag handles (programmatic setSelection alone highlights text without handles).
    Function("showSelectionHandles") { viewTag: Int, start: Int, end: Int ->
      // findView is Expo's tag lookup (it works with Fabric); it must run on the UI thread.
      appContext.mainQueue.launch {
        val view = appContext.findView<EditText>(viewTag) ?: return@launch
        view.isCursorVisible = true
        if (!view.hasFocus()) view.requestFocus()
        startSelectionActionMode(view, start, end, attempt = 0)
      }
      Unit
    }

    // Read and consume text from a cold-start ACTION_SEND intent.
    Function("getInitialSharedText") {
      initialSharedChecked = true
      val queued = pendingSharedText
      pendingSharedText = null
      if (queued != null) return@Function queued
      val intent = appContext.currentActivity?.intent
      val text = sharedTextOf(intent) ?: return@Function null
      intent?.removeExtra(Intent.EXTRA_TEXT)
      text
    }

    // RSA-2048 key pair as a PKCS#8 PEM. The certificate around it is built in JS.
    AsyncFunction("generateKey") {
      val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048, SecureRandom()) }.generateKeyPair()
      val b64 = Base64.encodeToString(pair.private.encoded, Base64.NO_WRAP).chunked(64).joinToString("\n")
      "-----BEGIN PRIVATE KEY-----\n$b64\n-----END PRIVATE KEY-----\n"
    }
  }
}
