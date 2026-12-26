import { parse } from '../url';

export const FEED_URL = 'joon://feed';
export const FEED_MANAGE_URL = 'joon://feed/manage';
export const FEED_ADD_URL = 'joon://feed/add';
const FEED_REMOVE_PREFIX = 'joon://feed/remove';
const FEED_RENAME_PREFIX = 'joon://feed/rename';
const FEED_EDIT_PREFIX = 'joon://feed/edit';

export function isFeedUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower === FEED_URL || lower.startsWith(`${FEED_URL}/`) || lower.startsWith(`${FEED_URL}?`);
}

export function isFeedManageUrl(url: string): boolean {
  const p = parse(url);
  return p.scheme === 'joon' && (p.authority ?? '').toLowerCase() === 'feed' && p.path === '/manage';
}

export function feedRemoveUrl(sourceUrl: string): string {
  return `${FEED_REMOVE_PREFIX}?url=${encodeURIComponent(sourceUrl)}`;
}

export function feedRenameUrl(sourceUrl: string, value?: string): string {
  const base = `${FEED_RENAME_PREFIX}?url=${encodeURIComponent(sourceUrl)}`;
  return value === undefined ? base : `${base}&value=${encodeURIComponent(value)}`;
}

export function feedEditUrl(sourceUrl: string, value?: string): string {
  const base = `${FEED_EDIT_PREFIX}?url=${encodeURIComponent(sourceUrl)}`;
  return value === undefined ? base : `${base}&value=${encodeURIComponent(value)}`;
}

function queryParam(query: string, name: string): string | null {
  const re = new RegExp(`(?:^|&)${name}=([^&]*)`);
  const m = re.exec(query);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** Extract the submitted feed URL from a `joon://feed/add?<encodedUrl>` input action. */
export function parseFeedAddUrl(url: string): string | null {
  const p = parse(url);
  if (p.scheme !== 'joon' || (p.authority ?? '').toLowerCase() !== 'feed' || p.path !== '/add') return null;
  if (!p.query) return '';
  try {
    return decodeURIComponent(p.query).trim();
  } catch {
    return p.query.trim();
  }
}

/** Extract the source URL from a `joon://feed/remove?url=...` action link. */
export function parseFeedRemoveUrl(url: string): string | null {
  const p = parse(url);
  if (p.scheme !== 'joon' || (p.authority ?? '').toLowerCase() !== 'feed' || p.path !== '/remove') return null;
  if (!p.query) return null;
  return queryParam(p.query, 'url');
}

/** Extract target source URL and optional new title from `joon://feed/rename?url=...(&value=...)`. */
export function parseFeedRenameUrl(url: string): { url: string; value?: string } | null {
  const p = parse(url);
  if (p.scheme !== 'joon' || (p.authority ?? '').toLowerCase() !== 'feed' || p.path !== '/rename') return null;
  if (!p.query) return null;
  const target = queryParam(p.query, 'url');
  if (!target) return null;
  const value = queryParam(p.query, 'value');
  return value === null ? { url: target } : { url: target, value };
}

/** Extract target source URL and optional new URL from `joon://feed/edit?url=...(&value=...)`. */
export function parseFeedEditUrl(url: string): { url: string; value?: string } | null {
  const p = parse(url);
  if (p.scheme !== 'joon' || (p.authority ?? '').toLowerCase() !== 'feed' || p.path !== '/edit') return null;
  if (!p.query) return null;
  const target = queryParam(p.query, 'url');
  if (!target) return null;
  const value = queryParam(p.query, 'value');
  return value === null ? { url: target } : { url: target, value };
}
