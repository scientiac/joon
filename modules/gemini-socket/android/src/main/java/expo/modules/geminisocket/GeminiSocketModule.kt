package expo.modules.geminisocket

import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.InetSocketAddress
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
import java.nio.charset.CodingErrorAction
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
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

  // Open streams by id, so JS can close them (cancelStream).
  private val streams = ConcurrentHashMap<String, SSLSocket>()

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
    Events("onProgress", "onStream")

    // Sends `<url>\r\n` to host:port over TLS and returns the response header and body.
    // When certPem/keyPem are given, they're presented as the client certificate.
    AsyncFunction("request") { host: String, port: Int, url: String, timeoutMs: Int, certPem: String?, keyPem: String?, progressId: String?, promise: Promise ->
      background(promise, "ERR_GEMINI_NETWORK") {
        connect(contextFor(certPem, keyPem), host, port, timeoutMs).use { s ->
          val certInfo = certInfo(s)
          s.outputStream.apply { write("$url\r\n".toByteArray(Charsets.UTF_8)); flush() }

          val input = s.inputStream
          val buf = ByteArrayOutputStream()
          val chunk = ByteArray(16 * 1024)
          var lastProgress = 0L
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
          if (isText || !header.startsWith("2")) {
            mapOf("header" to header, "body" to String(bytes, start, length, charsetOf(meta)), "bodyBase64" to null) + certInfo
          } else {
            mapOf("header" to header, "body" to "", "bodyBase64" to Base64.encodeToString(bytes, start, length, Base64.NO_WRAP)) + certInfo
          }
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
            val bytes = ByteBuffer.allocate(16 * 1024)
            val chars = CharBuffer.allocate(16 * 1024)
            while (true) {
              val n = input.read(bytes.array(), bytes.position(), bytes.remaining())
              if (n < 0) break
              bytes.position(bytes.position() + n)
              bytes.flip()
              decoder.decode(bytes, chars, false) // a split multi-byte character waits for its rest
              bytes.compact()
              chars.flip()
              if (chars.hasRemaining()) sendEvent("onStream", mapOf("id" to id, "text" to chars.toString()))
              chars.clear()
            }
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
      val socket = streams.remove(id)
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

    // RSA-2048 key pair as a PKCS#8 PEM. The certificate around it is built in JS.
    AsyncFunction("generateKey") {
      val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048, SecureRandom()) }.generateKeyPair()
      val b64 = Base64.encodeToString(pair.private.encoded, Base64.NO_WRAP).chunked(64).joinToString("\n")
      "-----BEGIN PRIVATE KEY-----\n$b64\n-----END PRIVATE KEY-----\n"
    }
  }
}
