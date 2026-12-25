// Gopher, Gophers (Gopher over TLS) and Finger alongside Gemini (the main protocol).
// Responses are mapped onto the same response shape Gemini uses, so the rest of the
// app (pages, history, cache, tabs, media) handles them unchanged.
import { fetchGemini, TIMEOUT_MS, type ClientCert, type GeminiResponse } from './gemini';
import type { Line } from './gemtext';
import { log } from './log';
import { isBinaryBase64, mimeFromUrl, sniffMime } from './media';
import { verifyCert } from './tofu';
import { parse } from './url';
import { fetchSpartan } from './protocols/spartan';
import { fetchNex } from './protocols/nex';
import { fetchGuppy } from './protocols/guppy';
import { fetchScroll } from './protocols/scroll';
import { decodeBase64, decodeText, encodeBase64, tcp, tcpTls } from './protocols/wire';

const MAX_BYTES = 32 * 1024 * 1024; // matches native GeminiSocket and dev bridge

export const GOPHER_MENU = 'text/x-gopher-menu';
export const SUPPORTED_SCHEMES = ['gemini', 'gopher', 'gopher+', 'gophers', 'finger', 'spartan', 'nex', 'guppy', 'scroll'];
export const isBrowsable = (url: string) => SUPPORTED_SCHEMES.includes(url.split(':')[0].toLowerCase());

function hostPortOf(url: string, fallback: number) {
  const auth = parse(url).authority ?? '';
  const hostport = auth.slice(auth.lastIndexOf('@') + 1);
  const m = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(hostport);
  return { host: (m?.[1] ?? hostport).replace(/^\[|\]$/g, ''), port: m?.[2] ? Number(m[2]) : fallback };
}

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// ---------- Finger (RFC 1288): finger://host/user or finger://user@host

