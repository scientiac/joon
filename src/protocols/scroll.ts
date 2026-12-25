import type { ClientCert, GeminiResponse } from '../gemini';
import { requestUrl } from '../gemini';
import type { Line } from '../gemtext';
import { log } from '../log';
import { verifyCert } from '../tofu';
import { format, parse, resolve } from '../url';
import { decodeBase64, decodeText, encodeBase64, tcpTls } from './wire';

const DEFAULT_PORT = 5699;
const MAX_REDIRECT_HOPS = 1; // Scroll spec: clients MUST NOT follow more than one redirect hop.

const INVISIBLE_HOST_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;
const BCP47_TAG_RE = /^[a-zA-Z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const VIEW_MIME_RE = /^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/;
const VIEW_EXT_RE = /^\.[a-zA-Z0-9_-]+$/;
const VIEW_CUSTOM_RE = /^[a-zA-Z0-9_-]+$/;

export const UDC_CLASSES: Record<number, string> = {
  0: 'General & CS',
  1: 'Philosophy',
  2: 'Religion',
  3: 'Social sciences',
  4: 'General',
  5: 'Science & math',
  6: 'Applied science',
  7: 'Arts & sport',
  8: 'Literature & logs',
  9: 'History & bio',
};

export type ScrollMeta = {
  author?: string;
  published?: string;
  modified?: string;
  udc?: number;
  lang?: string;
  views?: string;
  isAbstract?: boolean;
};

export type ScrollLanguageView = {
  lang: string;
  views: string[];
};

export type ScrollRequestOptions = {
  languages?: string; // comma-separated BCP-47 tags (empty = device locale)
  views?: string[]; // preferred view identifiers
  metadata?: boolean; // request abstract + available LanguageViews (`+` prefix)
};

function hostPort(url: string) {
  const auth = parse(url).authority ?? '';
  const hostport = auth.slice(auth.lastIndexOf('@') + 1);
  const m = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(hostport);
  return { host: (m?.[1] ?? hostport).replace(/^\[|\]$/g, ''), port: m?.[2] ? Number(m[2]) : DEFAULT_PORT };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function isValidBcp47(tag: string): boolean {
  return BCP47_TAG_RE.test(tag.trim());
}

function isValidViewId(view: string): boolean {
  const v = view.trim();
  return VIEW_MIME_RE.test(v) || VIEW_EXT_RE.test(v) || VIEW_CUSTOM_RE.test(v);
}

/** Detect the device's default BCP-47 language list (most preferred first). */
export function defaultScrollLanguages(): string {
  try {
    const raw = Intl.DateTimeFormat().resolvedOptions().locale.replace(/_/g, '-');
    const clean = raw.split(/-(?:u|x)-/i)[0].trim();
    if (isValidBcp47(clean)) {
      const base = clean.split('-')[0];
      return base && base !== clean ? `${clean},${base}` : clean;
    }
  } catch {}
  return 'en';
}

/** Normalize a user-provided comma-separated BCP-47 list (falls back to device locale if empty). */
export function normalizeLanguageList(raw?: string): string[] {
  const source = raw?.trim() || defaultScrollLanguages();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of source.split(/[\s,;]+/)) {
    const tag = part.trim();
    if (!tag || !isValidBcp47(tag)) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out.length ? out : ['en'];
}

function prependUnique(list: string[], first?: string): string[] {
  if (!first) return list;
  const key = first.toLowerCase();
  return [first, ...list.filter((item) => item.toLowerCase() !== key)];
}

/**
 * Strip `;name=value` URI parameters from a Scroll URI and extract the first valid
 * `;lang=` and `;view=` client-side hints. Query and fragment are handled separately.
 */
export function parseScrollUri(rawUrl: string): {
  cleanUrl: string;
  langHint?: string;
  viewHint?: string;
} {
  const p = parse(requestUrl(rawUrl));
  let langHint: string | undefined;
  let viewHint: string | undefined;
  const cleanSegments = p.path.split('/').map((seg) => {
    const semi = seg.indexOf(';');
    if (semi < 0) return seg;
    const base = seg.slice(0, semi);
    const paramStr = seg.slice(semi + 1);
    for (const pair of paramStr.split(';')) {
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim().toLowerCase();
      const val = safeDecode(pair.slice(eq + 1).trim());
      if (name === 'lang' && !langHint && isValidBcp47(val)) langHint = val;
      else if (name === 'view' && !viewHint && isValidViewId(val)) viewHint = val;
    }
    return base;
  });
  return {
    cleanUrl: format({ ...p, path: cleanSegments.join('/'), fragment: null }),
    langHint,
    viewHint,
  };
}

/** Build a spec-compliant Scroll wire request line: `<URI> [+]Langs\tViews\r\n`. */
export function buildScrollRequestLine(
  uri: string,
  languages: string[],
  views: string[] = [],
  metadata = false,
): string {
  const safeUri = uri.replace(/ /g, '%20').replace(/\t/g, '%09');
  const langList = languages.filter(isValidBcp47).join(',');
  const viewList = views.filter(isValidViewId).join(',');
  return `${safeUri} ${metadata ? '+' : ''}${langList}\t${viewList}\r\n`;
}

function readCrlfLine(bytes: Uint8Array, from: number): { line: string; next: number } | null {
  for (let i = from + 1; i < bytes.length; i++) {
    if (bytes[i - 1] === 13 && bytes[i] === 10) {
      return {
        line: new TextDecoder('utf-8').decode(bytes.subarray(from, i - 1)),
        next: i + 1,
      };
    }
  }
  return null;
}

/** Parse a Scroll `LanguageViews` field like `en(.pdf, text/gemini), es(.pdf), de`. */
export function parseLanguageViews(raw?: string): ScrollLanguageView[] {
  const s = raw?.trim() ?? '';
  if (!s) return [];
  const out: ScrollLanguageView[] = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && (s[i] === ' ' || s[i] === '\t' || s[i] === ',')) i++;
    if (i >= s.length) break;
    const tagStart = i;
    while (i < s.length && /[A-Za-z0-9-]/.test(s[i])) i++;
    const lang = s.slice(tagStart, i);
    if (!isValidBcp47(lang)) return [];
    while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++;
    const views: string[] = [];
    if (s[i] === '(') {
      const close = s.indexOf(')', i + 1);
      if (close < 0) return [];
      const inner = s.slice(i + 1, close);
      for (const v of inner.split(',')) {
        const id = v.trim();
        if (!id || !isValidViewId(id)) return [];
        views.push(id);
      }
      i = close + 1;
    }
    out.push({ lang, views });
    while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++;
    if (i < s.length && s[i] !== ',') return [];
    if (s[i] === ',') i++;
  }
  return out;
}

