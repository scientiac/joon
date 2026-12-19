// Titan (titan://): Gemini's companion upload protocol (same port 1965, TLS, TOFU and
// client certificates). Requests carry `;mime=...;size=...;token=...;edit;...` parameters
// on the URL followed by CRLF and the raw payload bytes; responses follow Gemini's format.
import forge from 'node-forge';
import GeminiSocket, { type RawResponse } from '../modules/gemini-socket';
import {
  bridgePost,
  fetchGemini,
  MAX_URL_BYTES,
  TIMEOUT_MS,
  utf8Length,
  type ClientCert,
  type GeminiResponse,
} from './gemini';
import { log } from './log';
import { mimeFromUrl } from './media';
import { verifyCert } from './tofu';
import { format, hostPort, parse, resolve } from './url';

export const TITAN_MAX_BYTES = 32 * 1024 * 1024; // matches native GeminiSocket and dev bridge

/** A Titan URL parameter (`value === null` for bare flags such as `;edit`, `;append`, `;delete`). */
export type TitanParam = { key: string; value: string | null };

export type TitanTarget = {
  url: string; // base titan:// URL (preserving ?query, without ;parameters, userinfo or #fragment)
  mime?: string; // pre-filled from ;mime=...
  size?: number; // hinted from ;size=...
  token?: string; // pre-filled from ;token=...
  edit: boolean; // true when ;edit (or ;edit=1 / ;edit=true) was present
  editValue?: string | null; // null for bare ;edit, string when link carried ;edit=<value>
  params: TitanParam[]; // any other ;key=value or bare ;flag parameters in order
};

export type TitanDraft = {
  mode: 'text' | 'file';
  text: string;
  mime: string;
  token: string;
  edit: boolean;
  editValue?: string | null;
  params: TitanParam[];
  tokenFromSite?: boolean; // true when pre-filled from the saved per-site token
  file?: { name: string; uri: string; size: number; base64: string; mime: string };
};

export const isTitanUrl = (url: string): boolean => parse(url).scheme === 'titan';

const RESERVED_PARAMS = new Set(['mime', 'size', 'token', 'edit']);

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const stripControls = (s: string) => s.replace(/[\r\n]/g, '');

