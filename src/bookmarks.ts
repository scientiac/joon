import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState } from 'react';

export type Bookmark = { url: string; title: string; at: number };

const KEY = 'joon.bookmarks.v1';

/** Bookmarked capsules, newest first, persisted on device. */
export function useBookmarks() {
  const [items, setItems] = useState<Bookmark[]>([]);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => raw && setItems(JSON.parse(raw)))
      .catch(() => {});
  }, []);

  const commit = useCallback((fn: (prev: Bookmark[]) => Bookmark[]) => {
    setItems((prev) => {
      const next = fn(prev);
      AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const toggle = useCallback(
    (url: string, title: string) =>
      commit((prev) =>
        prev.some((b) => b.url === url) ? prev.filter((b) => b.url !== url) : [{ url, title, at: Date.now() }, ...prev],
      ),
    [commit],
  );
  const remove = useCallback((url: string) => commit((prev) => prev.filter((b) => b.url !== url)), [commit]);
  const urls = useMemo(() => new Set(items.map((b) => b.url)), [items]);

  return { items, urls, toggle, remove };
}
