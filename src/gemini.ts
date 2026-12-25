import Constants from 'expo-constants';
import GeminiSocket, { type RawResponse } from '../modules/gemini-socket';
import { log } from './log';
import { verifyCert } from './tofu';
import { format, hostPort, parse, resolve } from './url';

export type GeminiResponse = {
  url: string;
  status: number; // two-digit status code
  meta: string; // MIME type, prompt, redirect target, or error message
  body: string; // decoded text (text/* responses)
  bodyBase64?: string | null; // raw bytes for everything else (images, files)
  streamId?: string | null; // promoted live socket (adopt via streams.ts)
  scrollMeta?: {
    author?: string;
    published?: string;
    modified?: string;
    udc?: number;
    lang?: string;
    views?: string;
    isAbstract?: boolean;
  };
  redirects?: string[]; // intermediate URLs followed to reach `url`
};

/** Gemini URLs may be at most 1024 bytes. */
export const MAX_URL_BYTES = 1024;
export function utf8Length(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/** A client certificate to present (a Gemini "identity"). */
export type ClientCert = { cert: string; key: string };

export const TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 5;

/** Which transport is in use: the native TLS module (real builds) or the dev proxy (Expo Go). */
export const transport = GeminiSocket ? 'native' : 'proxy';
log.info(`transport=${transport} metro=${Constants.expoConfig?.hostUri ?? '(none)'}`);

export function proxyBase(): string {
  // hostUri is the Metro server as the phone sees it, e.g. "192.168.1.5:8081"
  // (or a tunnel host). Metro serves the dev bridge at /__gemini.
  const host = Constants.expoConfig?.hostUri ?? 'localhost:8081';
  return `http://${host}/__gemini`;
}

export async function bridgePost(
  path: string,
  payload: object,
): Promise<{ res: Response; text: string; endpoint: string }> {
  const endpoint = `${proxyBase()}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { res, text: await res.text(), endpoint };
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('Timed out waiting for dev bridge.');
    throw new Error(`Can't reach dev bridge at ${endpoint}: ${String(e)}`);
  } finally {
    clearTimeout(timer);
  }
}

const RESTART_HINT =
  'Quit Metro with Ctrl+C and start it again; the bridge only reloads when Metro starts (pressing "r" is not enough).';

let progressSeq = 0;

async function rawRequest(
  url: string,
  identity: ClientCert | null,
  onProgress?: (bytes: number) => void,
): Promise<RawResponse> {
  if (GeminiSocket) {
    const { host, port } = hostPort(url);
    const id = onProgress ? `p${++progressSeq}` : null;
    const sub = id ? GeminiSocket.addListener('onProgress', (e) => e.id === id && onProgress!(e.bytes)) : null;
    try {
      return await GeminiSocket.request(host, port, url, TIMEOUT_MS, identity?.cert ?? null, identity?.key ?? null, id);
    } finally {
      sub?.remove();
    }
  }
  const { res, text, endpoint } = await bridgePost('', { url, ...identity });
  log.info(`bridge ${res.status} ${res.headers.get('content-type')} ${text.length}B from ${endpoint}`);
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (json?.error?.startsWith?.('Pass ?url'))
    throw new Error(`Metro is running an older Gemini bridge. ${RESTART_HINT}`);
  if (json?.error) throw new Error(`Dev bridge: ${json.error}`);
  if (json?.runtimeVersion) {
    throw new Error('Metro is running without the Gemini bridge (it answered with the Expo manifest). ' + RESTART_HINT);
  }
  if (!res.ok || typeof json?.header !== 'string') {
    throw new Error(
      `Unexpected reply from dev bridge (${res.status}) at ${endpoint}. Restart Metro so metro.config.js loads.\n${text.slice(0, 200)}`,
    );
  }
  return json;
}

/** Normalise user input into a gemini:// URL. */
export function normalizeUrl(input: string): string {
  const s = input.trim();
  if (!s) return s;
  return s.includes('://') || /^misfin:/i.test(s) ? s : `gemini://${s}`;
}

