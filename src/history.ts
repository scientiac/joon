import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { visitKey } from './url';

export type Visit = { url: string; title: string; at: number };

const KEY = 'joon.history.v1';
const VISITED_KEY = 'joon.visited.v1';
const MAX = 200;
const MAX_VISITED = 2000;

/** Recently visited capsules, newest first, persisted on device. */
export function useHistory() {
  const [items, setItems] = useState<Visit[]>([]);
  const [visitedUrls, setVisitedUrls] = useState<string[]>([]);

  useEffect(() => {
    Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(VISITED_KEY)])
      .then(([raw, rawVisited]) => {
        const history: Visit[] = raw ? JSON.parse(raw) : [];
        const seen: string[] = rawVisited ? JSON.parse(rawVisited) : [];
        setItems(history);
        // Seed from history entries so upgrades keep already-visited links shaded.
        setVisitedUrls([...new Set([...seen, ...history.map((v) => visitKey(v.url))])]);
      })
      .catch(() => {});
  }, []);

  const save = (next: Visit[]) => {
    AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
    return next;
  };

  const saveVisited = (next: string[]) => {
    AsyncStorage.setItem(VISITED_KEY, JSON.stringify(next)).catch(() => {});
    return next;
  };

  const add = useCallback((url: string, title: string, aliases: string[] = []) => {
    setItems((prev) => save([{ url, title, at: Date.now() }, ...prev.filter((v) => v.url !== url)].slice(0, MAX)));
    const keys = [url, ...aliases].map(visitKey);
    setVisitedUrls((prev) => saveVisited([...new Set([...keys, ...prev])].slice(0, MAX_VISITED)));
  }, []);

  const clear = useCallback(() => {
    setItems(save([]));
    setVisitedUrls(saveVisited([]));
  }, []);

  const visited = useMemo(() => new Set(visitedUrls), [visitedUrls]);

  return { items, visited, add, clear };
}
