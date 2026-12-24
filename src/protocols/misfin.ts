import type { ClientCert, GeminiResponse } from '../gemini';
import { verifyCert } from '../tofu';
import { parse } from '../url';
import { tcpTls } from './wire';

export type MisfinTarget = { url: string; recipient: string; message: string };

export function parseMisfinTarget(url: string): MisfinTarget {
  const p = parse(url);
  if (p.scheme !== 'misfin') throw new Error('That is not a Misfin address.');
  const recipient = p.authority ?? p.path.replace(/^\/+/, '');
  if (!recipient.includes('@')) throw new Error('Misfin address must include a mailbox and host.');
  let message = '';
  try { message = p.query ? decodeURIComponent(p.query.replace(/\+/g, '%20')) : ''; } catch { message = p.query ?? ''; }
  return { url, recipient, message };
}

export async function sendMisfin(
  recipient: string,
  message: string,
  identity: ClientCert,
): Promise<GeminiResponse> {
  const at = recipient.lastIndexOf('@');
  const mailbox = recipient.slice(0, at);
  const hostWithPort = recipient.slice(at + 1);
  const parsedHost = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(hostWithPort);
  if (!mailbox || !parsedHost || /[\s\r\n]/.test(recipient)) throw new Error('Enter a valid Misfin address.');
  const host = parsedHost[1].replace(/^\[|\]$/g, '');
  if (/[\r\n]/.test(message)) throw new Error('Misfin messages must fit on one line.');
  const url = `misfin://${recipient}`;
  const request = `${url} ${message}\r\n`;
  if (new TextEncoder().encode(request).length > 2048) throw new Error('Misfin message is too long (2048 bytes maximum).');
  const authority = parse(url).authority ?? '';
  const port = Number(parsedHost[2] ?? 1958);
  const reply = await tcpTls(host, port, request, identity);
  if (reply.certFingerprint) await verifyCert(`${host}:${port}`, reply.certFingerprint.toUpperCase(), reply.certExpires ?? null, url);
  const match = /^(\d{2})(?:\s+(.*))?/.exec(reply.text);
  if (!match) throw new Error('Malformed Misfin response.');
  const status = Number(match[1]);
  return { url, status, meta: match[2]?.trim() ?? '', body: '' };
}