const encodeMime = (s: string) => stripControls(s).trim().replace(/[;\s?#]/g, encodeURIComponent);
// Only escape delimiters/whitespace/% so tokens containing +, / or = stay intact.
const encodeToken = (s: string) => stripControls(s).trim().replace(/[%\s;?#]/g, encodeURIComponent);
const encodeParamPart = (s: string) => stripControls(s).trim().replace(/[%\s;?#]/g, encodeURIComponent);

/**
 * Parse a titan:// URL into its clean target (preserving `?query` if present) plus all
 * `;parameters` (`mime`, `size`, `token`, `edit`, and any custom flags/key-value pairs).
 */
export function parseTitanUrl(rawUrl: string): TitanTarget {
  const p = parse(rawUrl);
  const authority = p.authority === null ? null : p.authority.slice(p.authority.lastIndexOf('@') + 1);
  // Parameters follow the target resource (path + optional ?query) separated by ';'.
  const rest = `${p.path}${p.query !== null ? `?${p.query}` : ''}`;
  const [resource, ...rawParams] = rest.split(';');
  const qIndex = resource.indexOf('?');
  const basePath = qIndex >= 0 ? resource.slice(0, qIndex) : resource;
  const query = qIndex >= 0 ? resource.slice(qIndex + 1) : null;

  let mime: string | undefined;
  let size: number | undefined;
  let token: string | undefined;
  let edit = false;
  let editValue: string | null | undefined;
  const params: TitanParam[] = [];

  for (const part of rawParams) {
    if (!part.trim()) continue;
    const eq = part.indexOf('=');
    const key = (eq < 0 ? part : part.slice(0, eq)).trim();
    if (!key) continue;
    const lower = key.toLowerCase();
    const rawValue = eq < 0 ? null : part.slice(eq + 1);
    const value = rawValue === null ? null : safeDecode(rawValue);

    if (lower === 'mime') {
      if (value) mime = value;
    } else if (lower === 'size') {
      const n = value !== null && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
      if (Number.isFinite(n)) size = n;
    } else if (lower === 'token') {
      if (value !== null && value !== '') token = value;
    } else if (lower === 'edit') {
      const norm = value?.trim().toLowerCase();
      if (norm === '0' || norm === 'false' || norm === 'no') {
        edit = false;
        editValue = undefined;
      } else {
        edit = true;
        editValue = value && value.trim() !== '' ? value : null;
      }
    } else {
      params.push({ key: safeDecode(key), value });
    }
  }

  const cleanUrl = format({ scheme: 'titan', authority, path: basePath || '/', query, fragment: null });
  return { url: cleanUrl, mime, size, token, edit, editValue, params };
}

/** Companion gemini:// URL for a titan:// target (for `;edit` prefetch and relative redirects). */
export function companionGeminiUrl(titanUrl: string): string {
  const { url } = parseTitanUrl(titanUrl);
  return 'gemini:' + url.slice('titan:'.length);
}

/** Format extra parameters as a semicolon-separated string for editing (e.g. `append;lang=en`). */
export function formatTitanParams(params: TitanParam[]): string {
  return params.map((p) => (p.value === null ? p.key : `${p.key}=${p.value}`)).join('; ');
}

/** Parse a user-entered parameter string (e.g. `append; lang=en; delete`) into `TitanParam[]`. */
export function parseTitanParams(text: string): TitanParam[] {
  const out: TitanParam[] = [];
  for (const raw of text.split(';')) {
    const part = raw.trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = stripControls(eq < 0 ? part : part.slice(0, eq)).trim();
    if (!key || RESERVED_PARAMS.has(key.toLowerCase())) continue;
    const value = eq < 0 ? null : stripControls(part.slice(eq + 1));
    out.push({ key, value });
  }
  return out;
}

/** Smart default MIME type, matching Lagrange: .gmi → text/gemini, text → text/plain. */
export function defaultTitanMime(
  url: string,
  mode: 'text' | 'file',
  fileMime?: string | null,
  fileName?: string | null,
): string {
  if (mode === 'file') {
    const clean = fileMime?.split(';')[0].trim();
    if (clean) return clean;
    if (fileName) return mimeFromUrl(fileName) ?? 'application/octet-stream';
    return 'application/octet-stream';
  }
  const path = (parse(parseTitanUrl(url).url).path || '').toLowerCase();
  if (path.endsWith('.gmi') || path.endsWith('.gemini')) return 'text/gemini';
  return 'text/plain';
}

/** Encode a UTF-8 string into exact byte length and base64 payload (safe for Unicode/emoji). */
export function utf8ToBase64(text: string): { size: number; base64: string } {
  if (!text) return { size: 0, base64: '' };
  const utf8 = forge.util.encodeUtf8(text);
  return { size: utf8.length, base64: forge.util.encode64(utf8) };
}

/** Exact decoded byte length of a base64 string (ignores whitespace, accounts for = padding). */
export function base64ByteLength(base64: string): number {
  const clean = base64.replace(/\s+/g, '');
  if (!clean) return 0;
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
}

/**
 * Format the wire URL with `;mime=...;size=...;token=...;edit;...` (Lagrange order first).
 * Only escapes delimiters/whitespace in token so tokens containing +, / or = stay intact.
 */
export function buildTitanUrl(
  baseUrl: string,
  size: number,
  mime: string,
  token?: string,
  opts?: { edit?: boolean; editValue?: string | null; params?: TitanParam[] },
): string {
  const { url } = parseTitanUrl(baseUrl);
  const parts: string[] = [];
  const cleanMime = encodeMime(mime);
  if (cleanMime) parts.push(`mime=${cleanMime}`);
  parts.push(`size=${size}`);
  const cleanToken = token ? encodeToken(token) : '';
  if (cleanToken) parts.push(`token=${cleanToken}`);
  if (opts?.edit) {
    const val = opts.editValue ? encodeParamPart(opts.editValue) : '';
    parts.push(val ? `edit=${val}` : 'edit');
  }
  for (const p of opts?.params ?? []) {
    const key = encodeParamPart(p.key);
    if (!key || RESERVED_PARAMS.has(key.toLowerCase())) continue;
    if (p.value === null) parts.push(key);
    else parts.push(`${key}=${encodeParamPart(p.value)}`);
  }
  return `${url};${parts.join(';')}`;
}

let progressSeq = 0;

async function rawTitan(
  wireUrl: string,
  payloadBase64: string,
  identity: ClientCert | null,
  onProgress?: (bytes: number) => void,
): Promise<RawResponse> {
  if (GeminiSocket) {
    const { host, port } = hostPort(wireUrl);
    const id = onProgress ? `t${++progressSeq}` : null;
    const sub = id ? GeminiSocket.addListener('onProgress', (e) => e.id === id && onProgress!(e.bytes)) : null;
    try {
      return await GeminiSocket.titan({
        host,
        port,
        url: wireUrl,
        payloadBase64,
        timeoutMs: TIMEOUT_MS,
        certPem: identity?.cert ?? null,
        keyPem: identity?.key ?? null,
        progressId: id,
      });
    } finally {
      sub?.remove();
    }
  }
  const { res, text } = await bridgePost('/titan', { url: wireUrl, payloadBase64, ...identity });
  const json = JSON.parse(text);
  if (json?.error) throw new Error(`Dev bridge: ${json.error}`);
  if (!res.ok || typeof json?.header !== 'string') {
    throw new Error(`Unexpected reply from dev bridge (${res.status}). Restart Metro so the bridge reloads.`);
  }
  return json;
}

/**
 * Send a Titan upload. Shares TOFU pins and client certificate scopes with Gemini.
 * Explicit `titan://` redirects are returned so the caller can open the next composer
 * step; relative and `gemini://` redirects are followed as Gemini GET requests.
 */
export async function titanUpload(
  targetUrl: string,
  opts: {
    payloadBase64: string;
    size?: number;
    mime: string;
    token?: string;
    edit?: boolean;
    editValue?: string | null;
    params?: TitanParam[];
  },
  identityFor: (url: string) => Promise<ClientCert | null> = async () => null,
  onProgress?: (bytes: number) => void,
): Promise<GeminiResponse> {
  // Always derive size from the exact bytes sent so header size= never drifts.
  const exactSize = base64ByteLength(opts.payloadBase64);
  if (exactSize > TITAN_MAX_BYTES) throw new Error('File is too large (over 32 MB).');
  const wireUrl = buildTitanUrl(targetUrl, exactSize, opts.mime, opts.token, {
    edit: opts.edit,
    editValue: opts.editValue,
    params: opts.params,
  });
  if (utf8Length(wireUrl) > MAX_URL_BYTES) {
    throw new Error('Request URL is over 1024 bytes. Shorten the token, MIME type or parameters.');
  }
  const { url: cleanUrl } = parseTitanUrl(targetUrl);
  const identity = await identityFor(cleanUrl);
  const flags = [
    opts.edit ? 'edit' : '',
    ...(opts.params ?? []).map((p) => (p.value === null ? p.key : `${p.key}=${p.value}`)),
  ]
    .filter(Boolean)
    .join(';');
  log.info(
    `TITAN ${cleanUrl} (${exactSize} B, ${opts.mime || 'text/gemini'}${flags ? `, ${flags}` : ''})${
      identity ? ' (with identity)' : ''
    }`,
  );
  const { header, body, bodyBase64, certFingerprint, certExpires } = await rawTitan(
    wireUrl,
    opts.payloadBase64,
    identity,
    onProgress,
  );
  if (certFingerprint) {
    const { host, port } = hostPort(cleanUrl);
    await verifyCert(
      port === 1965 ? host : `${host}:${port}`,
      certFingerprint.toUpperCase(),
      certExpires ?? null,
      cleanUrl,
    );
  }
  log.info(`<- ${header}`);
  const m = /^(\d{2})\s?(.*)$/.exec(header);
  if (!m) throw new Error(`Malformed header: ${header}`);
  const status = Number(m[1]);
  const meta = m[2];
  if (status >= 30 && status < 40) {
    const trimmed = meta.trim();
    const isExplicitTitan = /^titan:\/\//i.test(trimmed);
    const next = resolve(trimmed, isExplicitTitan ? cleanUrl : companionGeminiUrl(cleanUrl));
    if (isExplicitTitan) {
      return { url: next, status, meta, body: '', redirects: [cleanUrl] };
    }
    if (!next.startsWith('gemini://')) {
      return { url: next, status, meta, body: '' };
    }
    const followed = await fetchGemini(next, identityFor, onProgress);
    return { ...followed, redirects: [cleanUrl, ...(followed.redirects ?? [])] };
  }
  return { url: cleanUrl, status, meta, body, bodyBase64 };
}
