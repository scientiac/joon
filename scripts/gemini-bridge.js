// Dev-only Gemini bridge, served by Metro (used by Expo Go, which can't open raw
// TLS sockets). Release builds use the native GeminiSocket module instead.
//
//   POST /__gemini          { url, cert?, key? }  ->  { header, body, bodyBase64 }
//   POST /__gemini/titan    { url, payloadBase64, cert?, key? } -> { header, body, bodyBase64 }
//   POST /__gemini/keygen                         ->  { key }   (RSA-2048, PKCS#8 PEM)
//   POST /__gemini/tcp      { host, port, payload } ->  { text, base64 }   (Gopher, Finger)
//   POST /__gemini/tls      { host, port, payload } ->  { text, base64, certFingerprint, certExpires } (Gophers)
//   POST /__gemini/stream   { url, cert?, key? }  ->  chunked text: a JSON line (header and
//                           certificate), then the body as it arrives, until either side closes
//
// Identity keys travel over your LAN in plain HTTP here. That's acceptable for
// development only; the release build never sends them anywhere.
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const net = require('node:net');
const tls = require('node:tls');

const MAX_BYTES = 32 * 1024 * 1024; // room for short videos

// Live sockets promoted from /__gemini on idle timeout until JS calls /adopt.
const pendingPromoted = new Map();
let promotedSeq = 0;

// Some capsules' TLS 1.3 is broken (they answer the handshake with alert 50,
// "decode error") but TLS 1.2 works. Retry those once on 1.2 and remember them.
const tls12Hosts = new Set();
const isHandshakeAlert = (e) => /alert|handshake|wrong version|unsupported protocol/i.test(e.message);

async function geminiRequest(req, allowPromote = false) {
  const host = new URL(req.url).hostname;
  try {
    return await exchange(req, tls12Hosts.has(host), 15000, allowPromote);
  } catch (e) {
    if (tls12Hosts.has(host) || !isHandshakeAlert(e)) throw e;
    console.log(`[gemini] ${host}: TLS 1.3 handshake failed (${e.code ?? e.message}), retrying with TLS 1.2`);
    const out = await exchange(req, true, 15000, allowPromote);
    tls12Hosts.add(host);
    return out;
  }
}

