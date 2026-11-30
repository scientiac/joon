// Gopher and Finger alongside Gemini (the main protocol). Both are plain TCP; their
// responses are mapped onto the same response shape Gemini uses, so the rest of the
// app (pages, history, cache, tabs, media) handles them unchanged.
import GeminiSocket from '../modules/gemini-socket';
import { bridgePost, fetchGemini, TIMEOUT_MS, type ClientCert, type GeminiResponse } from './gemini';
import type { Line } from './gemtext';
import { log } from './log';
import { parse } from './url';

export const GOPHER_MENU = 'text/x-gopher-menu';
export const SUPPORTED_SCHEMES = ['gemini', 'gopher', 'finger'];
export const isBrowsable = (url: string) => SUPPORTED_SCHEMES.includes(url.split(':')[0].toLowerCase());

async function tcp(host: string, port: number, payload: string): Promise<{ text: string; base64: string }> {
  if (GeminiSocket) return GeminiSocket.tcp(host, port, payload, TIMEOUT_MS);
  const { res, text } = await bridgePost('/tcp', { host, port, payload });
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

// ---------- Gopher (RFC 4266 URLs): gopher://host:port/<type><selector>[?search]

const IMAGE_TYPES: Record<string, string> = { g: 'image/gif', p: 'image/png', I: 'image/jpeg' };

/** Item type and selector from a gopher:// URL (a bare host means the root menu). */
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
  const { host, port } = hostPortOf(url, 70);
  const { type, selector, query } = gopherItem(url);
  if (type === '7' && query === null) return { url, status: 10, meta: 'Search', body: '' }; // ask, like Gemini 10
  log.info(`GOPHER ${host}:${port} ${type}${selector}${query !== null ? ' ?' + query : ''}`);
  const { text, base64 } = await tcp(host, port, `${selector}${query !== null ? '\t' + query : ''}\r\n`);
  if (type === '1' || type === '7') return { url, status: 20, meta: GOPHER_MENU, body: text };
  if (IMAGE_TYPES[type])
    return { url, status: 20, meta: sniff(base64, IMAGE_TYPES[type]), body: '', bodyBase64: base64 };
  if (type === 's') return { url, status: 20, meta: sniff(base64, 'audio/mpeg'), body: '', bodyBase64: base64 };
  if (type === '9' || type === '5' || type === '4' || type === '6') {
    const mime = sniff(base64, 'application/octet-stream');
    return { url, status: 20, meta: mime, body: '', bodyBase64: base64 };
  }
  return { url, status: 20, meta: 'text/plain', body: stripTerminator(text) }; // 0, h, and anything else
}

/** Gopher menu → page lines. Info lines keep their layout (menus are made for monospace). */
export function parseGopherMenu(body: string): Line[] {
  const out: Line[] = [];
  let info: string[] = [];
  const flush = () => {
    if (info.length) out.push({ kind: 'pre', text: info.join('\n'), alt: '' });
    info = [];
  };
  for (const raw of body.split(/\r?\n/)) {
    if (raw === '.') break;
    if (!raw) continue;
    const type = raw[0];
    const [display = '', selector = '', host = '', port = '70'] = raw.slice(1).split('\t');
    if (type === 'i' || type === '3' || type === '8' || type === 'T' || type === '+') {
      info.push(display);
      continue;
    }
    flush();
    if (type === 'h' && selector.startsWith('URL:')) {
      out.push({ kind: 'link', url: selector.slice(4), href: selector.slice(4), label: display });
      continue;
    }
    if (!host) {
      info.push(display);
      continue;
    }
    const sel = selector.split('/').map(encodeURIComponent).join('/');
    const href = `gopher://${host}${port && port !== '70' ? ':' + port : ''}/${type}${sel}`;
    out.push({ kind: 'link', url: href, href, label: display });
  }
  flush();
  return out;
}

/** Fetch any supported URL: Gemini (identities, TOFU, redirects), Gopher, Finger. */
export async function fetchAny(
  url: string,
  identityFor?: (url: string) => Promise<ClientCert | null>,
  onProgress?: (bytes: number) => void,
): Promise<GeminiResponse> {
  const scheme = url.split(':')[0].toLowerCase();
  if (scheme === 'gopher') return fetchGopher(url);
  if (scheme === 'finger') return fetchFinger(url);
  return fetchGemini(url, identityFor, onProgress);
}
