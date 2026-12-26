import type { ClientCert } from '../gemini';
import { log } from '../log';
import { fetchAny, isBrowsable } from '../protocols';
import { parse } from '../url';
import { decodeBase64Utf8, detectFeedFormat, parseFeed } from './parsers';
import {
  ensureFeedStoreLoaded,
  getFeedCacheSnapshot,
  getFeedSources,
  hasFeedSource,
  normalizeFeedKey,
  replaceFeedState,
  replaceSource,
  upsertSource,
} from './store';
import type { FeedEntry, FeedFormat, FeedSource } from './types';

export type IdentityFor = (url: string) => Promise<ClientCert | null>;

export type AddFeedResult =
  | { ok: true; source: FeedSource; count: number; alreadyAdded: boolean }
  | { ok: false; error: string };

const HTTP_TIMEOUT_MS = 15000;
const REFRESH_CONCURRENCY = 3;
export const FEED_STALE_MS = 60 * 60 * 1000; // 1 hour

let activeRefresh: Promise<{ sources: FeedSource[]; failed: number }> | null = null;

/** True when at least one subscribed source hasn't been fetched in the last hour. */
export function hasStaleFeeds(now = Date.now()): boolean {
  return getFeedSources().some((s) => !s.lastFetched || now - s.lastFetched >= FEED_STALE_MS);
}

