import Constants from 'expo-constants';
import { Platform } from 'react-native';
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
  // A browser cannot reach Metro's in-process bridge. The web build talks to the
  // separately deployed C proxy; Expo Go keeps using the bridge below.
  if (Platform.OS === 'web') {
    return (process.env.EXPO_PUBLIC_PROXY_URL || 'http://localhost:8765').replace(/\/$/, '');
  }
  // hostUri is the Metro server as the phone sees it, e.g. "192.168.1.5:8081"
  // (or a tunnel host). Metro serves the dev bridge at /__gemini.
  const host = Constants.expoConfig?.hostUri ?? 'localhost:8081';
  return `http://${host}/__gemini`;
}

/** HTTPS-hosted web builds must declare loopback requests for current browsers. */
export function proxyFetch(endpoint: string, init: RequestInit = {}): Promise<Response> {
  let targetAddressSpace: 'loopback' | undefined;
  try {
    const target = new URL(endpoint);
    const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (target.protocol === 'http:' &&
        (host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host))) {
      targetAddressSpace = 'loopback';
    }
  } catch {
    // Let fetch produce its usual invalid-URL error.
  }
  const localOptions = targetAddressSpace ? { targetAddressSpace } : {};
  return fetch(endpoint, { ...init, ...localOptions } as RequestInit);
}

export async function bridgePost(
  path: string,
  payload: object,
): Promise<{ res: Response; text: string; endpoint: string }> {
  const endpoint = `${proxyBase()}${path}`;
  const token = process.env.EXPO_PUBLIC_PROXY_TOKEN;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  let res: Response;
  try {
    res = await proxyFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { res, text: await res.text(), endpoint };
  } catch (e: any) {
    const service = Platform.OS === 'web' ? 'proxy' : 'dev bridge';
    if (e?.name === 'AbortError') throw new Error(`Timed out waiting for ${service}.`);
    throw new Error(`Can't reach ${service} at ${endpoint}: ${String(e)}`);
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
  if (Platform.OS === 'web') {
    const { res, text, endpoint } = await bridgePost('/fetch', { url, ...identity });
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (json?.error) throw new Error(`Proxy: ${json.error}`);
    if (!res.ok || typeof json?.header !== 'string' || typeof json?.bodyBase64 !== 'string') {
      throw new Error(`Unexpected reply from proxy (${res.status}) at ${endpoint}.`);
    }
    const meta = /^\d{2}\s+(.*)$/.exec(json.header)?.[1] ?? '';
    const mime = meta.split(';', 1)[0].trim().toLowerCase();
    const isText = mime.startsWith('text/') || mime === 'application/json' || mime.endsWith('+json');
    const extra = { streamId: json.streamId ?? null, certFingerprint: json.certFingerprint ?? null, certExpires: json.certExpires ?? null };
    if (!isText) return { header: json.header, body: '', bodyBase64: json.bodyBase64, ...extra };
    const charset = /charset\s*=\s*["']?([^;\s"']+)/i.exec(meta)?.[1] ?? 'utf-8';
    let body: string;
    try {
      body = new TextDecoder(charset).decode(Uint8Array.from(atob(json.bodyBase64), (c) => c.charCodeAt(0)));
    } catch {
      body = new TextDecoder().decode(Uint8Array.from(atob(json.bodyBase64), (c) => c.charCodeAt(0)));
    }
    return { header: json.header, body, ...extra };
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
  // The navigator's Copy encoded link action wraps the whole capsule URL with
  // encodeURIComponent. Decode only when that produces an absolute URI, so
  // ordinary percent-encoded path/query components stay untouched.
  const encoded = input.trim();
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(encoded)) {
    try {
      const decoded = decodeURIComponent(encoded);
      if (decoded !== encoded && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded)) {
        return { url: normalizeUrl(decoded), search: false };
      }
    } catch {
      // Malformed escapes remain normal address text and follow existing handling.
    }
  }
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
  if (Platform.OS === 'web') {
    if (!globalThis.crypto?.subtle) throw new Error('Key generation requires HTTPS or localhost.');
    const pair = await globalThis.crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    );
    const der = new Uint8Array(await globalThis.crypto.subtle.exportKey('pkcs8', pair.privateKey));
    let binary = '';
    for (const byte of der) binary += String.fromCharCode(byte);
    const base64 = btoa(binary).match(/.{1,64}/g)?.join('\n') ?? '';
    return `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----\n`;
  }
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
