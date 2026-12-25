import { displayUrl, parse, resolve } from '../url';
import type { FeedEntry, FeedFormat } from './types';

export type ParsedFeed = {
  title: string;
  entries: FeedEntry[];
};

const FEED_MIME_RE = /^application\/(atom\+xml|rss\+xml|feed\+json|rdf\+xml)$/i;
const POSSIBLE_FEED_MIME_RE = /^(application\/(xml|json|octet-stream)|text\/(xml|plain|gemini))$/i;

export function isFeedMime(mime: string): boolean {
  const clean = mime.split(';')[0].trim().toLowerCase();
  return FEED_MIME_RE.test(clean);
}

const FEED_EXT_RE = /\.(atom|rss|xml|rdf|feed)$/i;
const JSON_EXT_RE = /\.json$/i;

/**
 * True when a loaded page should show the top "Add to feed" chip: Atom/RSS/RDF/XML
 * or JSON Feed by MIME, body sniff, or feed extension. Regular `.gmi`/`.gemini`
 * pages are excluded so gemfeeds are added manually.
 */
export function isFeedPage(url: string, mime: string, body?: string, bodyBase64?: string): boolean {
  const path = parse(url).path;
  if (/\.(gmi|gemini)$/i.test(path)) return false;
  if (isFeedPayload(mime, body, bodyBase64)) return true;
  if (FEED_EXT_RE.test(path)) return true;
  if (JSON_EXT_RE.test(path)) {
    const text = body || (bodyBase64 ? decodeBase64Prefix(bodyBase64, 4096) : '');
    return detectFeedFormat(mime, text) === 'json';
  }
  return false;
}

/** True when a MIME type or file payload looks like an RSS, Atom, or JSON Feed. */
export function isFeedPayload(mime: string, body?: string, bodyBase64?: string): boolean {
  const clean = mime.split(';')[0].trim().toLowerCase();
  if (FEED_MIME_RE.test(clean)) return true;
  if (!POSSIBLE_FEED_MIME_RE.test(clean) && clean !== '') return false;
  const text = body || (bodyBase64 ? decodeBase64Prefix(bodyBase64, 4096) : '');
  const fmt = detectFeedFormat(clean, text);
  return fmt === 'atom' || fmt === 'rss' || fmt === 'json';
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_MAP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_CHARS.length; i++) B64_MAP[B64_CHARS.charCodeAt(i)] = i;

/** Decode just enough of a base64 response to sniff XML/JSON feed headers without allocating huge strings. */
export function decodeBase64Utf8(base64: string, maxChars?: number): string {
  return decodeBase64Prefix(base64, maxChars);
}

function decodeBase64Prefix(base64: string, maxChars?: number): string {
  const input = (maxChars ? base64.slice(0, maxChars) : base64).replace(/\s+/g, '');
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    if (ch === 61) break; // '='
    const val = ch < 128 ? B64_MAP[ch] : -1;
    if (val < 0) continue;
    acc = (acc << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  // Best-effort UTF-8 decode so parsers stay pure JS with no platform TextDecoder dependency.
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const cp =
        ((b0 & 0x07) << 18) |
        ((bytes[i++] & 0x3f) << 12) |
        ((bytes[i++] & 0x3f) << 6) |
        (bytes[i++] & 0x3f);
      const offset = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
    } else {
      out += '?';
    }
  }
  return out;
}

const GEMFEED_LINE_RE = /^=>\s+(\S+)\s+(\d{4}-\d{2}-\d{2})(?:\s+[-–—:]\s+|\s+)(.+)$/;

