import type { GeminiResponse } from '../gemini';
import GeminiSocket from '../../modules/gemini-socket';
import { bridgePost, TIMEOUT_MS } from '../gemini';
import { parse, resolve } from '../url';
import { decodeText } from './wire';

const MAX_REDIRECTS = 5;
const MAX_REQUEST_BYTES = 2048;

function hostPort(url: string) {
  const authority = parse(url).authority ?? '';
  const hostport = authority.slice(authority.lastIndexOf('@') + 1);
  const match = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(hostport);
  return { host: (match?.[1] ?? hostport).replace(/^\[|\]$/g, ''), port: match?.[2] ? Number(match[2]) : 6775 };
}

async function request(url: string): Promise<{ header: string; bodyBase64: string }> {
  const { host, port } = hostPort(url);
  if (new TextEncoder().encode(`${url}\r\n`).length > MAX_REQUEST_BYTES)
    throw new Error('Guppy request is too long.');
  if (GeminiSocket) return GeminiSocket.guppy(host, port, url, TIMEOUT_MS);
  const { res, text } = await bridgePost('/guppy', { host, port, url, timeoutMs: TIMEOUT_MS });
  const json = JSON.parse(text);
  if (!res.ok || json.error) throw new Error(json.error ?? `Bridge error ${res.status}`);
  return json;
}

export async function fetchGuppy(input: string): Promise<GeminiResponse> {
  let url = input;
  const redirects: string[] = [];
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const { header, bodyBase64 } = await request(url);
    const prompt = /^1(?:\s+(.*))?$/.exec(header);
    if (prompt) return { url, status: 10, meta: prompt[1] || 'Enter a response', body: '' };
    const redirect = /^3(?:\s+(.*))?$/.exec(header);
    if (redirect) {
      if (!redirect[1]) return { url, status: 59, meta: 'Empty Guppy redirect', body: '' };
      if (i === MAX_REDIRECTS) return { url, status: 40, meta: 'Too many redirects', body: '' };
      url = resolve(redirect[1], url);
      redirects.push(url);
      continue;
    }
    const error = /^4(?:\s+(.*))?$/.exec(header);
    if (error) return { url, status: 50, meta: error[1] || 'Guppy request failed', body: '' };
    const success = /^\d+\s+(.+)$/.exec(header);
    if (!success) throw new Error('Malformed Guppy response.');
    const meta = success[1].trim();
    const mime = meta.split(';')[0].trim().toLowerCase() || 'text/plain';
    const textual = mime.startsWith('text/') || mime === 'application/json' || mime.endsWith('+json');
    const charset = /charset=([^;\s]+)/i.exec(meta)?.[1]?.replace(/["']/g, '') ?? 'utf-8';
    return {
      url,
      status: 20,
      meta: mime,
      body: textual ? decodeText(bodyBase64, charset) : '',
      bodyBase64: textual ? null : bodyBase64,
      redirects: redirects.length ? redirects : undefined,
    };
  }
  return { url, status: 40, meta: 'Too many redirects', body: '' };
}
