// Responses that never end: chat rooms (gemini://chat.mozz.us/stream), live feeds.
// A normal request waits for the server to close, so these would hang and time out.
// A stream instead shows its text as it arrives, in its own tab, and stays connected
// while you switch tabs (to post from another one, say). Streams live here, outside
// React state, and pages refer to them by id; useStreamVersion() re-renders on news.
import { useSyncExternalStore } from 'react';
import GeminiSocket from '../modules/gemini-socket';
import { proxyBase, TIMEOUT_MS, type ClientCert } from './gemini';
import { log } from './log';
import { verifyCert } from './tofu';
import { hostPort } from './url';

export type Stream = {
  id: string;
  url: string;
  header: string | null; // e.g. "20 text/plain"; null until the server answers
  text: string;
  state: 'connecting' | 'live' | 'closed' | 'error';
  error?: string;
};

const MAX_CHARS = 512 * 1024; // keep the newest half megabyte; older text scrolls away

const streams = new Map<string, Stream>();
const cancels = new Map<string, () => void>();
const listeners = new Set<() => void>();
let version = 0;
let scheduled: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

// Chatty streams can send many small chunks: re-render at most every 80 ms.
function changed() {
  if (scheduled) return;
  scheduled = setTimeout(() => {
    scheduled = null;
    version++;
    listeners.forEach((l) => l());
  }, 80);
}

function update(id: string, patch: Partial<Stream> | ((s: Stream) => Partial<Stream>)) {
  const s = streams.get(id);
  if (!s) return;
  streams.set(id, { ...s, ...(typeof patch === 'function' ? patch(s) : patch) });
  changed();
}

function append(id: string, text: string) {
  update(id, (s) => {
    let next = s.text + text;
    if (next.length > MAX_CHARS) {
      const cut = next.indexOf('\n', next.length - MAX_CHARS);
      next = next.slice(cut >= 0 ? cut + 1 : next.length - MAX_CHARS);
    }
    return { text: next };
  });
}

async function onHeader(id: string, header: string, fingerprint?: string | null, expires?: number | null) {
  const s = streams.get(id);
  if (!s) return;
  try {
    if (fingerprint) {
      const { host, port } = hostPort(s.url);
      await verifyCert(port === 1965 ? host : `${host}:${port}`, fingerprint.toUpperCase(), expires ?? null, s.url);
    }
  } catch {
    update(id, { state: 'error', error: "The capsule's certificate changed. Open it normally to review." });
    return closeStream(id);
  }
  if (!header.startsWith('2')) {
    update(id, { header, state: 'error', error: header });
    return closeStream(id);
  }
  update(id, { header, state: 'live' });
}

let subscribed = false;
function listenNative() {
  if (subscribed || !GeminiSocket) return;
  subscribed = true;
  GeminiSocket.addListener('onStream', (e) => {
    if (e.header !== undefined) onHeader(e.id, e.header, e.certFingerprint, e.certExpires);
    if (e.text) append(e.id, e.text);
  });
}