/** Detect feed format from MIME type and content sniffing for misconfigured servers. */
export function detectFeedFormat(mime: string, body: string): FeedFormat | null {
  const clean = mime.split(';')[0].trim().toLowerCase();
  const sample = body.trimStart().slice(0, 4096);
  if (clean === 'application/atom+xml') return 'atom';
  if (clean === 'application/rss+xml' || clean === 'application/rdf+xml') return 'rss';
  if (clean === 'application/feed+json') return 'json';

  if (sample.startsWith('{')) {
    if (/["']version["']\s*:\s*["']https?:\/\/jsonfeed\.org\//i.test(sample)) return 'json';
    try {
      const parsed = JSON.parse(body);
      if (typeof parsed?.version === 'string' && parsed.version.toLowerCase().includes('jsonfeed.org')) return 'json';
    } catch {}
  }

  if (/<feed[\s>]/i.test(sample) && (/w3\.org\/2005\/Atom/i.test(sample) || /<entry[\s>]/i.test(body))) return 'atom';
  if (/<rss[\s>]/i.test(sample) || /<rdf:RDF[\s>]/i.test(sample) || (/<channel[\s>]/i.test(sample) && /<item[\s>]/i.test(body))) {
    return 'rss';
  }

  if (clean === '' || clean === 'text/gemini' || clean === 'text/plain') {
    for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
      if (GEMFEED_LINE_RE.test(line.trim())) return 'gemini';
    }
  }
  return null;
}

/** Parse any supported feed format into a normalized title and list of entries. */
export function parseFeed(format: FeedFormat, body: string, sourceUrl: string): ParsedFeed {
  if (format === 'gemini') return parseGemfeed(body, sourceUrl);
  if (format === 'atom') return parseAtom(body, sourceUrl);
  if (format === 'rss') return parseRss(body, sourceUrl);
  return parseJsonFeed(body, sourceUrl);
}

/** Convert ISO 8601, RFC 2822, or YYYY-MM-DD strings into a calendar date and sortable epoch timestamp. */
export function normalizeFeedDate(raw?: string): { date: string; timestamp: number } | null {
  if (!raw) return null;
  const s = raw.trim();
  const isoDay = /^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/.exec(s);
  if (isoDay) {
    const parsed = Date.parse(s);
    if (Number.isFinite(parsed)) return { date: isoDay[1], timestamp: parsed };
    const midnight = Date.parse(`${isoDay[1]}T00:00:00Z`);
    if (Number.isFinite(midnight)) return { date: isoDay[1], timestamp: midnight };
  }
  const ts = Date.parse(s);
  if (!Number.isFinite(ts)) return null;
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return { date: `${y}-${m}-${day}`, timestamp: ts };
}

function fallbackTitle(url: string): string {
  return displayUrl(url).host || url;
}

function collapseSpace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, num) => {
      const cp = parseInt(num, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function stripTags(s: string): string {
  return collapseSpace(decodeXmlEntities(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')));
}

function xmlTagText(block: string, names: string[]): string | undefined {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const m = re.exec(block);
    if (m) {
      const text = stripTags(m[1]);
      if (text) return text;
    }
  }
  return undefined;
}

function xmlBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out.push(m[1]);
  return out;
}

function xmlAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(attrs);
  return m ? decodeXmlEntities(m[1] ?? m[2] ?? '') : undefined;
}

function atomLink(block: string): string | undefined {
  const re = /<link\b([^>]*)\/?>/gi;
  let fallback: string | undefined;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    const attrs = m[1];
    const href = xmlAttr(attrs, 'href');
    if (!href) continue;
    const rel = xmlAttr(attrs, 'rel')?.toLowerCase();
    if (!rel || rel === 'alternate') return href.trim();
    if (!fallback) fallback = href.trim();
  }
  return fallback;
}

/** Gemfeed parser: matches `=> <url> YYYY-MM-DD <title>` lines in text/gemini. */
export function parseGemfeed(body: string, sourceUrl: string): ParsedFeed {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let title = '';
  let inPre = false;
  const entries: FeedEntry[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('```')) {
      inPre = !inPre;
      continue;
    }
    if (inPre) continue;
    if (!title && line.startsWith('#') && !line.startsWith('##')) {
      title = collapseSpace(line.slice(1));
      continue;
    }
    const m = GEMFEED_LINE_RE.exec(line);
    if (!m) continue;
    const url = resolve(m[1], sourceUrl);
    const parsedDate = normalizeFeedDate(m[2]);
    const entryTitle = collapseSpace(m[3]);
    if (!parsedDate || !entryTitle) continue;
    entries.push({
      sourceUrl,
      sourceTitle: title,
      url,
      title: entryTitle,
      date: parsedDate.date,
      timestamp: parsedDate.timestamp,
    });
  }

  const resolvedTitle = title || fallbackTitle(sourceUrl);
  for (const e of entries) e.sourceTitle = resolvedTitle;
  return { title: resolvedTitle, entries };
}

