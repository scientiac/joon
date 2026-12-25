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

export async function removeSource(sourceUrl: string): Promise<boolean> {
  await ensureFeedStoreLoaded();
  const key = normalizeFeedKey(sourceUrl);
  const before = sources.length;
  const removed = sources.find((s) => normalizeFeedKey(s.url) === key);
  if (!removed) return false;
  sources = sources.filter((s) => normalizeFeedKey(s.url) !== key);
  if (removed.url in cache) {
    const nextCache = { ...cache };
    delete nextCache[removed.url];
    cache = nextCache;
  }
  if (sources.length !== before) {
    notify();
    await persist();
    return true;
  }
  return false;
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
