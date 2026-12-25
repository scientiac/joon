import { parse } from '../url';

export const FEED_URL = 'joon://feed';
export const FEED_MANAGE_URL = 'joon://feed/manage';
export const FEED_ADD_URL = 'joon://feed/add';
const FEED_REMOVE_PREFIX = 'joon://feed/remove';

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
  const m = /(?:^|&)url=([^&]*)/.exec(p.query);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}