function exchange({ url, cert, key, payloadBase64 }, tls12Only, timeoutMs = 15000, allowPromote = false) {
  const u = new URL(url);
  const host = u.hostname;
  const port = Number(u.port || 1965);
  return new Promise((resolve, reject) => {
    let peer = {}; // the server's certificate (for TOFU); `cert` is the client identity
    const chunks = [];
    let size = 0;
    let settled = false;
    let promoted = false;
    let entry = null;
    const socket = tls.connect(
      {
        host,
        port,
        servername: host,
        rejectUnauthorized: false,
        minVersion: 'TLSv1.2',
        ...(tls12Only ? { maxVersion: 'TLSv1.2' } : {}),
        ...(cert && key ? { cert, key } : {}),
      },
      () => {
        // A throw in a socket callback would crash Metro itself: fail this request instead.
        try {
          // The server's certificate, for trust-on-first-use pinning in the app.
          const presented = socket.getPeerCertificate();
          peer = {
            certFingerprint: presented?.fingerprint256 ?? null,
            certExpires: presented?.valid_to ? Date.parse(presented.valid_to) : null,
          };
          if (payloadBase64) {
            const payload = Buffer.from(payloadBase64, 'base64');
            socket.write(Buffer.concat([Buffer.from(url + '\r\n', 'utf8'), payload]));
          } else {
            socket.write(url + '\r\n');
          }
        } catch (e) {
          socket.destroy(e);
        }
      },
    );
    socket.setTimeout(timeoutMs, () => {
      if (allowPromote && !settled) {
        const buf = Buffer.concat(chunks);
        const i = buf.indexOf('\r\n');
        if (i >= 0) {
          const header = buf.subarray(0, i).toString('utf8');
          const meta = header.slice(3).trim();
          const isText = header.startsWith('2') && (meta === '' || /^text\//i.test(meta));
          if (isText) {
            settled = true;
            promoted = true;
            socket.setTimeout(0);
            const streamId = `p${++promotedSeq}`;
            const rest = buf.subarray(i + 2);
            const timer = setTimeout(() => {
              const cur = pendingPromoted.get(streamId);
              if (cur && !cur.res) {
                pendingPromoted.delete(streamId);
                socket.destroy();
              }
            }, 15000);
            entry = {
              socket,
              queued: rest.length ? [rest] : [],
              queuedBytes: rest.length,
              res: null,
              closed: false,
              timer,
            };
            pendingPromoted.set(streamId, entry);
            chunks.length = 0;
            console.log(`[stream] promoted ${url} -> ${streamId}`);
            return resolve({ header, body: '', bodyBase64: null, streamId, ...peer });
          }
        }
      }
      socket.destroy(new Error('Timed out'));
    });
    socket.on('data', (c) => {
      if (promoted) {
        if (entry.res) entry.res.write(c);
        else if (entry.queuedBytes + c.length <= MAX_BYTES) {
          entry.queued.push(c);
          entry.queuedBytes += c.length;
        }
        return;
      }
      chunks.push(c);
      size += c.length;
      if (size > MAX_BYTES) socket.destroy();
    });
    socket.on('error', (e) => {
      if (promoted) {
        console.log(`[stream] ERR ${e.message}`);
        entry.closed = true;
        if (entry.res) entry.res.end();
        return;
      }
      if (settled) return;
      // Servers often send a 4x/5x header and immediately reset the socket when
      // rejecting a large upload mid-stream; surface that real response instead.
      if (size > 0 && Buffer.concat(chunks).indexOf('\r\n') >= 0) return finish();
      settled = true;
      reject(e);
    });
    socket.on('close', () => {
      if (promoted) {
        entry.closed = true;
        if (entry.res) entry.res.end();
        return;
      }
      if (settled) return;
      try {
        finish();
      } catch (e) {
        settled = true;
        reject(e);
      }
    });
    const finish = () => {
      if (settled) return;
      const buf = Buffer.concat(chunks);
      const i = buf.indexOf('\r\n');
      if (i < 0) {
        settled = true;
        return reject(new Error('Malformed response: no header line'));
      }
      settled = true;
      const header = buf.subarray(0, i).toString('utf8');
      const rest = buf.subarray(i + 2);
      // Text is decoded here (honouring charset=); images and files go back as base64.
      const meta = header.slice(3).trim();
      const isText = header.startsWith('2') && (meta === '' || /^text\//i.test(meta));
      if (isText || !header.startsWith('2')) {
        const charset = /charset=([^;\s]+)/i.exec(meta)?.[1]?.replace(/"/g, '') || 'utf-8';
        let body;
        try {
          body = new TextDecoder(charset).decode(rest);
        } catch {
          body = rest.toString('utf8');
        }
        resolve({ header, body, bodyBase64: null, ...peer });
      } else {
        resolve({ header, body: '', bodyBase64: rest.toString('base64'), ...peer });
      }
    };
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const data = Buffer.concat(chunks).toString('utf8');
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(obj));
}

async function tlsTcpRequest(req) {
  const { host } = req;
  if (Boolean(req.cert) !== Boolean(req.key)) throw new Error('Client identity needs both a certificate and a private key.');
  try {
    return await tlsExchange(req, tls12Hosts.has(host));
  } catch (e) {
    if (tls12Hosts.has(host) || !isHandshakeAlert(e)) throw e;
    console.log(`[tls] ${host}: TLS 1.3 handshake failed (${e.code ?? e.message}), retrying with TLS 1.2`);
    const out = await tlsExchange(req, true);
    tls12Hosts.add(host);
    return out;
  }
}

function tlsExchange({ host, port, payload, cert, key }, tls12Only, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let peer = {};
    const chunks = [];
    let size = 0;
    const socket = tls.connect(
      {
        host,
        port,
        servername: host,
        rejectUnauthorized: false,
        minVersion: 'TLSv1.2',
        ...(tls12Only ? { maxVersion: 'TLSv1.2' } : {}),
        ...(cert && key ? { cert, key } : {}),
      },
      () => {
        try {
          const presented = socket.getPeerCertificate();
          peer = {
            certFingerprint: presented?.fingerprint256 ?? null,
            certExpires: presented?.valid_to ? Date.parse(presented.valid_to) : null,
          };
          socket.write(payload);
        } catch (e) {
          socket.destroy(e);
        }
      },
    );
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('Timed out')));
    socket.on('data', (c) => {
      chunks.push(c);
      size += c.length;
      if (size > MAX_BYTES) socket.destroy();
    });
    socket.on('error', reject);
    socket.on('close', () => {
      const buf = Buffer.concat(chunks);
      resolve({ text: buf.toString('utf8'), base64: buf.toString('base64'), ...peer });
    });
  });
}

