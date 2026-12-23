// Gopher, Gophers (Gopher over TLS) and Finger alongside Gemini (the main protocol).
// Responses are mapped onto the same response shape Gemini uses, so the rest of the
// app (pages, history, cache, tabs, media) handles them unchanged.
import GeminiSocket from '../modules/gemini-socket';
import { bridgePost, fetchGemini, TIMEOUT_MS, type ClientCert, type GeminiResponse } from './gemini';
import type { Line } from './gemtext';
import { log } from './log';
import { mimeFromUrl } from './media';
import { verifyCert } from './tofu';
import { parse } from './url';

const MAX_BYTES = 32 * 1024 * 1024; // matches native GeminiSocket and dev bridge

export const GOPHER_MENU = 'text/x-gopher-menu';
export const SUPPORTED_SCHEMES = ['gemini', 'gopher', 'gophers', 'finger'];
export const isBrowsable = (url: string) => SUPPORTED_SCHEMES.includes(url.split(':')[0].toLowerCase());

async function tcp(host: string, port: number, payload: string): Promise<{ text: string; base64: string }> {
  if (GeminiSocket) return GeminiSocket.tcp(host, port, payload, TIMEOUT_MS);
  const { res, text } = await bridgePost('/tcp', { host, port, payload });
  const json = JSON.parse(text);
  if (!res.ok || json.error) throw new Error(json.error ?? `Bridge error ${res.status}`);
  return json;
}

async function tcpTls(
  host: string,
  port: number,
  payload: string,
): Promise<{ text: string; base64: string; certFingerprint?: string | null; certExpires?: number | null }> {
  if (GeminiSocket) return GeminiSocket.tcpTls(host, port, payload, TIMEOUT_MS);
  const { res, text } = await bridgePost('/tls', { host, port, payload });
  const json = JSON.parse(text);
  if (!res.ok || json.error) throw new Error(json.error ?? `Bridge error ${res.status}`);
  return json;
}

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

// ---------- Gopher (RFC 4266 URLs) & Gophers (Gopher over TLS): gopher(s)://host:port/<type><selector>[?search]

const IMAGE_TYPES: Record<string, string> = { g: 'image/gif', p: 'image/png', I: 'image/jpeg' };

