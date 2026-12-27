// Page cache: recent text pages in memory, and on disk (app cache folder) so
// history opens instantly and pages are still readable offline.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { GeminiResponse } from './gemini';
import { log } from './log';

export type CachedPage = {
  url: string;
  status: number;
  meta: string;
  body: string;
  scrollMeta?: GeminiResponse['scrollMeta'];
  at: number;
};

const MAX_BODY = 512 * 1024; // don't keep huge pages
const MAX_MEMORY = 50;
const memory = new Map<string, CachedPage>(); // insertion order = LRU order
const pinned = new Set<string>(); // never evicted from memory (the home capsule)

/** Keep `url` in memory for good (and warm it now): used for the home capsule. */
export function pinCached(url: string) {
  pinned.clear();
  pinned.add(url);
  void getCached(url);
}
const WEB_PREFIX = 'joon.page-cache.v1.';
const WEB_INDEX = `${WEB_PREFIX}index`;
const WEB_MAX_PAGES = 4; // stay below browser local-storage quotas while keeping recent pages offline
const nativeFs = Platform.OS === 'web' ? null : import('expo-file-system');
let webWrites = Promise.resolve();

// djb2: short, stable file names from URLs
function key(url: string): string {
  let h = 5381;
  for (let i = 0; i < url.length; i++) h = ((h << 5) + h + url.charCodeAt(i)) >>> 0;
  return `${h.toString(16)}-${url.length}`;
}

function remember(page: CachedPage) {
  memory.delete(page.url);
  memory.set(page.url, page);
  if (memory.size > MAX_MEMORY) {
    for (const key of memory.keys()) {
      if (!pinned.has(key)) {
        memory.delete(key);
        break;
      }
    }
  }
}

/** Only successful text pages are worth keeping. */
export function cacheable(res: GeminiResponse): boolean {
  const mime = res.meta.toLowerCase();
  return (
    res.status >= 20 && res.status < 30 && (mime === '' || mime.startsWith('text/')) && res.body.length <= MAX_BODY
  );
}

export async function getCached(url: string): Promise<CachedPage | null> {
  const hit = memory.get(url);
  if (hit) {
    remember(hit);
    return hit;
  }
  try {
    const raw = Platform.OS === 'web'
      ? await AsyncStorage.getItem(`${WEB_PREFIX}${key(url)}`)
      : await (async () => {
          const fs = await nativeFs!;
          const dir = new fs.Directory(fs.Paths.cache, 'pages');
          const file = new fs.File(dir, `${key(url)}.json`);
          return file.exists ? file.text() : null;
        })();
    if (!raw) return null;
    const page = JSON.parse(raw) as CachedPage;
    if (page.url !== url) return null; // hash collision
    remember(page);
    return page;
  } catch {
    return null;
  }
}

export function putCached(res: GeminiResponse) {
  if (!cacheable(res)) return;
  const page: CachedPage = {
    url: res.url,
    status: res.status,
    meta: res.meta,
    body: res.body,
    ...(res.scrollMeta ? { scrollMeta: res.scrollMeta } : {}),
    at: Date.now(),
  };
  remember(page);
  if (Platform.OS === 'web') {
    webWrites = webWrites.catch(() => {}).then(async () => {
      const pageKey = `${WEB_PREFIX}${key(res.url)}`;
      const previous = await AsyncStorage.getItem(WEB_INDEX);
      const index = previous ? JSON.parse(previous) as string[] : [];
      const next = [pageKey, ...index.filter((item) => item !== pageKey)].slice(0, WEB_MAX_PAGES);
      await AsyncStorage.setItem(pageKey, JSON.stringify(page));
      for (const stale of index) if (!next.includes(stale)) await AsyncStorage.removeItem(stale);
      await AsyncStorage.setItem(WEB_INDEX, JSON.stringify(next));
    }).catch((e) => log.info('browser page cache write failed', String(e)));
    return;
  }
  void nativeFs!.then((fs) => {
    const dir = new fs.Directory(fs.Paths.cache, 'pages');
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    new fs.File(dir, `${key(res.url)}.json`).write(JSON.stringify(page));
  }).catch((e) => log.info('page cache write failed', String(e)));
}

export function ago(at: number): string {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
