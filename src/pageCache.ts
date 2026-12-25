// Page cache: recent text pages in memory, and on disk (app cache folder) so
// history opens instantly and pages are still readable offline.
import { Directory, File, Paths } from 'expo-file-system';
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
const dir = new Directory(Paths.cache, 'pages');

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
    const file = new File(dir, `${key(url)}.json`);
    if (!file.exists) return null;
    const page = JSON.parse(await file.text()) as CachedPage;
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
  try {
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    new File(dir, `${key(res.url)}.json`).write(JSON.stringify(page));
  } catch (e) {
    log.info('page cache write failed', String(e));
  }
}

export function ago(at: number): string {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
