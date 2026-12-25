import type { GeminiResponse } from '../gemini';
import { mimeFromUrl, textMimeFromUrl } from '../media';
import { parse } from '../url';
import { decodeText, tcp } from './wire';

const TEXT_MIME = 'text/plain';

function hostPort(url: string) {
  const authority = parse(url).authority ?? '';
  const hostport = authority.slice(authority.lastIndexOf('@') + 1);
  const match = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(hostport);
  return { host: (match?.[1] ?? hostport).replace(/^\[|\]$/g, ''), port: match?.[2] ? Number(match[2]) : 1900 };
}

/** Nex sends a path over plaintext TCP and returns the selected document without headers. */
export async function fetchNex(url: string): Promise<GeminiResponse> {
  const p = parse(url);
  const { host, port } = hostPort(url);
  // Nex paths are the resource names themselves. Keep their encoded separators and send one line.
  const path = p.path || '/';
  const { base64 } = await tcp(host, port, `${path}\r\n`);
  const directory = !p.path || p.path.endsWith('/');
  const extensionMime = (textMimeFromUrl(url) ?? mimeFromUrl(url))?.toLowerCase();
  const mime = directory ? 'application/x-nex-directory' : extensionMime || TEXT_MIME;
  if (mime.startsWith('text/') || mime === 'application/json' || mime.endsWith('+json') || mime === 'application/x-nex-directory') {
    const charset = /charset=([^;\s]+)/i.exec(mime)?.[1] ?? 'utf-8';
    const body = decodeText(base64, charset);
    // Nex ends responses by closing TCP; a file's ordinary final newline is
    // content formatting, not a second blank row for the page renderer.
    return { url, status: 20, meta: mime, body: body.replace(/\r?\n$/, '') };
  }
  return { url, status: 20, meta: mime, body: '', bodyBase64: base64 };
}