/** True when `line` strictly matches `lang(view...)` syntax (safe on text responses). */
function isLanguageViewsLine(line: string): boolean {
  if (!line.includes('(') || !line.includes(')')) return false;
  return parseLanguageViews(line).length > 0;
}

function isBareLanguageList(line: string): boolean {
  if (!line.trim()) return false;
  return parseLanguageViews(line).length > 0;
}

function startsWithBinaryMagic(bytes: Uint8Array, offset: number): boolean {
  const b = bytes.subarray(offset, offset + 12);
  if (b.length < 4) return false;
  // ZIP / Scrolldoc (PK\x03\x04 or empty archive)
  if (b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07)) return true;
  // PDF (%PDF)
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return true;
  // PNG
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true;
  // JPEG
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
  // GIF
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return true;
  // RIFF (WEBP / WAV)
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return true;
  // OggS / fLaC / ID3
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return true;
  if (b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return true;
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return true;
  // Matroska / WebM
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return true;
  // ISO BMFF (ftyp: MP4/AVIF/M4A)
  if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return true;
  return false;
}

function shortDate(raw?: string): string {
  const s = raw?.trim() ?? '';
  if (!s) return '';
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ]|$)/.exec(s);
  return iso ? iso[1] : s;
}

function shortViewLabel(view: string): string {
  const v = view.trim().toLowerCase();
  if (v === 'text/gemini' || v === '.gmi' || v === '.gemini') return 'gemtext';
  if (v === 'text/markdown' || v === 'text/x-markdown' || v === '.md') return 'md';
  if (v === 'text/plain' || v === '.txt') return 'txt';
  if (v === 'text/scrollmenu' || v === '.scrollmenu' || v === '.scrollmap') return 'menu';
  if (v === 'application/scrolldoc+zip' || v === 'application/zip+scrolldoc' || v === '.scrolldoc') return 'scrolldoc';
  if (v === 'application/pdf' || v === '.pdf') return 'pdf';
  if (v.startsWith('.')) return v.slice(1);
  if (v.includes('/')) return v.split('/')[1].replace(/\+.*$/, '');
  return view;
}