async function fetchFinger(url: string): Promise<GeminiResponse> {
  const p = parse(url);
  const { host, port } = hostPortOf(url, 79);
  const auth = p.authority ?? '';
  const user = auth.includes('@') ? auth.slice(0, auth.indexOf('@')) : decode(p.path.replace(/^\//, ''));
  log.info(`FINGER ${user || '(all)'}@${host}:${port}`);
  const { text } = await tcp(host, port, `${user}\r\n`);
  return { url, status: 20, meta: 'text/plain', body: text };
}

// ---------- Gopher (RFC 4266), Gopher+ & Gophers: gopher(+|s)://host:port/<type><selector>[?search]

const IMAGE_TYPES: Record<string, string> = { g: 'image/gif', p: 'image/png', I: 'image/jpeg' };

/** Item type, selector, optional query and Gopher+ suffix from a gopher(s|+):// URL. */
export function gopherItem(url: string): { type: string; selector: string; query: string | null; plus: string | null } {
  const p = parse(url);
  const path = p.path.replace(/^\//, '');
  const type = path ? path[0] : '1';
  let selector = decode(path.slice(1));
  let query = p.query !== null ? decode(p.query) : null;
  let plus: string | null = null;
  const tab = selector.indexOf('\t'); // some links carry search or Gopher+ view/info after %09
  if (tab >= 0) {
    const extra = selector.slice(tab + 1);
    selector = selector.slice(0, tab);
    if (extra === '!' || extra === '$' || extra.startsWith('+')) plus = extra;
    else query = extra;
  }
  return { type, selector, query, plus };
}

/**
 * Unwrap a Gopher+ response framing line if present:
 *  - `+<bytes>\r\n`, `+-1\r\n` (dot-terminated), or `+-2\r\n` (close-terminated)
 *  - `--<code>\r\n<message>` error replies
 * Plain Gopher replies pass through untouched.
 */
function unwrapGopherPlus(
  text: string,
  base64: string,
): { ok: true; text: string; base64: string } | { ok: false; status: number; meta: string } {
  const bytes = decodeBase64(base64);
  let end = -1;
  for (let i = 1; i < Math.min(bytes.length, 64); i++) {
    if (bytes[i - 1] === 13 && bytes[i] === 10) {
      end = i + 1;
      break;
    }
  }
  if (end < 0) return { ok: true, text, base64 };
  const head = new TextDecoder('utf-8').decode(bytes.subarray(0, end - 2));
  if (/^\+(?:-1|-2|\d+)$/.test(head)) {
    const bodyBase64 = encodeBase64(bytes.subarray(end));
    return { ok: true, text: decodeText(bodyBase64), base64: bodyBase64 };
  }
  const err = /^--(\d+)(?:\s+(.*))?$/.exec(head);
  if (err) {
    const body = decodeText(encodeBase64(bytes.subarray(end))).trim();
    const message = (err[2] || body.split(/\r?\n/)[0] || `Gopher+ error ${err[1]}`).trim();
    return { ok: false, status: err[1] === '2' ? 40 : 51, meta: message };
  }
  return { ok: true, text, base64 };
}

/** Text items end with a lone "." line; drop it and its framing newline. */
const stripTerminator = (text: string) => text.replace(/(?:\r?\n)?\.\r?\n?$/, '');

async function fetchGopher(url: string): Promise<GeminiResponse> {
  const scheme = parse(url).scheme;
  const secure = scheme === 'gophers';
  const isPlus = scheme === 'gopher+';
  const { host, port } = hostPortOf(url, 70);
  const { type, selector, query, plus } = gopherItem(url);
  if (type === '7' && query === null && !plus) return { url, status: 10, meta: 'Search', body: '' }; // ask, like Gemini 10
  const plusSuffix = plus ?? (isPlus ? (type === '1' ? '$' : '+') : null);
  const parts = [selector];
  if (query !== null) parts.push(query);
  if (plusSuffix !== null) parts.push(plusSuffix);
  log.info(`${scheme.toUpperCase()} ${host}:${port} ${type}${selector}${query !== null ? ' ?' + query : ''}${plusSuffix ? ' ' + plusSuffix : ''}`);
  const payload = `${parts.join('\t')}\r\n`;
  let text: string;
  let base64: string;
  if (secure) {
    const reply = await tcpTls(host, port, payload);
    if (reply.certFingerprint) {
      // Include port (even 70) so a gophers:// host never collides with gemini:// on 1965.
      await verifyCert(`${host}:${port}`, reply.certFingerprint.toUpperCase(), reply.certExpires ?? null, url);
    }
    text = reply.text;
    base64 = reply.base64;
  } else {
    ({ text, base64 } = await tcp(host, port, payload));
  }
  const unwrapped = unwrapGopherPlus(text, base64);
  if (!unwrapped.ok) return { url, status: unwrapped.status, meta: unwrapped.meta, body: '' };
  ({ text, base64 } = unwrapped);
  if (plusSuffix === '!' || plusSuffix === '$') {
    return { url, status: 20, meta: GOPHER_MENU, body: text };
  }
  if (type === '1' || type === '7') return { url, status: 20, meta: GOPHER_MENU, body: text };
  if (IMAGE_TYPES[type])
    return { url, status: 20, meta: sniffMime(base64, IMAGE_TYPES[type]), body: '', bodyBase64: base64 };
  if (type === 's') return { url, status: 20, meta: sniffMime(base64, 'audio/mpeg'), body: '', bodyBase64: base64 };
  if (type === ';') {
    const mime = sniffMime(base64, mimeFromUrl(selector) ?? 'video/mp4');
    return { url, status: 20, meta: mime, body: '', bodyBase64: base64 };
  }
  if (type === '9' || type === '5' || type === '4' || type === '6' || type === 'd' || type === 'P' || type === 'M') {
    const extMime = mimeFromUrl(selector);
    const mime = sniffMime(base64, extMime ?? (type === 'P' ? 'application/pdf' : 'application/octet-stream'));
    return { url, status: 20, meta: mime, body: '', bodyBase64: base64 };
  }
  const extMime = mimeFromUrl(selector);
  if ((extMime && !extMime.startsWith('text/')) || isBinaryBase64(base64)) {
    const mime = sniffMime(base64, extMime ?? 'application/octet-stream');
    return { url, status: 20, meta: mime, body: '', bodyBase64: base64 };
  }
  return { url, status: 20, meta: 'text/plain', body: stripTerminator(text) }; // 0, h, and anything else
}

/**
 * Gopher / Gopher+ menu → page lines. Info lines keep their layout (menus are made for monospace).
 * On a gophers:// menu, same-host/port links stay on gophers:// while cross-host links
 * use gopher:// (classic menus don't carry a scheme and remote servers may lack TLS).
 * Gopher+ attribute blocks (+INFO, +VIEWS, +ABSTRACT, +ADMIN) are rendered as links and notes.
 */
export function parseGopherMenu(body: string, baseUrl?: string): Line[] {
  const base = baseUrl ? parse(baseUrl) : null;
  const baseSecure = base?.scheme === 'gophers';
  const basePlus = base?.scheme === 'gopher+';
  const baseHP = baseUrl ? hostPortOf(baseUrl, 70) : null;
  const out: Line[] = [];
  const rows = body.split(/\r?\n/);
  // split() adds a phantom row when an unterminated menu simply ends in CRLF.
  if (rows[rows.length - 1] === '') rows.pop();
  const isPlusMenu = rows.some((r) => /^\+(?:INFO|ADMIN|VIEWS|ABSTRACT):/i.test(r));
  let section = '';
  type PlusItem = { type: string; sel: string; host: string; port: string; scheme: string };
  let lastItem: PlusItem | null = null;
  const buildHref = (type: string, selector: string, host: string, port: string, plusFlag?: string) => {
    const sel = selector.split('/').map(encodeURIComponent).join('/');
    const itemPort = port ? Number(port) : 70;
    const sameHost =
      baseHP && host.toLowerCase() === baseHP.host.toLowerCase() && itemPort === baseHP.port;
    const scheme = sameHost && baseSecure ? 'gophers' : sameHost && basePlus && plusFlag === '+' ? 'gopher+' : 'gopher';
    return { scheme, sel, href: `${scheme}://${host}${port && port !== '70' ? ':' + port : ''}/${type}${sel}` };
  };
  const pushMenuRow = (raw: string): PlusItem | null => {
    if (!raw) {
      out.push({ kind: 'text', text: '', gopher: true });
      return null;
    }
    const type = raw[0];
    const [display = '', selector = '', host = '', port = '70', plusFlag = ''] = raw.slice(1).split('\t');
    if (type === 'i' || type === '3' || type === '8' || type === 'T' || type === '+') {
      out.push({ kind: 'text', text: display, gopher: true });
      return null;
    }
    if (type === 'h') {
      const urlSel = /^\/?URL:(.*)$/i.exec(selector);
      if (urlSel) {
        const target = urlSel[1].trim();
        out.push({ kind: 'link', url: target, href: target, label: display, gopher: true });
        return null;
      }
    }
    if (!host) {
      out.push({ kind: 'text', text: display, gopher: true });
      return null;
    }
    const { scheme, sel, href } = buildHref(type, selector, host, port, plusFlag.trim());
    out.push({ kind: 'link', url: href, href, label: display, gopher: true });
    return { type, sel, host, port, scheme };
  };
  for (const raw of rows) {
    if (raw === '.') break;
    if (isPlusMenu) {
      const block = /^\+([A-Z]+):[ \t]?(.*)$/i.exec(raw);
      if (block) {
        section = block[1].toUpperCase();
        if (section === 'INFO' && block[2]) {
          const item = pushMenuRow(block[2]);
          if (item) lastItem = item;
        } else if (section === 'ABSTRACT' && block[2]) out.push({ kind: 'text', text: block[2], gopher: true });
        else if (section === 'ADMIN' && block[2]) out.push({ kind: 'text', text: block[2], gopher: true });
        continue;
      }
      if (section === 'VIEWS' && lastItem && /^\s+([^:\s]+):/.test(raw)) {
        const view = /^\s+([^:\s]+):/.exec(raw)![1];
        const portPart = lastItem.port && lastItem.port !== '70' ? `:${lastItem.port}` : '';
        const href = `${lastItem.scheme}://${lastItem.host}${portPart}/${lastItem.type}${lastItem.sel}%09+${encodeURIComponent(view)}`;
        out.push({ kind: 'link', url: href, href, label: `View: ${raw.trim()}`, gopher: true });
        continue;
      }
      if (section === 'ABSTRACT' || section === 'ADMIN') {
        out.push({ kind: 'text', text: raw.replace(/^ /, ''), gopher: true });
        continue;
      }
    }
    const item = pushMenuRow(raw);
    if (item) lastItem = item;
  }
  return out;
}

function blobToBase64(blob: Blob): Promise<string> {
  if (!blob.size) return Promise.resolve('');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : '');
    };
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read response."));
    reader.onabort = () => reject(new Error('Aborted'));
    reader.readAsDataURL(blob);
  });
}

