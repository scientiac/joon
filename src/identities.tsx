import AsyncStorage from '@react-native-async-storage/async-storage';
import { getRandomBytes } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildCert, importCert, misfinAddressFromCert, type BuiltCert } from './certs';
import { generateKey, type ClientCert } from './gemini';
import { log } from './log';
import { parse, withoutQuery } from './url';

/**
 * A Gemini identity: a self-signed client certificate, plus the URL prefixes
 * ("scopes") it's automatically presented on. The private key lives in the
 * OS keystore-backed SecureStore; everything else in AsyncStorage.
 */
export type Identity = {
  id: string;
  name: string;
  cert: string;
  fingerprint: string;
  created: number;
  expires: number;
  scopes: string[];
  misfinAddress?: string;
};

const KEY = 'joon.identities.v1';
const keyName = (id: string) => `joon.identity.${id}.key`;

const randomHex = (n: number) => Array.from(getRandomBytes(n), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Normalize a URL for scope matching/creation: Titan uploads share Gemini scopes
 * on the same capsule (without `;mime=...;size=...;token=...;edit` parameters).
 */
function scopeUrl(url: string): string {
  const p = parse(url);
  if (p.scheme !== 'titan') return url;
  const rest = `${p.path}${p.query !== null ? `?${p.query}` : ''}`;
  const clean = rest.split(';')[0];
  return `gemini://${p.authority ?? ''}${clean}`;
}

/** Default scope when turning an identity on for a page: the capsule it lives in. */
export function capsuleScope(url: string): string {
  const p = parse(scopeUrl(url));
  // Misfin identities are selected for one mailbox in the composer rather than
  // presented to a capsule, so the exact recipient address is the useful scope.
  if (p.scheme === 'misfin') return `${p.scheme}://${p.authority ?? ''}${p.path}`;
  const tilde = /^\/~[^/]+\//.exec(p.path); // shared hosts like tilde.team/~user/
  return `${p.scheme}://${p.authority}${tilde ? tilde[0] : '/'}`;
}

/** Narrower scope: this page's directory and everything below it. */
export function pathScope(url: string): string {
  const base = withoutQuery(scopeUrl(url));
  return base.slice(0, base.lastIndexOf('/') + 1);
}

/** Match a saved prefix scope against URLs whose root may omit its final slash. */
export function scopeCoversUrl(url: string, scope: string): boolean {
  if (url.startsWith(scope)) return true;
  if (!scope.endsWith('/')) return false;
  const root = scope.slice(0, -1);
  return url === root || url.startsWith(`${root}?`) || url.startsWith(`${root}#`);
}

type Ctx = {
  items: Identity[];
  /** The identity whose scope covers `url` (longest match wins). */
  forUrl: (url: string) => { identity: Identity; scope: string } | null;
  clientCertFor: (url: string) => Promise<ClientCert | null>;
  clientCertForId: (id: string) => Promise<ClientCert | null>;
  create: (name: string, years: number, misfinAddress?: string) => Promise<Identity>;
  importPem: (cert: string, key: string, name?: string) => Promise<Identity>;
  rename: (id: string, name: string) => void;
  remove: (id: string) => Promise<void>;
  addScope: (id: string, scope: string) => void;
  removeScope: (id: string, scope: string) => void;
  exportPem: (id: string) => Promise<string>;
};

const IdentitiesContext = createContext<Ctx | null>(null);

export function IdentitiesProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Identity[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const keys = useRef(new Map<string, string>()); // decrypted keys cached for the session

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        if (!raw) return;
        const restored = JSON.parse(raw) as Identity[];
        const migrated = restored.map((identity) => ({
          ...identity,
          misfinAddress: identity.misfinAddress ?? misfinAddressFromCert(identity.cert),
        }));
        setItems(migrated);
        if (migrated.some((identity, index) => identity.misfinAddress !== restored[index]?.misfinAddress))
          AsyncStorage.setItem(KEY, JSON.stringify(migrated)).catch(() => {});
      })
      .catch(() => {});
  }, []);

  const commit = useCallback((fn: (prev: Identity[]) => Identity[]) => {
    setItems((prev) => {
      const next = fn(prev);
      AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const forUrl = useCallback((url: string) => {
    const normalized = scopeUrl(url);
    let best: { identity: Identity; scope: string } | null = null;
    for (const identity of itemsRef.current) {
      for (const scope of identity.scopes) {
        const matches = scopeCoversUrl(url, scope) || (normalized !== url && scopeCoversUrl(normalized, scope));
        if (matches && (!best || scope.length > best.scope.length)) best = { identity, scope };
      }
    }
    return best;
  }, []);

  const keyFor = useCallback(async (id: string) => {
    const cached = keys.current.get(id);
    if (cached) return cached;
    const key = await SecureStore.getItemAsync(keyName(id));
    if (key) keys.current.set(id, key);
    return key;
  }, []);

  const clientCertFor = useCallback(
    async (url: string) => {
      const match = forUrl(url);
      if (!match) return null;
      const key = await keyFor(match.identity.id);
      if (!key) {
        log.error(`identity ${match.identity.name} has no stored key`);
        return null;
      }
      return { cert: match.identity.cert, key };
    },
    [forUrl, keyFor],
  );

  const clientCertForId = useCallback(
    async (id: string) => {
      const identity = itemsRef.current.find((item) => item.id === id);
      if (!identity) return null;
      const key = await keyFor(id);
      return key ? { cert: identity.cert, key } : null;
    },
    [keyFor],
  );

  const save = useCallback(
    async (built: BuiltCert, name: string) => {
      const identity: Identity = {
        id: randomHex(8),
        name,
        cert: built.cert,
        fingerprint: built.fingerprint,
        created: Date.now(),
        expires: built.expires,
        scopes: [],
        misfinAddress: built.misfinAddress,
      };
      await SecureStore.setItemAsync(keyName(identity.id), built.key);
      keys.current.set(identity.id, built.key);
      commit((prev) => [identity, ...prev]);
      return identity;
    },
    [commit],
  );

  const create = useCallback(
    async (name: string, years: number, misfinAddress?: string) => {
      const key = await generateKey();
      return save(buildCert(key, name, years, randomHex, misfinAddress), name);
    },
    [save],
  );

  const importPem = useCallback(
    async (cert: string, key: string, name?: string) => {
      const built = importCert(cert.trim(), key.trim());
      return save(built, name?.trim() || built.name);
    },
    [save],
  );

  const rename = useCallback(
    (id: string, name: string) => commit((prev) => prev.map((i) => (i.id === id ? { ...i, name } : i))),
    [commit],
  );

  const remove = useCallback(
    async (id: string) => {
      await SecureStore.deleteItemAsync(keyName(id)).catch(() => {});
      keys.current.delete(id);
      commit((prev) => prev.filter((i) => i.id !== id));
    },
    [commit],
  );

  // A scope belongs to one identity at a time, so turning one on moves it.
  const addScope = useCallback(
    (id: string, scope: string) =>
      commit((prev) =>
        prev.map((i) => ({
          ...i,
          scopes: i.id === id ? [...new Set([...i.scopes, scope])] : i.scopes.filter((s) => s !== scope),
        })),
      ),
    [commit],
  );

  const removeScope = useCallback(
    (id: string, scope: string) =>
      commit((prev) => prev.map((i) => (i.id === id ? { ...i, scopes: i.scopes.filter((s) => s !== scope) } : i))),
    [commit],
  );

  const exportPem = useCallback(
    async (id: string) => {
      const identity = itemsRef.current.find((i) => i.id === id);
      const key = await keyFor(id);
      if (!identity || !key) throw new Error('Identity not found');
      return `${identity.cert.trim()}\n${key.trim()}\n`;
    },
    [keyFor],
  );

  const value = useMemo(
    () => ({ items, forUrl, clientCertFor, clientCertForId, create, importPem, rename, remove, addScope, removeScope, exportPem }),
    [items, forUrl, clientCertFor, clientCertForId, create, importPem, rename, remove, addScope, removeScope, exportPem],
  );
  return <IdentitiesContext.Provider value={value}>{children}</IdentitiesContext.Provider>;
}

export function useIdentities() {
  const ctx = useContext(IdentitiesContext);
  if (!ctx) throw new Error('useIdentities outside IdentitiesProvider');
  return ctx;
}
