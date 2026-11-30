// Trust on first use (TOFU), as Gemini clients like Lagrange do it: remember each
// capsule's certificate the first time, and warn if it later changes before the
// remembered one has expired.
import AsyncStorage from '@react-native-async-storage/async-storage';

export type KnownCert = { fingerprint: string; expires: number | null; seen: number };

/** Thrown when a capsule presents a different, unexpected certificate. */
export class CertChanged extends Error {
  constructor(
    public host: string,
    public known: KnownCert,
    public fingerprint: string,
    public expires: number | null,
    public url: string,
  ) {
    super(`The certificate for ${host} has changed`);
  }
}

const KEY = 'joon.known-hosts.v1';
let known: Record<string, KnownCert> | null = null;

async function load(): Promise<Record<string, KnownCert>> {
  if (!known) {
    try {
      known = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}');
    } catch {
      known = {};
    }
  }
  return known!;
}

function save() {
  AsyncStorage.setItem(KEY, JSON.stringify(known)).catch(() => {});
}

/** Check a capsule's certificate; throws CertChanged when it shouldn't be trusted silently. */
export async function verifyCert(host: string, fingerprint: string, expires: number | null, url: string) {
  const store = await load();
  const prior = store[host];
  const now = Date.now();
  if (prior?.fingerprint === fingerprint) {
    if (prior.expires !== expires) {
      store[host] = { ...prior, expires };
      save();
    }
    return;
  }
  // First visit, or the remembered certificate has expired (a normal renewal): trust it.
  if (!prior || (prior.expires !== null && prior.expires < now)) {
    store[host] = { fingerprint, expires, seen: now };
    save();
    return;
  }
  throw new CertChanged(host, prior, fingerprint, expires, url);
}

/** The user chose to trust the new certificate. */
export async function trustCert(host: string, fingerprint: string, expires: number | null) {
  const store = await load();
  store[host] = { fingerprint, expires, seen: Date.now() };
  save();
}

/** Short form for display: first and last groups of the fingerprint. */
export const shortFingerprint = (fp: string) => {
  const parts = fp.split(':');
  return parts.length > 8 ? `${parts.slice(0, 4).join(':')} … ${parts.slice(-4).join(':')}` : fp;
};