function httpErrorStatus(httpStatus: number): { status: number; meta: string } {
  if (httpStatus === 404) return { status: 51, meta: 'Not found' };
  if (httpStatus === 410) return { status: 52, meta: 'Gone' };
  if (httpStatus >= 500) return { status: 40, meta: `HTTP ${httpStatus}` };
  return { status: 50, meta: `HTTP ${httpStatus}` };
}

/**
 * Fetch an http(s) media link using XHR + blob so Expo Go and release builds share one
 * path, with live byte progress and native base64 conversion via FileReader.
 */
function fetchHttp(url: string, onProgress?: (bytes: number) => void): Promise<GeminiResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let done = false;
    let lastProgress = 0;
    const fail = (err: Error) => {
      if (done) return;
      done = true;
      reject(err);
    };
    xhr.open('GET', url);
    xhr.responseType = 'blob';
    xhr.timeout = TIMEOUT_MS;
    xhr.onreadystatechange = () => {
      if (xhr.readyState !== 2) return; // HEADERS_RECEIVED
      const len = Number(xhr.getResponseHeader('content-length'));
      if (len > MAX_BYTES) {
        xhr.abort();
        fail(new Error('File is too large (over 32 MB).'));
      }
    };
    xhr.onprogress = (e) => {
      if (e.loaded > MAX_BYTES) {
        xhr.abort();
        fail(new Error('File is too large (over 32 MB).'));
        return;
      }
      const now = Date.now();
      if (onProgress && e.loaded > 0 && now - lastProgress >= 100) {
        lastProgress = now;
        onProgress(e.loaded);
      }
    };
    xhr.onerror = () => fail(new Error("Couldn't connect."));
    xhr.ontimeout = () => fail(new Error('Timed out'));
    xhr.onabort = () => fail(new Error('Aborted'));
    xhr.onload = async () => {
      if (done) return;
      done = true;
      const finalUrl = xhr.responseURL || url;
      const blob = xhr.response as Blob | null;
      try {
        if (xhr.status === 0) return reject(new Error("Couldn't connect."));
        if (xhr.status < 200 || xhr.status >= 300) {
          const err = httpErrorStatus(xhr.status);
          return resolve({ url: finalUrl, status: err.status, meta: err.meta, body: '' });
        }
        const rawMime = (xhr.getResponseHeader('content-type') ?? '').split(';')[0].trim().toLowerCase();
        if (rawMime.startsWith('text/')) {
          return resolve({ url: finalUrl, status: 20, meta: rawMime, body: '' });
        }
        if (!blob || blob.size > MAX_BYTES) {
          return reject(new Error(blob ? 'File is too large (over 32 MB).' : 'Empty response.'));
        }
        const base64 = await blobToBase64(blob);
        const generic = !rawMime || rawMime === 'application/octet-stream' || rawMime === 'binary/octet-stream';
        const mime = generic
          ? sniffMime(base64, mimeFromUrl(finalUrl) ?? mimeFromUrl(url) ?? (rawMime || 'application/octet-stream'))
          : rawMime;
        log.info(`HTTP ${xhr.status} ${mime} ${blob.size}B ${url}`);
        resolve({ url: finalUrl, status: 20, meta: mime, body: '', bodyBase64: base64 });
      } catch (e: any) {
        reject(e instanceof Error ? e : new Error(String(e)));
      } finally {
        if (blob && typeof (blob as any).close === 'function') (blob as any).close();
      }
    };
    xhr.send();
  });
}