/** Concise display summary for parsed `LanguageViews`, e.g. `en · es` or `scrolldoc, md`. */
function summarizeLanguageViews(raw?: string): string | null {
  const entries = parseLanguageViews(raw);
  if (!entries.length) return null;
  const parts: string[] = [];
  const totalViews = entries.reduce((sum, e) => sum + e.views.length, 0);
  if (entries.length > 1) {
    parts.push(entries.map((e) => e.lang).join(', '));
  }
  const primaryViews = entries[0].views;
  if (primaryViews.length > 1 || (entries.length === 1 && totalViews === 1 && !/scrollmenu|gemini/.test(primaryViews[0]))) {
    const unique = Array.from(new Set(primaryViews.map(shortViewLabel)));
    if (unique.length) parts.push(unique.join(', '));
  }
  return parts.length ? parts.join(' · ') : null;
}

/** One quiet metadata line for Scroll success headers, or null when nothing is set. */
export function formatScrollMeta(meta?: ScrollMeta): string | null {
  if (!meta) return null;
  const parts: string[] = [];
  if (meta.isAbstract) parts.push('Abstract');
  const author = meta.author?.trim();
  const published = shortDate(meta.published);
  const modified = shortDate(meta.modified);
  if (author) parts.push(author);
  if (published) parts.push(published);
  if (modified && modified !== published) parts.push(published ? `Updated ${modified}` : modified);
  if (meta.lang) parts.push(meta.lang);
  const viewsSummary = summarizeLanguageViews(meta.views);
  if (viewsSummary && viewsSummary !== meta.lang) parts.push(viewsSummary);
  return parts.length ? parts.join(' · ') : null;
}

function isTextualMime(mime: string): boolean {
  return mime.startsWith('text/') || mime === 'application/json' || mime.endsWith('+json');
}

/**
 * Scroll (`scroll://`, port 5699): TLS + TOFU + optional client certs, BCP-47 language
 * and view negotiation (`<URI> <LanguageList>\t<ViewList>\r\n`), URI `;lang=` / `;view=`
 * hints, strict single-hop same-host redirects, 4/5-line response headers (with
 * `LanguageViews`), and optional `+` metadata/abstract requests.
 */
