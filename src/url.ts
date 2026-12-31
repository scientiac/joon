// Minimal RFC 3986 URL handling. React Native's global URL only understands
// http(s) (hostname is '' for gemini://, relative resolution is naive), so we
// don't use it anywhere.

export type Parts = {
  scheme: string;
  authority: string | null; // "host:port", null if absent
  path: string;
  query: string | null;
  fragment: string | null;
};

const RE = /^(?:([a-zA-Z][a-zA-Z0-9+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/;

export function parse(url: string): Parts {
  const m = RE.exec(url)!;
  return {
    scheme: (m[1] ?? '').toLowerCase(),
    authority: m[2] ?? null,
    path: m[3] ?? '',
    query: m[4] ?? null,
    fragment: m[5] ?? null,
  };
}

export function format(p: Parts): string {
  let s = p.scheme ? `${p.scheme}:` : '';
  if (p.authority !== null) s += `//${p.authority}`;
  s += p.path;
  if (p.query !== null) s += `?${p.query}`;
  if (p.fragment !== null) s += `#${p.fragment}`;
  return s;
}

function removeDotSegments(path: string): string {
  const out: string[] = [];
  const segs = path.split('/');
  segs.forEach((seg, i) => {
    if (seg === '..') {
      if (out.length > 1) out.pop();
      if (i === segs.length - 1) out.push('');
    } else if (seg === '.') {
      if (i === segs.length - 1) out.push('');
    } else out.push(seg);
  });
  return out.join('/');
}

/** Resolve `ref` against `base` (RFC 3986 section 5.2). */
export function resolve(ref: string, base: string): string {
  const r = parse(ref);
  const b = parse(base);
  if (r.scheme) return format({ ...r, path: removeDotSegments(r.path) });
  const t: Parts = { scheme: b.scheme, authority: b.authority, path: '', query: null, fragment: r.fragment };
  if (r.authority !== null) {
    t.authority = r.authority;
    t.path = removeDotSegments(r.path);
    t.query = r.query;
  } else if (r.path === '') {
    t.path = b.path;
    t.query = r.query ?? b.query;
  } else {
    if (r.path.startsWith('/')) t.path = removeDotSegments(r.path);
    else {
      const merged =
        b.authority !== null && b.path === '' ? `/${r.path}` : b.path.slice(0, b.path.lastIndexOf('/') + 1) + r.path;
      t.path = removeDotSegments(merged);
    }
    t.query = r.query;
  }
  return format(t);
}

/** Host and port of a gemini:// URL (default port 1965). */
export function hostPort(url: string): { host: string; port: number } {
  const auth = parse(url).authority ?? '';
  const hostport = auth.slice(auth.lastIndexOf('@') + 1);
  const m = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(hostport);
  const host = (m?.[1] ?? hostport).replace(/^\[|\]$/g, '');
  return { host, port: m?.[2] ? Number(m[2]) : 1965 };
}

const DEFAULT_PORT: Record<string, string> = {
  gemini: '1965',
  titan: '1965',
  gopher: '70',
  gophers: '70',
  'gopher+': '70',
  finger: '79',
  spartan: '300',
  nex: '1900',
  guppy: '6775',
  misfin: '1958',
  scroll: '5699',
};

/**
 * Canonical key for visited-link matching: lowercase host, strip userinfo (except
 * Finger's `user@host`), drop default port and `#fragment`, empty root path -> '/'.
 */
export function visitKey(url: string): string {
  const p = parse(url);
  let authority = p.authority;
  if (authority !== null) {
    const hostport = (p.scheme === 'finger' ? authority : authority.slice(authority.lastIndexOf('@') + 1)).toLowerCase();
    const m = /^(\[[^\]]+\]|[^:]*):(\d+)$/.exec(hostport);
    const def = DEFAULT_PORT[p.scheme];
    authority = m && def && m[2] === def ? m[1] : hostport;
  }
  const path = authority !== null && p.path === '' ? '/' : p.path;
  return format({ ...p, authority, path, fragment: null });
}

/** Strip query and fragment. */
export function withoutQuery(url: string): string {
  return format({ ...parse(url), query: null, fragment: null });
}

/** Split a URL for display: host up front, path de-emphasised, scheme dropped. */
export function displayUrl(url: string): { host: string; path: string } {
  if (url.startsWith('about:')) return { host: '', path: '' }; // built-in pages have no address to show
  const p = parse(url);
  const host = p.authority ?? url;
  let path = p.path === '/' ? '' : p.path;
  try {
    path = decodeURI(path);
  } catch {}
  return { host, path: path + (p.query !== null ? `?${p.query}` : '') };
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|jxl)$/i;

/** Links that look like images get inlined on tap instead of navigated to. */
export function isImageUrl(url: string): boolean {
  return IMAGE_EXT.test(parse(url).path);
}

/** Last path segment, for naming downloads. */
export function fileName(url: string): string {
  const { scheme, path } = parse(url);
  const segs = path.split('/').filter(Boolean);
  let seg = segs.pop();
  // Single-segment Gopher URLs pack the item type right before the selector (e.g. /9archive.zip).
  if (seg && segs.length === 0 && seg.length > 1 && (scheme === 'gopher' || scheme === 'gophers' || scheme === 'gopher+')) {
    seg = seg.slice(1);
  }
  try {
    return seg ? decodeURIComponent(seg) : 'download';
  } catch {
    return seg ?? 'download';
  }
}

/** The built-in welcome / new-tab page (shown until a home capsule is set). */
export const WELCOME_URL = 'about:welcome';
export const isInternal = (url: string) => url.startsWith('about:');

/** Built-in Joon history, bookmarks and about pages. */
export const HISTORY_URL = 'joon://history';
export const HISTORY_CLEAR_URL = 'joon://history/clear';
export const BOOKMARKS_URL = 'joon://bookmarks';
export const ABOUT_URL = 'joon://about';
export const ABOUT_CHECK_URL = 'joon://about/check-updates';

export function isHistoryUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower === HISTORY_URL || lower.startsWith(`${HISTORY_URL}/`) || lower.startsWith(`${HISTORY_URL}?`);
}

export function isHistoryClearUrl(url: string): boolean {
  const p = parse(url.trim());
  return p.scheme === 'joon' && (p.authority ?? '').toLowerCase() === 'history' && p.path === '/clear';
}

export function isBookmarksUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower === BOOKMARKS_URL || lower.startsWith(`${BOOKMARKS_URL}/`) || lower.startsWith(`${BOOKMARKS_URL}?`);
}

export function isAboutUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower === ABOUT_URL || lower.startsWith(`${ABOUT_URL}/`) || lower.startsWith(`${ABOUT_URL}?`);
}

export function isAboutCheckUrl(url: string): boolean {
  const p = parse(url.trim());
  return p.scheme === 'joon' && (p.authority ?? '').toLowerCase() === 'about' && p.path === '/check-updates';
}
