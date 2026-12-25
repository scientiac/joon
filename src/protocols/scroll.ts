import type { ClientCert, GeminiResponse } from '../gemini';
import { requestUrl } from '../gemini';
import type { Line } from '../gemtext';
import { log } from '../log';
import { verifyCert } from '../tofu';
import { parse, resolve } from '../url';
import { decodeBase64, decodeText, encodeBase64, tcpTls } from './wire';

const MAX_REDIRECTS = 5;
const DEFAULT_PORT = 5699;

export type ScrollMeta = {
  author?: string;
  published?: string;
  modified?: string;
  udc?: number;
};

function hostPort(url: string) {
  const auth = parse(url).authority ?? '';
  const hostport = auth.slice(auth.lastIndexOf('@') + 1);
  const m = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(hostport);
  return { host: (m?.[1] ?? hostport).replace(/^\[|\]$/g, ''), port: m?.[2] ? Number(m[2]) : DEFAULT_PORT };
}

/** BCP-47 language list for Scroll's request line (most preferred first). */
function preferredLanguages(): string {
  try {
    const raw = Intl.DateTimeFormat().resolvedOptions().locale.replace(/_/g, '-');
    const clean = raw.split(/-(?:u|x)-/i)[0].trim();
    if (/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(clean)) {
      const base = clean.split('-')[0];
      return base && base !== clean ? `${clean},${base}` : clean;
    }
  } catch {}
  return 'en';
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

function shortDate(raw?: string): string {
  const s = raw?.trim() ?? '';
  if (!s) return '';
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ]|$)/.exec(s);
  return iso ? iso[1] : s;
}

/** One quiet metadata line for Scroll success headers, or null when nothing is set. */
export function formatScrollMeta(meta?: ScrollMeta): string | null {
  if (!meta) return null;
  const parts: string[] = [];
  const author = meta.author?.trim();
  const published = shortDate(meta.published);
  const modified = shortDate(meta.modified);
  if (author) parts.push(author);
  if (published) parts.push(published);
  if (modified && modified !== published) parts.push(published ? `Updated ${modified}` : modified);
  return parts.length ? parts.join(' · ') : null;
}

/**
 * Scroll (`scroll://`, port 5699): TLS + TOFU + optional client certs, BCP-47 language
 * negotiation on the request line, and author/publish/modification metadata headers on 2x
 * success responses (second digit carries the UDC subject class).
 */
export async function fetchScroll(
  url: string,
  identityFor: (url: string) => Promise<ClientCert | null> = async () => null,
): Promise<GeminiResponse> {
  let current = requestUrl(url);
  const langs = preferredLanguages();
  const redirects: string[] = [];
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!current.startsWith('scroll://')) throw new Error(`Unsupported scheme: ${current}`);
    const { host, port } = hostPort(current);
    const identity = await identityFor(current);
    log.info(`SCROLL ${current}${identity ? ' (with identity)' : ''} [${langs}]`);
    const reply = await tcpTls(host, port, `${current} ${langs}\t\r\n`, identity);
    // Include port (even 5699) so a scroll:// host never collides with gemini:// on 1965.
    if (reply.certFingerprint) {
      await verifyCert(`${host}:${port}`, reply.certFingerprint.toUpperCase(), reply.certExpires ?? null, current);
    }
    const bytes = decodeBase64(reply.base64);
    const first = readCrlfLine(bytes, 0);
    if (!first) throw new Error('Malformed Scroll response.');
    const m = /^(\d{2})(?:\s?(.*))?$/.exec(first.line);
    if (!m) throw new Error(`Malformed header: ${first.line}`);
    const status = Number(m[1]);
    const meta = m[2] ?? '';
    log.info(`<- ${first.line}`);
    if (status >= 30 && status < 40) {
      if (i === MAX_REDIRECTS) throw new Error('Too many redirects');
      redirects.push(current);
      current = requestUrl(resolve(meta, current));
      continue;
    }
    if (status >= 20 && status < 30) {
      const authorLine = readCrlfLine(bytes, first.next);
      const publishedLine = authorLine ? readCrlfLine(bytes, authorLine.next) : null;
      const modifiedLine = publishedLine ? readCrlfLine(bytes, publishedLine.next) : null;
      if (!authorLine || !publishedLine || !modifiedLine) {
        throw new Error('Malformed Scroll response header.');
      }
      const author = authorLine.line.trim() || undefined;
      const published = publishedLine.line.trim() || undefined;
      const modified = modifiedLine.line.trim() || undefined;
      const udc = status - 20;
      const scrollMeta: ScrollMeta | undefined =
        author || published || modified ? { author, published, modified, udc } : undefined;
      const mime = meta.split(';')[0].trim().toLowerCase() || 'text/scroll';
      const charset = /charset=([^;\s]+)/i.exec(meta)?.[1]?.replace(/["']/g, '') ?? 'utf-8';
      const textual = mime.startsWith('text/') || mime === 'application/json' || mime.endsWith('+json');
      const bodyBase64 = encodeBase64(bytes.subarray(modifiedLine.next));
      return {
        url: current,
        status,
        meta: mime,
        body: textual ? decodeText(bodyBase64, charset) : '',
        bodyBase64: textual ? null : bodyBase64,
        scrollMeta,
        redirects: redirects.length ? redirects : undefined,
      };
    }
    return {
      url: current,
      status,
      meta,
      body: '',
      redirects: redirects.length ? redirects : undefined,
    };
  }
  throw new Error('Too many redirects');
}

