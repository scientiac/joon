import { bridgePost, TIMEOUT_MS } from '../gemini';
import GeminiSocket from '../../modules/gemini-socket';

export type TcpReply = { text: string; base64: string };

export async function tcp(host: string, port: number, payload: string): Promise<TcpReply> {
  if (GeminiSocket) return GeminiSocket.tcp(host, port, payload, TIMEOUT_MS);
  const { res, text } = await bridgePost('/tcp', { host, port, payload });
  const json = JSON.parse(text);
  if (!res.ok || json.error) throw new Error(json.error ?? `Bridge error ${res.status}`);
  return json;
}

export async function tcpTls(host: string, port: number, payload: string, identity?: { cert: string; key: string } | null) {
  if (GeminiSocket) return GeminiSocket.tcpTls(host, port, payload, TIMEOUT_MS, identity?.cert ?? null, identity?.key ?? null);
  const { res, text } = await bridgePost('/tls', { host, port, payload, cert: identity?.cert, key: identity?.key });
  const json = JSON.parse(text);
  if (!res.ok || json.error) throw new Error(json.error ?? `Bridge error ${res.status}`);
  return json as TcpReply & { certFingerprint?: string | null; certExpires?: number | null };
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const REVERSE = new Int16Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) REVERSE[ALPHABET.charCodeAt(i)] = i;

export function decodeBase64(value: string): Uint8Array {
  const clean = value.replace(/\s/g, '').replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let at = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const digit = code < REVERSE.length ? REVERSE[code] : -1;
    if (digit < 0) continue;
    acc = (acc << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (at < out.length) out[at++] = (acc >> bits) & 255;
    }
  }
  return out.subarray(0, at);
}

export function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1] : 0;
    const c = hasC ? bytes[i + 2] : 0;
    out += ALPHABET[a >> 2];
    out += ALPHABET[((a & 3) << 4) | (b >> 4)];
    out += hasB ? ALPHABET[((b & 15) << 2) | (c >> 6)] : '=';
    out += hasC ? ALPHABET[c & 63] : '=';
  }
  return out;
}

/** Split an ASCII protocol header from binary-safe base64 transport bytes. */
export function splitHeader(base64: string): { header: string; bodyBase64: string } {
  const bytes = decodeBase64(base64);
  let end = -1;
  for (let i = 1; i < bytes.length; i++) {
    if (bytes[i - 1] === 13 && bytes[i] === 10) {
      end = i + 1;
      break;
    }
  }
  if (end < 0) throw new Error('Malformed response: no header line.');
  const header = new TextDecoder('utf-8').decode(bytes.subarray(0, end - 2));
  return { header, bodyBase64: encodeBase64(bytes.subarray(end)) };
}

export function decodeText(base64: string, charset = 'utf-8'): string {
  const bytes = decodeBase64(base64);
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}