/** Atom 1.0 XML parser (pure JS, no native XML library). */
export function parseAtom(xml: string, sourceUrl: string): ParsedFeed {
  const firstEntry = xml.search(/<entry[\s>]/i);
  const head = firstEntry >= 0 ? xml.slice(0, firstEntry) : xml;
  const title = xmlTagText(head, ['title']) || fallbackTitle(sourceUrl);
  const entries: FeedEntry[] = [];

  for (const block of xmlBlocks(xml, 'entry')) {
    const rawHref = atomLink(block);
    if (!rawHref) continue;
    const url = resolve(rawHref, sourceUrl);
    const entryTitle = xmlTagText(block, ['title']) || url;
    const parsedDate = normalizeFeedDate(xmlTagText(block, ['published', 'updated']));
    entries.push({
      sourceUrl,
      sourceTitle: title,
      url,
      title: entryTitle,
      date: parsedDate?.date ?? '',
      timestamp: parsedDate?.timestamp ?? 0,
    });
  }
  return { title, entries };
}

/** RSS 2.0 and RDF/RSS 1.0 XML parser (pure JS, no native XML library). */
export function parseRss(xml: string, sourceUrl: string): ParsedFeed {
  const firstItem = xml.search(/<item[\s>]/i);
  const head = firstItem >= 0 ? xml.slice(0, firstItem) : xml;
  const title = xmlTagText(head, ['title']) || fallbackTitle(sourceUrl);
  const entries: FeedEntry[] = [];

  for (const block of xmlBlocks(xml, 'item')) {
    let rawLink = xmlTagText(block, ['link']);
    if (!rawLink) {
      const guidMatch = /<guid(\s[^>]*)?>([\s\S]*?)<\/guid>/i.exec(block);
      const isPerma = guidMatch ? xmlAttr(guidMatch[1] ?? '', 'isPermaLink') : undefined;
      const candidate = guidMatch ? stripTags(guidMatch[2]) : '';
      if (candidate && isPerma?.toLowerCase() !== 'false' && /^https?:\/\//i.test(candidate)) rawLink = candidate;
    }
    if (!rawLink) continue;
    const url = resolve(rawLink, sourceUrl);
    const entryTitle = xmlTagText(block, ['title']) || url;
    const parsedDate = normalizeFeedDate(xmlTagText(block, ['pubDate', 'dc:date', 'published', 'updated']));
    entries.push({
      sourceUrl,
      sourceTitle: title,
      url,
      title: entryTitle,
      date: parsedDate?.date ?? '',
      timestamp: parsedDate?.timestamp ?? 0,
    });
  }
  return { title, entries };
}

/** JSON Feed 1.0 / 1.1 parser. */
export function parseJsonFeed(body: string, sourceUrl: string): ParsedFeed {
  const data = JSON.parse(body);
  const title = typeof data?.title === 'string' && data.title.trim() ? collapseSpace(data.title) : fallbackTitle(sourceUrl);
  const items = Array.isArray(data?.items) ? data.items : [];
  const entries: FeedEntry[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rawUrl =
      (typeof item.url === 'string' && item.url.trim()) ||
      (typeof item.external_url === 'string' && item.external_url.trim()) ||
      (typeof item.id === 'string' && /^[a-z]+:\/\//i.test(item.id.trim()) ? item.id.trim() : '');
    if (!rawUrl) continue;
    const url = resolve(rawUrl, sourceUrl);
    const rawTitle =
      (typeof item.title === 'string' && collapseSpace(item.title)) ||
      (typeof item.summary === 'string' && collapseSpace(item.summary).slice(0, 120)) ||
      url;
    const parsedDate = normalizeFeedDate(
      typeof item.date_published === 'string'
        ? item.date_published
        : typeof item.date_modified === 'string'
          ? item.date_modified
          : undefined,
    );
    entries.push({
      sourceUrl,
      sourceTitle: title,
      url,
      title: rawTitle,
      date: parsedDate?.date ?? '',
      timestamp: parsedDate?.timestamp ?? 0,
    });
  }
  return { title, entries };
}
