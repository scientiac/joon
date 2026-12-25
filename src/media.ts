import { File, Paths } from 'expo-file-system';
import { parse } from './url';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|jxl)$/i;
const AUDIO_EXT = /\.(mp3|ogg|oga|opus|wav|flac|m4a|aac)$/i;

export type MediaKind = 'image' | 'audio' | 'video';

const MEDIA_SCHEMES = new Set(['gemini', 'scroll', 'spartan', 'nex', 'guppy', 'http', 'https']);

/** Guess from the link alone, so media links get their own UI before anything is fetched. */
export function mediaKindOf(url: string): MediaKind | null {
  const { scheme, path } = parse(url);
  if (scheme === 'gopher' || scheme === 'gophers' || scheme === 'gopher+') {
    // Gopher says what an item is in its type: g/I/p images, s sound, ; video.
    const type = path.charAt(1);
    if (type === 'g' || type === 'I' || type === 'p') return 'image';
    if (type === 's') return 'audio';
    if (type === ';') return 'video';
    return null;
  }
  if (!MEDIA_SCHEMES.has(scheme)) return null;
  if (IMAGE_EXT.test(path)) return 'image';
  if (AUDIO_EXT.test(path)) return 'audio';
  if (VIDEO_EXT.test(path)) return 'video';
  return null;
}

const MIME_FOR_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  jxl: 'image/jxl',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/opus',
  wav: 'audio/wav',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
};

/** Fallback MIME type from a URL's path extension when a server omits Content-Type. */
export function mimeFromUrl(url: string): string | null {
  const m = /\.([a-z0-9]+)$/i.exec(parse(url).path);
  return m ? (MIME_FOR_EXT[m[1].toLowerCase()] ?? null) : null;
}

const TEXT_MIME_FOR_EXT: Record<string, string> = {
  gmi: 'text/gemini',
  gemini: 'text/gemini',
  scroll: 'text/scroll',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
};

/** Text document MIME type inferred from the URL's final file extension. */
export function textMimeFromUrl(url: string): string | null {
  const m = /\.([a-z0-9]+)$/i.exec(parse(url).path);
  return m ? (TEXT_MIME_FOR_EXT[m[1].toLowerCase()] ?? null) : null;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_REV = new Int16Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) B64_REV[B64.charCodeAt(i)] = i;

function peekBytes(base64: string, maxChars = 64): Uint8Array {
  const slice = base64.slice(0, maxChars).replace(/\s+/g, '').replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((slice.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let at = 0;
  for (let i = 0; i < slice.length; i++) {
    const code = slice.charCodeAt(i);
    const d = code < 128 ? B64_REV[code] : -1;
    if (d < 0) continue;
    acc = (acc << 6) | d;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (at < out.length) out[at++] = (acc >> bits) & 255;
    }
  }
  return out.subarray(0, at);
}

const asciiAt = (bytes: Uint8Array, start: number, text: string) => {
  if (start + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[start + i] !== text.charCodeAt(i)) return false;
  return true;
};

/** Sniff common image, audio and video formats from the start of a base64 payload. */
export function sniffMime(base64: string, fallback: string): string {
  const b = peekBytes(base64);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (asciiAt(b, 0, 'GIF8')) return 'image/gif';
  if (b.length >= 12 && asciiAt(b, 0, 'RIFF') && asciiAt(b, 8, 'WEBP')) return 'image/webp';
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0x0a) return 'image/jxl';
  if (
    b.length >= 12 &&
    b[0] === 0x00 &&
    b[1] === 0x00 &&
    b[2] === 0x00 &&
    b[3] === 0x0c &&
    asciiAt(b, 4, 'JXL ') &&
    b[8] === 0x0d &&
    b[9] === 0x0a &&
    b[10] === 0x87 &&
    b[11] === 0x0a
  )
    return 'image/jxl';
  if (b.length >= 12 && asciiAt(b, 4, 'ftyp')) {
    if (asciiAt(b, 8, 'avif') || asciiAt(b, 8, 'avis')) return 'image/avif';
    if (asciiAt(b, 8, 'M4A ') || asciiAt(b, 8, 'M4B ')) return 'audio/mp4';
    if (
      asciiAt(b, 8, 'isom') ||
      asciiAt(b, 8, 'iso2') ||
      asciiAt(b, 8, 'mp41') ||
      asciiAt(b, 8, 'mp42') ||
      asciiAt(b, 8, 'avc1') ||
      asciiAt(b, 8, 'qt  ') ||
      asciiAt(b, 8, 'M4V ')
    )
      return 'video/mp4';
  }
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    return fallback.includes('matroska') ? 'video/x-matroska' : 'video/webm';
  }
  if (asciiAt(b, 0, 'ID3') || (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (asciiAt(b, 0, 'OggS')) return fallback.startsWith('video/') ? fallback : 'audio/ogg';
  if (asciiAt(b, 0, 'fLaC')) return 'audio/flac';
  if (b.length >= 12 && asciiAt(b, 0, 'RIFF') && asciiAt(b, 8, 'WAVE')) return 'audio/wav';
  return fallback;
}

const EXT_FOR: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/ogg': 'ogv',
};

let counter = 0;

/** Players want a file, not base64: drop the bytes in the cache and hand back its URI. */
export function cacheFile(base64: string, mime: string): string {
  const type = mime.split(';')[0].trim().toLowerCase();
  const ext = EXT_FOR[type] ?? type.split('/')[1]?.replace(/[^a-z0-9]/g, '') ?? 'bin';
  const file = new File(Paths.cache, `joon-${Date.now()}-${counter++}.${ext}`);
  file.writeSync(base64, { encoding: 'base64' });
  return file.uri;
}

export const dataUri = (base64: string, mime: string) => `data:${mime.split(';')[0].trim()};base64,${base64}`;

const VIDEO_EXT = /\.(mp4|m4v|webm|mkv|mov|ogv)$/i;

/** Links worth offering "Download" for: images, audio, video, and Gopher binary items. */
export function isDownloadable(url: string): boolean {
  if (mediaKindOf(url)) return true;
  const { scheme, path } = parse(url);
  return (scheme === 'gopher' || scheme === 'gophers' || scheme === 'gopher+') && '4569'.includes(path.charAt(1) || '-');
}