/** Fetch any supported URL: Gemini (identities, TOFU, redirects), Gopher, Gophers, Finger, Scroll, etc. */
export async function fetchAny(
  url: string,
  identityFor?: (url: string) => Promise<ClientCert | null>,
  onProgress?: (bytes: number) => void,
  options?: { scrollLanguages?: string },
): Promise<GeminiResponse> {
  const scheme = parse(url).scheme;
  if (scheme === 'gopher' || scheme === 'gopher+' || scheme === 'gophers') return fetchGopher(url);
  if (scheme === 'finger') return fetchFinger(url);
  if (scheme === 'spartan') return fetchSpartan(url);
  if (scheme === 'nex') return fetchNex(url);
  if (scheme === 'guppy') return fetchGuppy(url);
  if (scheme === 'scroll') return fetchScroll(url, identityFor, { languages: options?.scrollLanguages });
  if (scheme === 'gemini') return fetchGemini(url, identityFor, onProgress);
  throw new Error(`Unsupported protocol: ${scheme || '(missing)'}`);
}

/** Fetch media or a download from any supported protocol, including http(s) links. */
export async function fetchMedia(
  url: string,
  identityFor?: (url: string) => Promise<ClientCert | null>,
  onProgress?: (bytes: number) => void,
  options?: { scrollLanguages?: string },
): Promise<GeminiResponse> {
  const scheme = parse(url).scheme;
  if (scheme === 'http' || scheme === 'https') return fetchHttp(url, onProgress);
  return fetchAny(url, identityFor, onProgress, options);
}