function tcpRequest({ host, port, payload }, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const socket = net.connect({ host, port }, () => socket.write(payload));
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('Timed out')));
    socket.on('data', (c) => {
      chunks.push(c);
      size += c.length;
      if (size > MAX_BYTES) socket.destroy();
    });
    socket.on('error', reject);
    socket.on('close', () => {
      const buf = Buffer.concat(chunks);
      resolve({ text: buf.toString('utf8'), base64: buf.toString('base64') });
    });
  });
}

function guppyRequest({ host, port, url }, timeoutMs = 15000) {
  const request = Buffer.from(`${url}\r\n`, 'utf8');
  if (request.length > 2048) return Promise.reject(new Error('Guppy request is too long.'));
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const chunks = [];
    const pending = new Map();
    const started = Date.now();
    let header = null;
    let expected = null;
    let firstSeq = null;
    let lastAck = null;
    let size = 0;
    let retries = 0;
    let retryTimer = null;
    let finished = false;
    const finish = (err, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(retryTimer);
      socket.close();
      if (err) reject(err);
      else resolve(value);
    };
    const send = (data) => socket.send(data, (err) => err && finish(err));
    const armRetry = () => {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        if (finished) return;
        if (Date.now() - started >= timeoutMs || ++retries > 8)
          return finish(new Error('Guppy request timed out'));
        send(header === null ? request : Buffer.from(`${lastAck}\r\n`, 'ascii'));
        armRetry();
      }, 800);
    };
    socket.on('error', (err) => finish(err));
    socket.on('message', (packet) => {
      retries = 0;
      const end = packet.indexOf('\r\n');
      if (end < 0) return;
      const line = packet.subarray(0, end).toString('utf8');
      const data = packet.subarray(end + 2);
      if (header === null && /^[134](?: .*)?$/.test(line)) {
        return finish(null, { header: line, bodyBase64: '' });
      }
      const seq = Number(line.split(' ', 1)[0]);
      if (!Number.isInteger(seq) || seq < 6 || seq > 2147483647) return;
      if (header === null) {
        if (!/^\d+\s+\S/.test(line)) return;
        header = line;
        firstSeq = seq;
        expected = seq;
      }
      send(Buffer.from(`${seq}\r\n`, 'ascii'));
      lastAck = seq;
      if (seq >= expected && !pending.has(seq)) pending.set(seq, data);
      while (pending.has(expected)) {
        const body = pending.get(expected);
        pending.delete(expected);
        const eof = expected !== firstSeq && body.length === 0;
        if (!eof) {
          size += body.length;
          if (size > MAX_BYTES) return finish(new Error('Guppy response is too large (over 32 MB).'));
          chunks.push(body);
        }
        expected++;
        if (eof) return finish(null, { header, bodyBase64: Buffer.concat(chunks).toString('base64') });
      }
      armRetry();
    });
    socket.connect(port, host, (err) => {
      if (err) return finish(err);
      send(request);
      armRetry();
    });
  });
}

/** A response that never ends (chat rooms, live feeds), piped through as it arrives. */
function streamRequest(req, res, { url, cert, key }) {
  const u = new URL(url);
  const host = u.hostname;
  const socket = tls.connect({
    host,
    port: Number(u.port || 1965),
    servername: host,
    rejectUnauthorized: false,
    minVersion: 'TLSv1.2',
    ...(tls12Hosts.has(host) ? { maxVersion: 'TLSv1.2' } : {}),
    ...(cert && key ? { cert, key } : {}),
  });
  let head = Buffer.alloc(0);
  let started = false;
  socket.setTimeout(15000, () => !started && socket.destroy(new Error('Timed out')));
  socket.on('secureConnect', () => socket.write(url + '\r\n'));
  socket.on('data', (c) => {
    try {
      if (started) return res.write(c);
      head = Buffer.concat([head, c]);
      const i = head.indexOf('\r\n');
      if (i < 0) return;
      started = true;
      socket.setTimeout(0); // from here on, silence just means nothing new yet
      const presented = socket.getPeerCertificate();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.write(
        JSON.stringify({
          header: head.subarray(0, i).toString('utf8'),
          certFingerprint: presented?.fingerprint256 ?? null,
          certExpires: presented?.valid_to ? Date.parse(presented.valid_to) : null,
        }) + '\n',
      );
      if (head.length > i + 2) res.write(head.subarray(i + 2));
      console.log(`[stream] open ${url}`);
    } catch (e) {
      socket.destroy(e);
    }
  });
  socket.on('error', (e) => {
    console.log(`[stream] ERR ${e.message}`);
    if (!started && !res.headersSent) send(res, 502, { error: e.message });
  });
  socket.on('close', () => res.end());
  res.on('close', () => socket.destroy()); // the app closed the stream
}

