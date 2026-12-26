import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { log } from '../log';
import type { FeedEntry, FeedSource } from './types';

const SOURCES_KEY = 'joon.feed.sources.v1';
const CACHE_KEY = 'joon.feed.cache.v1';

type CacheMap = Record<string, FeedEntry[]>;

let loaded = false;
let loadingPromise: Promise<void> | null = null;
let sources: FeedSource[] = [];
let cache: CacheMap = {};
let version = 0;
const listeners = new Set<() => void>();

function notify() {
  version++;
  for (const fn of listeners) fn();
}

export function useFeedVersion(): number {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
    () => version,
  );
}

/** Load persisted feed sources and cached entries once into memory. */
export async function ensureFeedStoreLoaded(): Promise<void> {
  if (loaded) return;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    try {
      const [rawSources, rawCache] = await Promise.all([
        AsyncStorage.getItem(SOURCES_KEY),
        AsyncStorage.getItem(CACHE_KEY),
      ]);
      if (rawSources) {
        const parsed = JSON.parse(rawSources);
        if (Array.isArray(parsed)) sources = parsed;
      }
      if (rawCache) {
        const parsed = JSON.parse(rawCache);
        if (parsed && typeof parsed === 'object') cache = parsed;
      }
    } catch (e: any) {
      log.info(`feed store load failed (handled): ${e?.message ?? e}`);
    } finally {
      loaded = true;
      loadingPromise = null;
      notify();
    }
  })();
  return loadingPromise;
}

export function getFeedSources(): FeedSource[] {
  return sources;
}

export function getFeedEntries(): FeedEntry[] {
  const out: FeedEntry[] = [];
  for (const src of sources) {
    const items = cache[src.url];
    if (items) out.push(...items);
  }
  return out;
}

export function hasFeedSource(url: string): boolean {
  const target = normalizeFeedKey(url);
  return sources.some((s) => normalizeFeedKey(s.url) === target);
}

export function normalizeFeedKey(url: string): string {
  return url.trim().replace(/#.*$/, '');
}

async function persist() {
  try {
    await Promise.all([
      AsyncStorage.setItem(SOURCES_KEY, JSON.stringify(sources)),
      AsyncStorage.setItem(CACHE_KEY, JSON.stringify(cache)),
    ]);
  } catch (e: any) {
    log.info(`feed store save failed (handled): ${e?.message ?? e}`);
  }
}

export async function upsertSource(source: FeedSource, entries?: FeedEntry[]): Promise<void> {
  await ensureFeedStoreLoaded();
  const key = normalizeFeedKey(source.url);
  const idx = sources.findIndex((s) => normalizeFeedKey(s.url) === key);
  if (idx >= 0) {
    const next = [...sources];
    next[idx] = source;
    sources = next;
  } else {
    sources = [...sources, source];
  }
  if (entries) {
    cache = { ...cache, [source.url]: entries };
  }
  notify();
  await persist();
}

export type RemovedFeedSource = {
  source: FeedSource;
  entries?: FeedEntry[];
  index: number;
};

export async function removeSource(sourceUrl: string): Promise<RemovedFeedSource | null> {
  await ensureFeedStoreLoaded();
  const key = normalizeFeedKey(sourceUrl);
  const index = sources.findIndex((s) => normalizeFeedKey(s.url) === key);
  if (index < 0) return null;
  const removed = sources[index];
  const entries = removed.url in cache ? cache[removed.url] : undefined;
  sources = sources.filter((_, i) => i !== index);
  if (removed.url in cache) {
    const nextCache = { ...cache };
    delete nextCache[removed.url];
    cache = nextCache;
  }
  notify();
  await persist();
  return { source: removed, entries, index };
}

export async function restoreSource(removed: RemovedFeedSource): Promise<boolean> {
  await ensureFeedStoreLoaded();
  const key = normalizeFeedKey(removed.source.url);
  if (sources.some((s) => normalizeFeedKey(s.url) === key)) return false;
  const next = sources.slice();
  const at = Math.max(0, Math.min(removed.index, next.length));
  next.splice(at, 0, removed.source);
  sources = next;
  if (removed.entries) {
    cache = { ...cache, [removed.source.url]: removed.entries };
  }
  notify();
  await persist();
  return true;
}

export async function renameSource(sourceUrl: string, title: string): Promise<FeedSource | null> {
  await ensureFeedStoreLoaded();
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;
  const key = normalizeFeedKey(sourceUrl);
  const index = sources.findIndex((s) => normalizeFeedKey(s.url) === key);
  if (index < 0) return null;
  const prev = sources[index];
  const updated: FeedSource = { ...prev, title: cleanTitle, customTitle: true };
  const nextSources = sources.slice();
  nextSources[index] = updated;
  sources = nextSources;
  if (prev.url in cache) {
    cache = {
      ...cache,
      [prev.url]: cache[prev.url].map((entry) => ({ ...entry, sourceTitle: cleanTitle })),
    };
  }
  notify();
  await persist();
  return updated;
}

export async function replaceSource(
  oldUrl: string,
  nextSource: FeedSource,
  entries: FeedEntry[],
): Promise<boolean> {
  await ensureFeedStoreLoaded();
  const oldKey = normalizeFeedKey(oldUrl);
  const index = sources.findIndex((s) => normalizeFeedKey(s.url) === oldKey);
  if (index < 0) return false;
  const prev = sources[index];
  const nextSources = sources.slice();
  nextSources[index] = nextSource;
  sources = nextSources;
  const nextCache = { ...cache };
  if (prev.url !== nextSource.url) delete nextCache[prev.url];
  nextCache[nextSource.url] = entries;
  cache = nextCache;
  notify();
  await persist();
  return true;
}

export async function replaceFeedState(nextSources: FeedSource[], nextCache: CacheMap): Promise<void> {
  sources = nextSources;
  cache = nextCache;
  notify();
  await persist();
}

export function getFeedCacheSnapshot(): CacheMap {
  return cache;
}
