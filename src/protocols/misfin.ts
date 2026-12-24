import type { ClientCert, GeminiResponse } from '../gemini';
import { verifyCert } from '../tofu';
import { parse } from '../url';
import { log } from '../log';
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
  const address = recipient.trim().replace(/^misfin:\/\//i, '');
  const at = address.lastIndexOf('@');
  if (at <= 0) throw new Error('Misfin recipient must be a mailbox, like name@runv.club.');
  const mailbox = address.slice(0, at);
  const hostWithPort = address.slice(at + 1);
  const parsedHost = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(hostWithPort);
  if (!mailbox || !parsedHost || /[\s\r\n/]/.test(address)) throw new Error('Enter a valid Misfin address.');
  const host = parsedHost[1].replace(/^\[|\]$/g, '');
  const port = Number(parsedHost[2] ?? 1958);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter a valid Misfin address.');
  // Misfin messages are UTF-8 Gemtext; LF separates their lines. CR is reserved
  // for the request's final CRLF, so normalize platform line endings to LF.
  const body = message.replace(/\r\n?/g, '\n');
  const url = `misfin://${address}`;
  const request = `${url} ${body}\r\n`;
  if (new TextEncoder().encode(request).length > 2048) throw new Error('Misfin message is too long (2048 bytes maximum).');
  log.info(`MISFIN -> ${mailbox}@${host}:${port} (client identity supplied)`);
  const reply = await tcpTls(host, port, request, identity);
  if (reply.certFingerprint) await verifyCert(`${host}:${port}`, reply.certFingerprint.toUpperCase(), reply.certExpires ?? null, url);
  const match = /^(\d{2})(?:\s+(.*))?/.exec(reply.text);
  if (!match) throw new Error('Malformed Misfin response.');
  const status = Number(match[1]);
  return { url, status, meta: match[2]?.trim() ?? '', body: '' };
}