export async function fetchScroll(
  url: string,
  identityFor: (url: string) => Promise<ClientCert | null> = async () => null,
  options: ScrollRequestOptions = {},
): Promise<GeminiResponse> {
  const initial = parseScrollUri(url);
  let current = initial.cleanUrl;
  let langs = prependUnique(normalizeLanguageList(options.languages), initial.langHint);
  let views = prependUnique(options.views ?? [], initial.viewHint);
  const isMetadata = !!options.metadata;
  const redirects: string[] = [];

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    if (!current.startsWith('scroll://')) throw new Error(`Unsupported scheme: ${current}`);
    const { host, port } = hostPort(current);
    if (!host) throw new Error(`Malformed Scroll URL: ${current}`);
    if (INVISIBLE_HOST_RE.test(host)) throw new Error('Domain name contains invisible characters.');

    const identity = await identityFor(current);
    const reqLine = buildScrollRequestLine(current, langs, views, isMetadata);
    log.info(`SCROLL ${reqLine.trim()}${identity ? ' (with identity)' : ''}`);
    const reply = await tcpTls(host, port, reqLine, identity);

    // Include port (even 5699) so a scroll:// host never collides with gemini:// on 1965.
    if (reply.certFingerprint) {
      await verifyCert(`${host}:${port}`, reply.certFingerprint.toUpperCase(), reply.certExpires ?? null, current);
    }

    const bytes = decodeBase64(reply.base64);
    const first = readCrlfLine(bytes, 0);
    if (!first) throw new Error('Malformed Scroll response.');
    const m = /^(\d{2})(?:\s(.*))?$/.exec(first.line);
    if (!m) throw new Error(`Malformed header: ${first.line}`);
    const status = Number(m[1]);
    const headerMeta = m[2] ?? '';
    log.info(`<- ${first.line}`);

    if (status >= 30 && status < 40) {
      if (hop >= MAX_REDIRECT_HOPS) {
        throw new Error('Too many redirects (Scroll allows at most one redirect hop).');
      }
      const resolvedRaw = resolve(headerMeta.trim(), current);
      const nextParsed = parseScrollUri(resolvedRaw);
      const nextParts = parse(nextParsed.cleanUrl);
      const curParts = parse(current);
      // Scroll spec: discard any query component in the redirect URI.
      const nextUrl = format({ ...nextParts, query: null, fragment: null });
      if (nextUrl === current) {
        throw new Error('Redirect loop detected.');
      }
      if (nextParts.scheme !== curParts.scheme) {
        throw new Error(`Redirect to another scheme refused: ${nextUrl}`);
      }
      const nextHost = hostPort(nextUrl).host.toLowerCase();
      if (nextHost !== host.toLowerCase()) {
        throw new Error(`Redirect to another host refused: ${nextUrl}`);
      }
      langs = prependUnique(langs, nextParsed.langHint);
      views = prependUnique(views, nextParsed.viewHint);
      redirects.push(current);
      current = nextUrl;
      continue;
    }

    if (status >= 20 && status < 30) {
      const authorLine = readCrlfLine(bytes, first.next);
      const publishedLine = authorLine ? readCrlfLine(bytes, authorLine.next) : null;
      const modifiedLine = publishedLine ? readCrlfLine(bytes, publishedLine.next) : null;
      if (!authorLine || !publishedLine || !modifiedLine) {
        throw new Error('Malformed Scroll response header.');
      }

      const mime = headerMeta.split(';')[0].trim().toLowerCase() || (isMetadata ? 'text/plain' : 'text/scrollmenu');
      const charset = /charset=([^;\s]+)/i.exec(headerMeta)?.[1]?.replace(/["']/g, '') ?? 'utf-8';
      const langParam = /lang=([^;\s]+)/i.exec(headerMeta)?.[1]?.replace(/["']/g, '') || undefined;
      const textual = isMetadata || isTextualMime(mime);

      let bodyStart = modifiedLine.next;
      let viewsRaw: string | undefined;

      // Scroll v2 responses include a 5th LanguageViews header line (always on metadata
      // requests; on normal responses detect it safely so 4-line servers keep their first line).
      const fifthLine = readCrlfLine(bytes, modifiedLine.next);
      if (isMetadata) {
        if (fifthLine) {
          viewsRaw = fifthLine.line.trim() || undefined;
          bodyStart = fifthLine.next;
        }
      } else if (fifthLine) {
        const l5 = fifthLine.line.trim();
        if (isLanguageViewsLine(l5)) {
          viewsRaw = l5;
          bodyStart = fifthLine.next;
        } else if (!textual && l5 && isBareLanguageList(l5)) {
          viewsRaw = l5;
          bodyStart = fifthLine.next;
        } else if (l5 === '') {
          if (textual || startsWithBinaryMagic(bytes, fifthLine.next)) {
            bodyStart = fifthLine.next;
          }
        }
      }

      const author = authorLine.line.trim() || undefined;
      const published = publishedLine.line.trim() || undefined;
      const modified = modifiedLine.line.trim() || undefined;
      const udc = status - 20;
      const scrollMeta: ScrollMeta = {
        ...(author ? { author } : {}),
        ...(published ? { published } : {}),
        ...(modified ? { modified } : {}),
        udc,
        ...(langParam ? { lang: langParam } : {}),
        ...(viewsRaw ? { views: viewsRaw } : {}),
        ...(isMetadata ? { isAbstract: true } : {}),
      };

      const bodyBase64 = encodeBase64(bytes.subarray(bodyStart));
      return {
        url: current,
        status,
        meta: isMetadata ? 'text/plain' : mime,
        body: textual ? decodeText(bodyBase64, isMetadata ? 'utf-8' : charset) : '',
        bodyBase64: textual ? null : bodyBase64,
        scrollMeta,
        redirects: redirects.length ? redirects : undefined,
      };
    }

    return {
      url: current,
      status,
      meta: headerMeta,
      body: '',
      redirects: redirects.length ? redirects : undefined,
    };
  }
  throw new Error('Too many redirects');
}

/** Fetch a Scroll resource's metadata and plain-text abstract (`+` request). */
export function fetchScrollMetadata(
  url: string,
  identityFor: (url: string) => Promise<ClientCert | null> = async () => null,
  options: Omit<ScrollRequestOptions, 'metadata'> = {},
): Promise<GeminiResponse> {
  return fetchScroll(url, identityFor, { ...options, metadata: true });
}

// ---------- Scrolltext parser (used inside Scrolldocs and for text/scroll)

function isEscapableScrollLine(rest: string): boolean {
  const stars = /^\*+/.exec(rest)?.[0].length ?? 0;
  if (stars >= 1 && stars <= 4) return true;
  const hashes = /^#+/.exec(rest)?.[0].length ?? 0;
  if (hashes >= 1 && hashes <= 5) return true;
  return (
    rest.startsWith('#:') ||
    rest.startsWith('>') ||
    rest.startsWith('=>') ||
    rest.startsWith('=:') ||
    rest.startsWith('```') ||
    rest === '---'
  );
}

/** Extract trailing `[relation]` tag from a Scrolltext link label. Rejects empty `[]`. */
export function splitLinkRelation(label: string): { label: string; relation?: string } {
  const trimmed = label.trimEnd();
  const open = trimmed.lastIndexOf('[');
  if (open < 0 || !trimmed.endsWith(']')) return { label };
  const inner = trimmed.slice(open + 1, -1).trim();
  if (!inner) return { label };
  const cleanLabel = trimmed.slice(0, open).trimEnd();
  if (!cleanLabel) return { label };
  return { label: cleanLabel, relation: `[${inner}]` };
}

function splitTargetAndLabel(rest: string): { url: string; label: string } {
  const trimmed = rest.trimStart();
  const match = /^(\S+)(?:[ \t]+(.*))?$/.exec(trimmed);
  if (!match) return { url: '', label: '' };
  return { url: match[1], label: (match[2] ?? '').trim() };
}

/** Parse Scrolltext (`text/scroll`) into typed lines. */
export function parseScrolltext(src: string): Line[] {
  const out: Line[] = [];
  let pre: string[] | null = null;
  let alt = '';
  let h2 = 0;
  let h3 = 0;
  let h4 = 0;
  let inH5 = false;
  let sawH1 = false;
  let prevWasH1 = false;
  let prevWasQuote = false;

  for (const line of src.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('```')) {
      if (pre) {
        out.push({ kind: 'pre', text: pre.join('\n'), alt });
        pre = null;
      } else {
        pre = [];
        alt = line.slice(3).trim();
      }
      prevWasH1 = false;
      prevWasQuote = false;
      continue;
    }
    if (pre) {
      pre.push(line);
      continue;
    }

    if (line.startsWith('\\') && isEscapableScrollLine(line.slice(1))) {
      out.push({ kind: 'text', text: line.slice(1), fmt: 'scroll' });
      prevWasH1 = false;
      prevWasQuote = false;
      continue;
    }

    // Subtitle immediately following document title (`#: Subtitle`).
    if (line.startsWith('#: ') || line === '#:') {
      const sub = line.slice(2).trim();
      if (prevWasH1 || sawH1) {
        out.push({ kind: 'text', text: sub, fmt: 'scroll', subtitle: true });
      } else {
        out.push({ kind: 'text', text: sub, fmt: 'scroll' });
      }
      prevWasH1 = false;
      prevWasQuote = false;
      continue;
    }

    // Thematic break (never directly under a level-5 heading per spec).
    if (line === '---') {
      if (!inH5) out.push({ kind: 'hr' });
      prevWasH1 = false;
      prevWasQuote = false;
      continue;
    }

    // Scrolldoc inline images: `=>< Filename Alt` (left) and `=>> Filename Alt` (right).
    if (line.startsWith('=><') || line.startsWith('=>>')) {
      const float: 'left' | 'right' = line[2] === '<' ? 'left' : 'right';
      const { url, label } = splitTargetAndLabel(line.slice(3));
      if (url) {
        out.push({ kind: 'image', uri: url, alt: label || url, float });
      } else {
        out.push({ kind: 'text', text: line, fmt: 'scroll' });
      }
      prevWasH1 = false;
      prevWasQuote = false;
      continue;
    }

    // Input links: `=: URL Prompt`.
    if (line.startsWith('=:')) {
      const { url, label } = splitTargetAndLabel(line.slice(2));
      if (url) out.push({ kind: 'link', url, label: label || 'Enter a response', input: true });
      else out.push({ kind: 'text', text: line, fmt: 'scroll' });
      prevWasH1 = false;
      prevWasQuote = false;
      continue;
    }

    // Links: `=> URL Label [Relation]`. Directly under a quote counts as citation.
    if (line.startsWith('=>')) {
      const { url, label: rawLabel } = splitTargetAndLabel(line.slice(2));
      if (url) {
        const { label, relation } = splitLinkRelation(rawLabel || url);
        const meta = relation ?? (prevWasQuote ? 'Citation' : undefined);
        out.push({ kind: 'link', url, label: label || url, ...(meta ? { meta } : {}) });
      } else {
        out.push({ kind: 'text', text: line, fmt: 'scroll' });
      }
      prevWasH1 = false;
      prevWasQuote = false;
      continue;
    }

    const heading = /^(#{1,5})(?:[ \t]+(.*)|)$/.exec(line);
    if (heading) {
      const level = heading[1].length as 1 | 2 | 3 | 4 | 5;
      const text = (heading[2] ?? '').trim();
      let anchor: string | undefined;
      if (level === 1) {
        sawH1 = true;
        inH5 = false;
      } else if (level === 2) {
        h2++;
        h3 = 0;
        h4 = 0;
        inH5 = false;
        anchor = `${h2}`;
      } else if (level === 3) {
        if (h2 === 0) h2 = 1;
        h3++;
        h4 = 0;
        inH5 = false;
        anchor = `${h2}.${h3}`;
      } else if (level === 4) {
        if (h2 === 0) h2 = 1;
        if (h3 === 0) h3 = 1;
        h4++;
        inH5 = false;
        anchor = `${h2}.${h3}.${h4}`;
      } else {
        inH5 = true;
      }
      out.push({ kind: 'heading', level, text, fmt: 'scroll', ...(anchor ? { anchor } : {}) });
      prevWasH1 = level === 1;
      prevWasQuote = false;
      continue;
    }

    // Lists: 1 to 4 asterisks followed by required space/tab.
    const list = /^(\*{1,4})[ \t]+(.*)$/.exec(line);
    if (list) {
      const depth = list[1].length - 1;
      const ordered = /^(\d+\.|[A-Za-z]\.)[ \t]+(.*)$/.exec(list[2]);
      if (ordered) {
        out.push({ kind: 'list', text: ordered[2], depth, marker: ordered[1], fmt: 'scroll' });
      } else {
        out.push({ kind: 'list', text: list[2], depth, fmt: 'scroll' });
      }
      prevWasH1 = false;
      prevWasQuote = false;
      continue;
    }

    const quote = /^(>+)[ \t]?(.*)$/.exec(line);
    if (quote) {
      out.push({ kind: 'quote', text: quote[2].trim(), depth: quote[1].length, fmt: 'scroll' });
      prevWasH1 = false;
      prevWasQuote = true;
      continue;
    }

    out.push({ kind: 'text', text: line, fmt: 'scroll' });
    prevWasH1 = false;
    if (line.trim() !== '') prevWasQuote = false;
  }

  if (pre) out.push({ kind: 'pre', text: pre.join('\n'), alt });
  return out;
}

// ---------- Scrollmenu / Scrollmap parser (`text/scrollmenu`, `.scrollmap`)

/** Split a Scrollmenu row on unescaped `|`, converting `\|` to literal `|`. */
function splitPipes(src: string): string[] {
  const fields: string[] = [];
  let cur = '';
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '\\' && src[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (src[i] === '|') {
      fields.push(cur.trim());
      cur = '';
      continue;
    }
    cur += src[i];
  }
  fields.push(cur.trim());
  return fields;
}

function isIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(s);
}

function parseMenuLinkMeta(extraFields: string[]): string | undefined {
  const fields = [...extraFields];
  while (fields.length && !fields[fields.length - 1]) fields.pop();
  if (!fields.length) return undefined;

  let viewsSummary: string | null = null;
  const last = fields[fields.length - 1];
  if (last && parseLanguageViews(last).length > 0) {
    viewsSummary = summarizeLanguageViews(last);
    fields.pop();
  }

  let modified = '';
  let created = '';
  while (fields.length && !fields[fields.length - 1]) fields.pop();
  if (fields.length && isIsoDate(fields[fields.length - 1])) {
    modified = shortDate(fields.pop()!);
  }
  while (fields.length && !fields[fields.length - 1]) fields.pop();
  if (fields.length && isIsoDate(fields[fields.length - 1])) {
    created = shortDate(fields.pop()!);
  }

  const parts: string[] = [];
  for (const f of fields) {
    if (f) parts.push(f);
  }
  const date = modified || created;
  if (date) parts.push(date);
  if (viewsSummary) parts.push(viewsSummary);

  return parts.length ? parts.join(' · ') : undefined;
}

/**
 * Parse a Scrollmenu (`text/scrollmenu`) or Scrollmap (`.scrollmap`) document into
 * typed lines with group headings, concise link metadata, and inline link descriptions.
 */
export function parseScrollmenu(src: string): Line[] {
  const out: Line[] = [];
  let lastLink: Extract<Line, { kind: 'link' }> | null = null;
  let lastTextTarget: 'menu' | 'group' | 'link' | null = null;

  for (const raw of src.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue; // blank lines are ignored and do not end descriptions

    if (raw.startsWith('# ') || raw === '#') {
      out.push({ kind: 'heading', level: 1, text: raw.slice(1).trim() });
      lastLink = null;
      lastTextTarget = 'menu';
      continue;
    }

    if (raw.startsWith('## ') || raw === '##') {
      out.push({ kind: 'heading', level: 2, text: raw.slice(2).trim() });
      lastLink = null;
      lastTextTarget = 'group';
      continue;
    }

    // Group column schema declaration (`:: "Field" type | ...`).
    if (raw.startsWith('::')) {
      lastLink = null;
      lastTextTarget = null;
      continue;
    }

    if (raw.startsWith('=>') || raw.startsWith('=:')) {
      const input = raw.startsWith('=:');
      const fields = splitPipes(raw.slice(2));
      const { url, label } = splitTargetAndLabel(fields[0] ?? '');
      if (url) {
        const meta = parseMenuLinkMeta(fields.slice(1));
        const link: Extract<Line, { kind: 'link' }> = {
          kind: 'link',
          url,
          label: label || (input ? 'Enter a response' : url),
          ...(input ? { input: true } : {}),
          ...(meta ? { meta } : {}),
        };
        out.push(link);
        lastLink = link;
        lastTextTarget = 'link';
      }
      continue;
    }

    if (lastTextTarget === 'link' && lastLink) {
      lastLink.desc = lastLink.desc ? `${lastLink.desc} ${trimmed}` : trimmed;
    } else if (lastTextTarget === 'menu' || lastTextTarget === 'group') {
      out.push({ kind: 'text', text: trimmed });
    }
  }

  return out;
}
