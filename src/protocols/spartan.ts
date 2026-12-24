import type { GeminiResponse } from '../gemini';
import { parse, resolve } from '../url';
import { decodeText, splitHeader, tcp } from './wire';

const MAX_REDIRECTS = 5;

function hostPort(url: string) {
  const authority = parse(url).authority ?? '';
  const hostport = authority.slice(authority.lastIndexOf('@') + 1);
  const match = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(hostport);
  return { host: (match?.[1] ?? hostport).replace(/^\[|\]$/g, ''), port: match?.[2] ? Number(match[2]) : 300 };
}

/** Spartan uses a plaintext TCP request line and maps its one-digit statuses to Gemini's page model. */
export async function fetchSpartan(input: string): Promise<GeminiResponse> {
  let url = input;
  const redirects: string[] = [];
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const p = parse(url);
    const { host, port } = hostPort(url);
    const path = p.path || '/';
    const query = p.query === null ? '' : decodeURIComponentSafe(p.query);
    const payload = `${host} ${path} ${new TextEncoder().encode(query).length}\r\n${query}`;
    const reply = await tcp(host, port, payload);
    const { header, bodyBase64 } = splitHeader(reply.base64);
    const match = /^(\d)(?:\s+(.*))?$/.exec(header);
    if (!match) throw new Error('Malformed Spartan response.');
    const code = Number(match[1]);
    const meta = match[2] ?? '';
    if (code === 3) {
      if (i === MAX_REDIRECTS) return { url, status: 40, meta: 'Too many redirects', body: '' };
      url = resolve(meta, url);
      redirects.push(url);
      continue;
    }
    if (code === 2) {
      const mime = meta.split(';')[0].trim().toLowerCase() || 'text/gemini';
      const charset = /charset=([^;\s]+)/i.exec(meta)?.[1]?.replace(/["']/g, '') ?? 'utf-8';
      const textual = mime.startsWith('text/') || mime === 'application/json' || mime.endsWith('+json');
      return {
        url,
        status: 20,
        meta: mime,
        body: textual ? decodeText(bodyBase64, charset) : '',
        bodyBase64: textual ? null : bodyBase64,
        redirects: redirects.length ? redirects : undefined,
      };
    }
    return {
      url,
      status: code === 4 ? 50 : code === 5 ? 40 : 50,
      meta: meta || (code === 4 ? 'Client error' : code === 5 ? 'Server error' : 'Unknown Spartan status'),
      body: '',
      redirects: redirects.length ? redirects : undefined,
    };
  }
  return { url, status: 40, meta: 'Too many redirects', body: '' };
}

function decodeURIComponentSafe(value: string) {
  try {
    return decodeURIComponent(value.replace(/\+/g, '%2B'));
  } catch {
    return value;
  }
}
