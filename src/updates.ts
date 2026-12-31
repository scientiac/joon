import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import { log } from './log';

export type UpdateInfo = {
  version: string;
  tag: string;
  url: string;
};

export type UpdateCheckResult =
  | { status: 'update'; info: UpdateInfo }
  | { status: 'up-to-date'; current: string }
  | { status: 'error'; message: string };

const REPO_URL = 'https://github.com/scientiac/joon';
const RELEASES_API = 'https://api.github.com/repos/scientiac/joon/releases/latest';
const RELEASES_URL = `${REPO_URL}/releases/latest`;
const CHECK_TIMEOUT_MS = 10_000;

let availableUpdate: UpdateInfo | null = null;
let inFlight: Promise<UpdateCheckResult> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function parseVersion(raw: string): number[] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split(/[+-]/)[0];
  if (!/^\d+(\.\d+)*$/.test(cleaned)) return null;
  return cleaned.split('.').map(Number);
}

/** True when `latest` is strictly greater than `current` numerically. */
export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

/** Subscribe to the latest GitHub release check result. */
export function useAvailableUpdate(): UpdateInfo | null {
  const [update, setUpdate] = useState<UpdateInfo | null>(availableUpdate);
  useEffect(() => {
    const onChange = () => setUpdate(availableUpdate);
    listeners.add(onChange);
    if (update !== availableUpdate) setUpdate(availableUpdate);
    return () => {
      listeners.delete(onChange);
    };
  }, []);
  return update;
}

/**
 * Manually check GitHub's latest release. Only called when the user asks from
 * `joon://about`, so nothing leaves the phone automatically.
 */
export async function checkForUpdate(): Promise<UpdateCheckResult> {
  if (inFlight) return inFlight;

  const current = Constants.expoConfig?.version;
  if (!current) {
    return { status: 'error', message: 'App version is unavailable.' };
  }

  inFlight = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
    try {
      const res = await fetch(RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      });
      if (!res.ok) {
        log.info(`update check HTTP ${res.status}`);
        return { status: 'error', message: `GitHub returned HTTP ${res.status}.` };
      }
      const json = (await res.json()) as {
        tag_name?: unknown;
        html_url?: unknown;
        draft?: unknown;
        prerelease?: unknown;
      };
      if (json.draft || json.prerelease || typeof json.tag_name !== 'string') {
        if (availableUpdate !== null) {
          availableUpdate = null;
          notify();
        }
        return { status: 'up-to-date', current };
      }
      const tag = json.tag_name.trim();
      const version = tag.replace(/^v/i, '');
      const url =
        typeof json.html_url === 'string' && json.html_url.startsWith(`${REPO_URL}/`)
          ? json.html_url
          : RELEASES_URL;
      const next = isNewerVersion(version, current) ? { version, tag, url } : null;
      const changed =
        next?.version !== availableUpdate?.version ||
        next?.tag !== availableUpdate?.tag ||
        next?.url !== availableUpdate?.url;
      if (changed) {
        availableUpdate = next;
        notify();
      }
      return next ? { status: 'update', info: next } : { status: 'up-to-date', current };
    } catch (e: any) {
      const message = e?.name === 'AbortError' ? 'Request timed out.' : 'Check your connection and try again.';
      log.info(`update check failed: ${String(e?.message ?? e)}`);
      return { status: 'error', message };
    } finally {
      clearTimeout(timer);
      inFlight = null;
    }
  })();

  return inFlight;
}