/** Parse text/scroll into typed lines with full Scrolltext headings, nesting, relations and inline syntax. */
export function parseScrolltext(src: string): Line[] {
  const out: Line[] = [];
  let pre: string[] | null = null;
  let alt = '';
  for (const line of src.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('```')) {
      if (pre) {
        out.push({ kind: 'pre', text: pre.join('\n'), alt });
        pre = null;
      } else {
        pre = [];
        alt = line.slice(3).trim();
      }
      continue;
    }
    if (pre) {
      pre.push(line);
      continue;
    }
    if (line.startsWith('\\')) {
      out.push({ kind: 'text', text: line.slice(1) });
      continue;
    }
    if (line.startsWith('=:')) {
      const [url, ...rest] = line.slice(2).trim().split(/\s+/);
      if (url) out.push({ kind: 'link', url, label: rest.join(' ') || 'Enter a response', input: true });
      else out.push({ kind: 'text', text: line, fmt: 'scroll' });
      continue;
    }
    if (line.startsWith('=>')) {
      const [url, ...rest] = line.slice(2).trim().split(/\s+/);
      if (url) {
        const joined = rest.join(' ');
        // Optional trailing link relation marker, e.g. "[Citation]" or "[+]".
        const rel = /^(.*?)\s+(\[(?:Citation|\+|[^\]]{1,24})\])$/.exec(joined);
        if (rel && rel[1]) out.push({ kind: 'link', url, label: rel[1], meta: rel[2] });
        else out.push({ kind: 'link', url, label: joined || url });
      } else {
        out.push({ kind: 'text', text: line, fmt: 'scroll' });
      }
      continue;
    }
    const heading = /^(#{1,5})(?:[ \t]+(.*)|)$/.exec(line);
    if (heading) {
      const level = heading[1].length as 1 | 2 | 3 | 4 | 5;
      out.push({ kind: 'heading', level, text: (heading[2] ?? '').trim(), fmt: 'scroll' });
      continue;
    }
    const list = /^(\*{1,5})[ \t]+(.*)$/.exec(line);
    if (list) {
      const depth = list[1].length - 1;
      // Preserve verbatim ordered markers like `* 1. Item` or `* a) Item`.
      const ordered = /^(\d+[.)]|[a-zA-Z][.)])[ \t]+(.*)$/.exec(list[2]);
      if (ordered) {
        out.push({ kind: 'list', text: ordered[2], depth, marker: ordered[1], fmt: 'scroll' });
      } else {
        out.push({ kind: 'list', text: list[2], depth, fmt: 'scroll' });
      }
      continue;
    }
    const quote = /^(>{1,5})[ \t]?(.*)$/.exec(line);
    if (quote) {
      out.push({ kind: 'quote', text: quote[2].trim(), depth: quote[1].length, fmt: 'scroll' });
      continue;
    }
    out.push({ kind: 'text', text: line, fmt: 'scroll' });
  }
  if (pre) out.push({ kind: 'pre', text: pre.join('\n'), alt });
  return out;
}