async function geminiBridge(req, res) {
  try {
    if (req.url.startsWith('/__gemini/adopt')) {
      const { id } = await readJson(req);
      const entry = pendingPromoted.get(id);
      if (!entry) return send(res, 404, { error: 'Stream expired' });
      pendingPromoted.delete(id);
      clearTimeout(entry.timer);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      for (const chunk of entry.queued) res.write(chunk);
      entry.queued = [];
      entry.queuedBytes = 0;
      if (entry.closed) return res.end();
      entry.res = res;
      res.on('close', () => entry.socket.destroy());
      return;
    }
    if (req.url.startsWith('/__gemini/cancel')) {
      const { id } = await readJson(req);
      const entry = pendingPromoted.get(id);
      if (entry) {
        pendingPromoted.delete(id);
        clearTimeout(entry.timer);
        entry.socket.destroy();
      }
      return send(res, 200, { ok: true });
    }
    if (req.url.startsWith('/__gemini/stream')) {
      const body = await readJson(req);
      return streamRequest(req, res, body);
    }
    if (req.url.startsWith('/__gemini/tls')) {
      const body = await readJson(req);
      console.log(`[tls] -> ${body.host}:${body.port}${body.cert && body.key ? ' (client identity attached)' : ' (no client identity)'}`);
      const out = await tlsTcpRequest(body);
      console.log(`[tls] ${body.host}:${body.port} ${(out.base64.length * 0.75) | 0} bytes`);
      return send(res, 200, out);
    }
    if (req.url.startsWith('/__gemini/titan')) {
      const body = await readJson(req);
      if (!body.url || !body.url.startsWith('titan://')) return send(res, 400, { error: 'POST { url: "titan://..." }' });
      const payloadLen = body.payloadBase64 ? Buffer.from(body.payloadBase64, 'base64').length : 0;
      console.log(`[titan] -> ${body.url} (${payloadLen}B)${body.cert ? ' (with identity)' : ''}`);
      try {
        const out = await geminiRequest(body);
        console.log(`[titan] <- ${out.header}`);
        return send(res, 200, out);
      } catch (e) {
        console.log(`[titan] ERR ${e.message}`);
        return send(res, 502, { error: e.message });
      }
    }
    if (req.url.startsWith('/__gemini/tcp')) {
      const body = await readJson(req);
      const out = await tcpRequest(body);
      console.log(`[tcp] ${body.host}:${body.port} ${out.base64.length * 0.75 | 0} bytes`);
      return send(res, 200, out);
    }
    if (req.url.startsWith('/__gemini/guppy')) {
      const body = await readJson(req);
      const out = await guppyRequest(body, body.timeoutMs || 15000);
      console.log(`[guppy] ${body.host}:${body.port} ${out.bodyBase64.length * 0.75 | 0} bytes`);
      return send(res, 200, out);
    }
    if (req.url.startsWith('/__gemini/keygen')) {
      const { privateKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
      });
      console.log('[gemini] generated identity key');
      return send(res, 200, { key: privateKey });
    }
    const body = await readJson(req);
    if (!body.url || !body.url.startsWith('gemini://')) return send(res, 400, { error: 'POST { url: "gemini://..." }' });
    const out = await geminiRequest(body, true);
    console.log(`[gemini] ${out.header.slice(0, 2)} ${body.url}${body.cert ? ' (with identity)' : ''}`);
    send(res, 200, out);
  } catch (e) {
    console.log(`[gemini] ERR ${e.message}`);
    send(res, 502, { error: e.message });
  }
}

module.exports = { geminiBridge };