async function fetchRawFeed(url: string, identityFor?: IdentityFor): Promise<{ url: string; mime: string; body: string }> {
  const scheme = parse(url).scheme;
  if (scheme === 'http' || scheme === 'https') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/feed+json, application/atom+xml, application/rss+xml, application/xml, text/xml, text/gemini;q=0.9, */*;q=0.5',
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const mime = res.headers.get('content-type') ?? '';
      const body = await res.text();
      return { url: res.url || url, mime, body };
    } finally {
      clearTimeout(timer);
    }
  }

  if (!isBrowsable(url)) {
    throw new Error(`Unsupported protocol: ${scheme || '(missing)'}`);
  }
  const res = await fetchAny(url, identityFor);
  if (res.status < 20 || res.status >= 30) {
    throw new Error(res.meta ? `${res.status} ${res.meta}` : `Status ${res.status}`);
  }
  const body = res.body || (res.bodyBase64 ? decodeBase64Utf8(res.bodyBase64) : '');
  return { url: res.url || url, mime: res.meta ?? '', body };
}

/**
 * Subscribe to a feed URL (Gemfeed, Atom, RSS, or JSON Feed), fetch its initial
 * entries, and persist both source and cache. Handles failures quietly via log.info.
 */
export async function addToFeed(url: string, identityFor?: IdentityFor): Promise<AddFeedResult> {
  const cleanUrl = url.trim().replace(/#.*$/, '');
  if (!cleanUrl) return { ok: false, error: 'Missing feed address.' };
  await ensureFeedStoreLoaded();

  const alreadyAdded = hasFeedSource(cleanUrl);
  try {
    const raw = await fetchRawFeed(cleanUrl, identityFor);
    const format = detectFeedFormat(raw.mime, raw.body);
    if (!format) {
      log.info(`addToFeed: unrecognised format for ${cleanUrl} (${raw.mime || 'no mime'})`);
      return { ok: false, error: "This page isn't a recognised feed." };
    }
    const parsed = parseFeed(format, raw.body, raw.url);
    const now = Date.now();
    const source: FeedSource = {
      url: raw.url,
      title: parsed.title,
      format,
      addedAt: now,
      lastFetched: now,
    };
    await upsertSource(source, parsed.entries);
    return { ok: true, source, count: parsed.entries.length, alreadyAdded };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    log.info(`addToFeed failed (handled): ${cleanUrl}: ${msg}`);
    return { ok: false, error: msg };
  }
}

async function fetchOneSource(source: FeedSource, identityFor?: IdentityFor): Promise<{ source: FeedSource; entries?: FeedEntry[] }> {
  try {
    const raw = await fetchRawFeed(source.url, identityFor);
    const format: FeedFormat = detectFeedFormat(raw.mime, raw.body) ?? source.format;
    const parsed = parseFeed(format, raw.body, source.url);
    const title = source.customTitle ? source.title : (parsed.title || source.title);
    const entries = source.customTitle
      ? parsed.entries.map((entry) => ({ ...entry, sourceTitle: title }))
      : parsed.entries;
    return {
      source: {
        ...source,
        title,
        format,
        lastFetched: Date.now(),
        lastError: undefined,
      },
      entries,
    };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    log.info(`feed refresh failed (handled): ${source.url}: ${msg}`);
    return {
      source: {
        ...source,
        lastFetched: Date.now(),
        lastError: msg,
      },
    };
  }
}

export type EditFeedResult =
  | { ok: true; source: FeedSource; unchanged?: boolean }
  | { ok: false; error: string };

/**
 * Update an existing feed source's URL in place, keeping its position and custom
 * title if set. Leaves the original source untouched on failure or duplicate URL.
 */
export async function editFeedSourceUrl(
  oldUrl: string,
  newUrl: string,
  identityFor?: IdentityFor,
): Promise<EditFeedResult> {
  const cleanOld = oldUrl.trim().replace(/#.*$/, '');
  const cleanNew = newUrl.trim().replace(/#.*$/, '');
  if (!cleanNew) return { ok: false, error: 'Missing feed address.' };
  await ensureFeedStoreLoaded();

  const current = getFeedSources();
  const oldKey = normalizeFeedKey(cleanOld);
  const existing = current.find((s) => normalizeFeedKey(s.url) === oldKey);
  if (!existing) return { ok: false, error: 'Source not found.' };

  const newKey = normalizeFeedKey(cleanNew);
  if (newKey === oldKey) return { ok: true, source: existing, unchanged: true };
  if (current.some((s) => normalizeFeedKey(s.url) !== oldKey && normalizeFeedKey(s.url) === newKey)) {
    return { ok: false, error: 'Another source already uses that address.' };
  }

  try {
    const raw = await fetchRawFeed(cleanNew, identityFor);
    const resolvedKey = normalizeFeedKey(raw.url);
    if (current.some((s) => normalizeFeedKey(s.url) !== oldKey && normalizeFeedKey(s.url) === resolvedKey)) {
      return { ok: false, error: 'Another source already uses that address.' };
    }
    const format = detectFeedFormat(raw.mime, raw.body);
    if (!format) {
      log.info(`editFeedSourceUrl: unrecognised format for ${cleanNew} (${raw.mime || 'no mime'})`);
      return { ok: false, error: "This page isn't a recognised feed." };
    }
    const parsed = parseFeed(format, raw.body, raw.url);
    const title = existing.customTitle ? existing.title : (parsed.title || existing.title);
    const entries = existing.customTitle
      ? parsed.entries.map((entry) => ({ ...entry, sourceTitle: title }))
      : parsed.entries;
    const nextSource: FeedSource = {
      ...existing,
      url: raw.url,
      title,
      format,
      lastFetched: Date.now(),
      lastError: undefined,
    };
    const ok = await replaceSource(existing.url, nextSource, entries);
    if (!ok) return { ok: false, error: 'Source not found.' };
    return { ok: true, source: nextSource };
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    log.info(`editFeedSourceUrl failed (handled): ${cleanNew}: ${msg}`);
    return { ok: false, error: msg };
  }
}

/**
 * Refresh subscribed feeds concurrently with a small cap so capsules aren't hit
 * by rate limits. Per-source errors stay on the source without failing the feed.
 * Pass `onlyStale: true` for background refreshes on open.
 */
export async function refreshFeeds(
  identityFor?: IdentityFor,
  onlyStale = false,
): Promise<{ sources: FeedSource[]; failed: number }> {
  if (activeRefresh) return activeRefresh;
  const task = (async () => {
    await ensureFeedStoreLoaded();
    const current = getFeedSources();
    if (!current.length) return { sources: [], failed: 0 };

    const now = Date.now();
    const staleIndices = current
      .map((s, i) => (!onlyStale || !s.lastFetched || now - s.lastFetched >= FEED_STALE_MS ? i : -1))
      .filter((i) => i >= 0);
    if (!staleIndices.length) return { sources: current, failed: 0 };

    const prevCache = getFeedCacheSnapshot();
    const nextSources: FeedSource[] = current.slice();
    const nextCache: Record<string, FeedEntry[]> = { ...prevCache };
    let failed = 0;
    let cursor = 0;

    const workers = Array.from({ length: Math.min(REFRESH_CONCURRENCY, staleIndices.length) }, async () => {
      while (cursor < staleIndices.length) {
        const idx = staleIndices[cursor++];
        const res = await fetchOneSource(current[idx], identityFor);
        nextSources[idx] = res.source;
        if (res.entries) nextCache[res.source.url] = res.entries;
        else failed++;
      }
    });
    await Promise.all(workers);
    await replaceFeedState(nextSources, nextCache);
    return { sources: nextSources, failed };
  })();
  activeRefresh = task;
  try {
    return await task;
  } finally {
    if (activeRefresh === task) activeRefresh = null;
  }
}
