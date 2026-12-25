// Turn transport errors and Gemini failure statuses into short, human messages.
import { displayUrl, parse } from './url';

export type Problem = { title: string; detail?: string; retry: boolean };

/** Message for links or addresses whose protocol Joon doesn't speak. */
export function unsupportedProtocol(url: string): Problem {
  const scheme = parse(url).scheme;
  return {
    title: scheme ? `Can't open ${scheme}://` : 'Unsupported protocol',
    detail: 'Joon supports Gemini, Titan, Gopher, Gopher+, Gophers, Finger, Spartan, Nex, Guppy, Scroll and Misfin.',
    retry: false,
  };
}

/** Network/TLS failures (bridge in Expo Go, or the native socket). */
export function describeError(error: unknown, url: string): Problem {
  const host = displayUrl(url).host;
  const msg = String((error as any)?.message ?? error);
  if (/ENOTFOUND|EAI_AGAIN|Unable to resolve host|UnknownHost|No address associated/i.test(msg))
    return { title: `Can't find ${host}`, detail: "The address doesn't exist or its DNS is down.", retry: true };
  if (/ECONNREFUSED|Connection refused|failed to connect/i.test(msg))
    return { title: `${host} isn't answering`, detail: 'The server refused the connection.', retry: true };
  if (/timed? ?out|ETIMEDOUT/i.test(msg)) return { title: `${host} took too long`, retry: true };
  if (/ENETUNREACH|Network is unreachable|Can't reach dev bridge/i.test(msg))
    return {
      title: "You're offline",
      detail: msg.includes('dev bridge') ? 'Metro (the dev bridge) is unreachable.' : undefined,
      retry: true,
    };
  if (/SSL|TLS|handshake|certificate/i.test(msg)) return { title: `Secure connection to ${host} failed`, retry: true };
  if (/Unsupported scheme/i.test(msg)) return unsupportedProtocol(url);
  if (/redirect loop/i.test(msg)) return { title: 'Redirect loop', retry: false };
  if (/another host/i.test(msg))
    return { title: 'Redirect blocked', detail: msg.replace(/^Dev bridge: /, ''), retry: false };
  if (/another scheme/i.test(msg))
    return { title: 'Redirect blocked', detail: msg.replace(/^Dev bridge: /, ''), retry: false };
  if (/redirect/i.test(msg)) return { title: 'Too many redirects', retry: false };
  return { title: `Couldn't load ${host}`, detail: msg.replace(/^Dev bridge: /, ''), retry: true };
}

const STATUS: Record<number, string> = {
  40: 'Temporary failure',
  41: 'Server unavailable',
  42: 'Script error',
  43: 'Proxy error',
  44: 'Slow down',
  50: 'Permanent failure',
  51: 'Not found',
  52: 'Gone',
  53: 'Proxy request refused',
  59: 'Bad request',
};

/** Gemini 4x/5x responses. Only temporary (4x) failures are worth retrying. */
export function describeStatus(status: number, meta: string): Problem {
  const title = STATUS[status] ?? STATUS[Math.floor(status / 10) * 10] ?? `Error ${status}`;
  const detail =
    status === 44 && /^\d+$/.test(meta)
      ? `Try again in ${meta} seconds.`
      : meta && meta.trim().toLowerCase() !== title.toLowerCase()
        ? meta
        : undefined; // don't repeat the title
  return { title, detail, retry: status < 50 };
}
