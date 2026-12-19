import AsyncStorage from '@react-native-async-storage/async-storage';
import { getRandomBytes } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { parse } from './url';

/**
 * Per-site Titan upload tokens. Values live in the OS keystore-backed SecureStore
 * (like identity private keys); AsyncStorage holds only the site-root → key-id index.
 */
const INDEX_KEY = 'joon.titan-tokens.v1';
const itemKey = (id: string) => `joon.titan-token.${id}`;

const randomHex = (n: number) => Array.from(getRandomBytes(n), (b) => b.toString(16).padStart(2, '0')).join('');

/** Whether a URL belongs to a capsule that can use Titan uploads. */
export function isTitanCapableUrl(url: string): boolean {
  const scheme = parse(url).scheme;
  return scheme === 'gemini' || scheme === 'titan';
}

/**
 * Canonical site root for Titan tokens: always `gemini://`, lowercase host, default
 * port stripped, keeping `/~user/` or `/users/name/` prefixes so shared-host users
 * can keep separate tokens while matching both `gemini://` and `titan://` URLs.
 */
export function titanSiteKey(url: string): string {
  const p = parse(url);
  const auth = p.authority ?? '';
  const hostport = auth.slice(auth.lastIndexOf('@') + 1).toLowerCase();
  const m = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(hostport);
  const host = m && m[2] === '1965' ? m[1] : hostport;
  const path = p.path.split(';')[0];
  const user = /^\/~[^/?]+\/?/.exec(path) ?? /^\/users\/[^/?]+\/?/i.exec(path);
  return `gemini://${host}${user ? user[0].replace(/\/?$/, '/') : '/'}`;
}

/** Bare host root (`gemini://host/`) used as fallback when a `~user/` site has no own token. */
function titanHostKey(url: string): string {
  const p = parse(url);
  const auth = p.authority ?? '';
  const hostport = auth.slice(auth.lastIndexOf('@') + 1).toLowerCase();
  const m = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(hostport);
  const host = m && m[2] === '1965' ? m[1] : hostport;
  return `gemini://${host}/`;
}

type Ctx = {
  /** Decrypted tokens cached by canonical site root. */
  tokens: Record<string, string>;
  /** Exact token saved for this site root (no host fallback), for the editor field. */
  exactToken: (url: string) => string;
  /** Effective token for `url` (`~user/` match first, else host root), synchronous from cache. */
  tokenForUrl: (url: string) => string;
  /** Effective token for `url`, loading from SecureStore if hydration hasn't finished yet. */
  loadTokenForUrl: (url: string) => Promise<string>;
  /** Save or clear (empty/null) the token for a site root. */
  setToken: (root: string, token: string | null) => Promise<void>;
};

const TitanTokensContext = createContext<Ctx | null>(null);

export function TitanTokensProvider({ children }: { children: ReactNode }) {
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const indexRef = useRef<Record<string, string>>({});
  const tokensRef = useRef<Record<string, string>>({});
  tokensRef.current = tokens;
  const readyRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const load = (async () => {
      let index: Record<string, string> = {};
      try {
        index = JSON.parse((await AsyncStorage.getItem(INDEX_KEY)) ?? '{}');
      } catch {
        index = {};
      }
      indexRef.current = index;
      const loaded: Record<string, string> = {};
      await Promise.all(
        Object.entries(index).map(async ([root, id]) => {
          try {
            const val = await SecureStore.getItemAsync(itemKey(id));
            if (val) loaded[root] = val;
          } catch {}
        }),
      );
      tokensRef.current = loaded;
      setTokens(loaded);
    })();
    readyRef.current = load;
  }, []);

  const exactToken = useCallback((url: string) => {
    if (!isTitanCapableUrl(url)) return '';
    return tokensRef.current[titanSiteKey(url)] ?? '';
  }, []);

  const tokenForUrl = useCallback((url: string) => {
    if (!isTitanCapableUrl(url)) return '';
    const site = titanSiteKey(url);
    if (tokensRef.current[site]) return tokensRef.current[site];
    const host = titanHostKey(url);
    return tokensRef.current[host] ?? '';
  }, []);

  const loadTokenForUrl = useCallback(
    async (url: string) => {
      if (!isTitanCapableUrl(url)) return '';
      if (readyRef.current) await readyRef.current;
      return tokenForUrl(url);
    },
    [tokenForUrl],
  );

  const setToken = useCallback(async (root: string, rawToken: string | null) => {
    const key = titanSiteKey(root);
    const cleaned = rawToken?.replace(/[\r\n]/g, '').trim() || '';
    const existingId = indexRef.current[key];
    const nextIndex = { ...indexRef.current };
    const nextTokens = { ...tokensRef.current };

    if (!cleaned) {
      delete nextIndex[key];
      delete nextTokens[key];
      indexRef.current = nextIndex;
      tokensRef.current = nextTokens;
      setTokens(nextTokens);
      if (existingId) await SecureStore.deleteItemAsync(itemKey(existingId)).catch(() => {});
      await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(nextIndex)).catch(() => {});
      return;
    }

    const id = existingId ?? randomHex(8);
    nextIndex[key] = id;
    nextTokens[key] = cleaned;
    indexRef.current = nextIndex;
    tokensRef.current = nextTokens;
    setTokens(nextTokens);
    await SecureStore.setItemAsync(itemKey(id), cleaned);
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(nextIndex)).catch(() => {});
  }, []);

  const value = useMemo(
    () => ({ tokens, exactToken, tokenForUrl, loadTokenForUrl, setToken }),
    [tokens, exactToken, tokenForUrl, loadTokenForUrl, setToken],
  );
  return <TitanTokensContext.Provider value={value}>{children}</TitanTokensContext.Provider>;
}

export function useTitanTokens() {
  const ctx = useContext(TitanTokensContext);
  if (!ctx) throw new Error('useTitanTokens outside TitanTokensProvider');
  return ctx;
}
