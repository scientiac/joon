import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

export type Visit = { url: string; title: string; at: number };

const KEY = 'joon.history.v1';
const MAX = 200;

/** Recently visited capsules, newest first, persisted on device. */
export function useHistory() {
  const [items, setItems] = useState<Visit[]>([]);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => raw && setItems(JSON.parse(raw)))
      .catch(() => {});
  }, []);

  const save = (next: Visit[]) => {
    AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
    return next;
  };

  const add = useCallback((url: string, title: string) => {
    setItems((prev) => save([{ url, title, at: Date.now() }, ...prev.filter((v) => v.url !== url)].slice(0, MAX)));
  }, []);

  const clear = useCallback(() => setItems(save([])), []);

  return { items, add, clear };
}