/** Address-bar text that isn't an address: a scheme has to start the whole input. */
export function isSearchQuery(input: string): boolean {
  const s = input.trim();
  if (!s) return false;
  // A scheme further in is just a word: "hello gopher://" or '"gemini://"' are
  // searches for those terms, not malformed addresses to open.
  const scheme = /[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.exec(s) ?? /^misfin:/i.exec(s);
  if (scheme) return scheme.index !== 0 || /\s/.test(s);
  if (/\s/.test(s)) return true;
  const host = s.split(/[/?#]/)[0];
  return !host.includes('.') && !host.startsWith('localhost') && !host.includes(':');
}

/** What pressing Go does: open the address, or ask the search engine (Gemini convention: query after ?). */
export function addressTarget(input: string, engine: string): { url: string; search: boolean } {
  if (isSearchQuery(input)) return { url: `${engine.split('?')[0]}?${encodeURIComponent(input.trim())}`, search: true };
  return { url: normalizeUrl(input), search: false };
}

/**
 * The URL as it goes on the wire. Servers must refuse fragments and userinfo (status 59),
 * but links to a section (page#heading) are common: the fragment is the client's business.
 */
export function requestUrl(url: string): string {
  const p = parse(url);
  const authority = p.authority === null ? null : p.authority.slice(p.authority.lastIndexOf('@') + 1);
  return format({ ...p, authority, fragment: null });
}

/** Resolve a (possibly relative) link against the current page URL. */
export function resolveUrl(href: string, base: string): string {
  return resolve(href, base);
}

/** RSA-2048 private key (PKCS#8 PEM), generated natively or by the dev bridge. */
export async function generateKey(): Promise<string> {
  if (GeminiSocket) return GeminiSocket.generateKey();
  const { res, text } = await bridgePost('/keygen', {});
  const json = JSON.parse(text);
  if (!res.ok || !json.key) throw new Error(json.error ?? `Key generation failed. ${RESTART_HINT}`);
  return json.key;
}

/**
 * Fetch a gemini:// URL, following redirects. `identityFor` picks the client
 * certificate (if any) for each URL, so identities follow their scope across redirects.
 */
export async function fetchGemini(
  url: string,
  identityFor: (url: string) => Promise<ClientCert | null> = async () => null,
  onProgress?: (bytes: number) => void, // bytes received (native transport only)
): Promise<GeminiResponse> {
  let current = requestUrl(url);
  const redirects: string[] = [];
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!current.startsWith('gemini://')) throw new Error(`Unsupported scheme: ${current}`);
    const identity = await identityFor(current);
    log.info(`GET ${current}${identity ? ' (with identity)' : ''}`);
    const { header, body, bodyBase64, streamId, certFingerprint, certExpires } = await rawRequest(
      current,
      identity,
      onProgress,
    );
    // Trust on first use: throws CertChanged if the capsule's certificate changed unexpectedly.
    if (certFingerprint) {
      const { host, port } = hostPort(current);
      await verifyCert(
        port === 1965 ? host : `${host}:${port}`,
        certFingerprint.toUpperCase(),
        certExpires ?? null,
        current,
      );
    }
    log.info(`<- ${header}`);
    const m = /^(\d{2})\s?(.*)$/.exec(header);
    if (!m) throw new Error(`Malformed header: ${header}`);
    const status = Number(m[1]);
    const meta = m[2];
    if (status >= 30 && status < 40) {
      const next = requestUrl(resolveUrl(meta, current));
      // Capsules redirect to titan:// to ask for an upload (e.g. BBS comment forms).
      // Hand it back so the navigator opens the Titan composer instead of GETting it.
      if (next.startsWith('titan://')) {
        return { url: next, status, meta, body: '', redirects: [...redirects, current] };
      }
      redirects.push(current);
      current = next;
      continue;
    }
    return {
      url: current,
      status,
      meta,
      body,
      bodyBase64,
      streamId,
      redirects: redirects.length ? redirects : undefined,
    };
  }
  throw new Error('Too many redirects');
}