/** Item type and selector from a gopher:// or gophers:// URL (a bare host means the root menu). */
export function gopherItem(url: string): { type: string; selector: string; query: string | null } {
  const p = parse(url);
  const path = p.path.replace(/^\//, '');
  const type = path ? path[0] : '1';
  let selector = decode(path.slice(1));
  let query = p.query !== null ? decode(p.query) : null;
  const tab = selector.indexOf('\t'); // some links carry the search in the selector (%09)
  if (tab >= 0) {
    query = selector.slice(tab + 1);
    selector = selector.slice(0, tab);
  }
  return { type, selector, query };
}

function sniff(base64: string, fallback: string): string {
  const head = base64.slice(0, 16);
  if (head.startsWith('iVBORw0KGgo')) return 'image/png';
  if (head.startsWith('/9j/')) return 'image/jpeg';
  if (head.startsWith('R0lGOD')) return 'image/gif';
  if (head.startsWith('UklGR')) return 'image/webp';
  if (head.startsWith('SUQz') || head.startsWith('//')) return 'audio/mpeg';
  if (head.startsWith('T2dnUw')) return 'audio/ogg';
  return fallback;
}

/** Text items end with a lone "." line; drop it. */
const stripTerminator = (text: string) => text.replace(/\r?\n\.\r?\n?$/, '\n');

async function fetchGopher(url: string): Promise<GeminiResponse> {
  const secure = parse(url).scheme === 'gophers';
  const { host, port } = hostPortOf(url, 70);
  const { type, selector, query } = gopherItem(url);
  if (type === '7' && query === null) return { url, status: 10, meta: 'Search', body: '' }; // ask, like Gemini 10
  log.info(`${secure ? 'GOPHERS' : 'GOPHER'} ${host}:${port} ${type}${selector}${query !== null ? ' ?' + query : ''}`);
  const payload = `${selector}${query !== null ? '\t' + query : ''}\r\n`;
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
  if (type === '1' || type === '7') return { url, status: 20, meta: GOPHER_MENU, body: text };
  if (IMAGE_TYPES[type])
    return { url, status: 20, meta: sniff(base64, IMAGE_TYPES[type]), body: '', bodyBase64: base64 };
  if (type === 's') return { url, status: 20, meta: sniff(base64, 'audio/mpeg'), body: '', bodyBase64: base64 };
  if (type === ';') {
    const mime = sniff(base64, mimeFromUrl(selector) ?? 'video/mp4');
    return { url, status: 20, meta: mime, body: '', bodyBase64: base64 };
  }
  if (type === '9' || type === '5' || type === '4' || type === '6') {
    const mime = sniff(base64, 'application/octet-stream');
    return { url, status: 20, meta: mime, body: '', bodyBase64: base64 };
  }
  return { url, status: 20, meta: 'text/plain', body: stripTerminator(text) }; // 0, h, and anything else
}

/**
 * Gopher menu → page lines. Info lines keep their layout (menus are made for monospace).
 * On a gophers:// menu, same-host/port links stay on gophers:// while cross-host links
 * use gopher:// (classic menus don't carry a scheme and remote servers may lack TLS).
 */
export function parseGopherMenu(body: string, baseUrl?: string): Line[] {
  const base = baseUrl ? parse(baseUrl) : null;
  const baseSecure = base?.scheme === 'gophers';
  const baseHP = baseUrl ? hostPortOf(baseUrl, 70) : null;
  const out: Line[] = [];
  let info: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    if (raw === '.') break;
    if (!raw) {
      out.push({ kind: 'text', text: '', gopher: true });
      continue;
    }
    const type = raw[0];
    const [display = '', selector = '', host = '', port = '70'] = raw.slice(1).split('\t');
    if (type === 'i' || type === '3' || type === '8' || type === 'T' || type === '+') {
      out.push({ kind: 'text', text: display, gopher: true });
      continue;
    }
    if (type === 'h' && selector.startsWith('URL:')) {
      out.push({ kind: 'link', url: selector.slice(4), href: selector.slice(4), label: display, gopher: true });
      continue;
    }
    if (!host) {
      out.push({ kind: 'text', text: display, gopher: true });
      continue;
    }
    const sel = selector.split('/').map(encodeURIComponent).join('/');
    const itemPort = port ? Number(port) : 70;
    const sameHost =
      baseSecure && baseHP && host.toLowerCase() === baseHP.host.toLowerCase() && itemPort === baseHP.port;
    const scheme = sameHost ? 'gophers' : 'gopher';
    const href = `${scheme}://${host}${port && port !== '70' ? ':' + port : ''}/${type}${sel}`;
    out.push({ kind: 'link', url: href, href, label: display, gopher: true });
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
          ? sniff(base64, mimeFromUrl(finalUrl) ?? mimeFromUrl(url) ?? (rawMime || 'application/octet-stream'))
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

/** Fetch any supported URL: Gemini (identities, TOFU, redirects), Gopher, Gophers, Finger. */
export async function fetchAny(
  url: string,
  identityFor?: (url: string) => Promise<ClientCert | null>,
  onProgress?: (bytes: number) => void,
): Promise<GeminiResponse> {
  const scheme = parse(url).scheme;
  if (scheme === 'gopher' || scheme === 'gophers') return fetchGopher(url);
  if (scheme === 'finger') return fetchFinger(url);
  return fetchGemini(url, identityFor, onProgress);
}

/** Fetch media or a download from any supported protocol, including http(s) links. */
export async function fetchMedia(
  url: string,
  identityFor?: (url: string) => Promise<ClientCert | null>,
  onProgress?: (bytes: number) => void,
): Promise<GeminiResponse> {
  const scheme = parse(url).scheme;
  if (scheme === 'http' || scheme === 'https') return fetchHttp(url, onProgress);
  return fetchAny(url, identityFor, onProgress);
}