/** Open `url` as a stream; returns its id. It stays open until closeStream or the server ends it. */
export function openStream(url: string, identity: ClientCert | null): string {
  const id = `s${++seq}`;
  streams.set(id, { id, url, header: null, text: '', state: 'connecting' });
  changed();
  const ended = (error?: unknown) => {
    cancels.delete(id);
    const s = streams.get(id);
    if (!s || s.state === 'error') return;
    if (error) log.info(`stream ${url} ended: ${String((error as any)?.message ?? error)}`);
    update(id, error ? { state: 'error', error: String((error as any)?.message ?? error) } : { state: 'closed' });
  };

  if (GeminiSocket) {
    listenNative();
    const { host, port } = hostPort(url);
    GeminiSocket.stream(host, port, url, TIMEOUT_MS, identity?.cert ?? null, identity?.key ?? null, id).then(
      () => ended(),
      ended,
    );
    cancels.set(id, () => GeminiSocket!.cancelStream(id));
    return id;
  }

  // Expo Go: the dev bridge pipes the stream through as a chunked HTTP response.
  // React Native's XMLHttpRequest hands over the text as it arrives (onprogress).
  const xhr = new XMLHttpRequest();
  let seen = 0;
  let head: string | null = null;
  const feed = () => {
    const all = xhr.responseText ?? '';
    let chunk = all.slice(seen);
    seen = all.length;
    if (head === null) {
      const nl = all.indexOf('\n');
      if (nl < 0 || xhr.status !== 200) return void (seen = 0); // wait for the whole first line
      head = all.slice(0, nl);
      chunk = all.slice(nl + 1);
      try {
        const info = JSON.parse(head);
        onHeader(id, info.header, info.certFingerprint, info.certExpires);
      } catch {
        update(id, { state: 'error', error: 'Unexpected reply from the dev bridge. Restart Metro.' });
      }
    }
    if (chunk) append(id, chunk);
  };
  xhr.onprogress = feed;
  xhr.onload = () => {
    if (xhr.status !== 200) {
      let message = `Dev bridge error ${xhr.status}. Restart Metro so it loads the new bridge.`;
      try {
        message = JSON.parse(xhr.responseText).error ?? message;
      } catch {}
      return ended(new Error(message));
    }
    feed();
    ended();
  };
  xhr.onerror = () => ended(new Error(`Can't reach dev bridge at ${proxyBase()}`));
  xhr.open('POST', `${proxyBase()}/stream`);
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.send(JSON.stringify({ url, ...identity }));
  cancels.set(id, () => xhr.abort());
  return id;
}

/** Adopt a live socket promoted from a normal request on idle timeout (no reconnect, no lost bytes). */
export function adoptStream(streamId: string, url: string, header: string, initialText: string): string {
  const id = streamId;
  streams.set(id, { id, url, header, text: initialText, state: 'live' });
  changed();
  const ended = (error?: unknown) => {
    cancels.delete(id);
    const s = streams.get(id);
    if (!s || s.state === 'error') return;
    if (error) log.info(`stream ${url} ended: ${String((error as any)?.message ?? error)}`);
    update(id, error ? { state: 'error', error: String((error as any)?.message ?? error) } : { state: 'closed' });
  };

  if (GeminiSocket) {
    listenNative();
    GeminiSocket.resumeStream(id).then(() => ended(), ended);
    cancels.set(id, () => GeminiSocket!.cancelStream(id));
    return id;
  }

  const xhr = new XMLHttpRequest();
  let seen = 0;
  const feed = () => {
    const all = xhr.responseText ?? '';
    const chunk = all.slice(seen);
    seen = all.length;
    if (chunk) append(id, chunk);
  };
  xhr.onprogress = feed;
  xhr.onload = () => {
    if (xhr.status !== 200) {
      let message = `Dev bridge error ${xhr.status}. Restart Metro so it loads the new bridge.`;
      try {
        message = JSON.parse(xhr.responseText).error ?? message;
      } catch {}
      return ended(new Error(message));
    }
    feed();
    ended();
  };
  xhr.onerror = () => ended(new Error(`Can't reach dev bridge at ${proxyBase()}`));
  xhr.open('POST', `${proxyBase()}/adopt`);
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.send(JSON.stringify({ id: streamId }));
  cancels.set(id, () => xhr.abort());
  return id;
}

/** Close a promoted socket that was never adopted (e.g. user stopped or navigated away). */
export function cancelPromotedStream(streamId: string) {
  if (GeminiSocket) return GeminiSocket.cancelStream(streamId);
  fetch(`${proxyBase()}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: streamId }),
  }).catch(() => {});
}

/** Disconnect. The text received so far stays readable. */
export function closeStream(id: string) {
  const cancel = cancels.get(id);
  cancels.delete(id);
  cancel?.();
  const s = streams.get(id);
  if (s && (s.state === 'live' || s.state === 'connecting')) update(id, { state: 'closed' });
}

/** Forget a stream entirely (its page is gone). */
export function dropStream(id: string) {
  closeStream(id);
  streams.delete(id);
}

export const streamOf = (id: string) => streams.get(id);
export const streamIds = () => [...streams.keys()];

/** Re-renders whenever any stream has news (batched). */
export function useStreamVersion(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
}
