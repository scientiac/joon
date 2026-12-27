import { Platform } from 'react-native';
import { parse } from './url';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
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
  avi: 'video/x-msvideo',
  wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv',
  '3gp': 'video/3gpp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  mid: 'audio/midi',
  midi: 'audio/midi',
  pdf: 'application/pdf',
  ps: 'application/postscript',
  epub: 'application/epub+zip',
  djvu: 'image/vnd.djvu',
  zip: 'application/zip',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  tar: 'application/x-tar',
  bz2: 'application/x-bzip2',
  xz: 'application/x-xz',
  zst: 'application/zstd',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  wasm: 'application/wasm',
  exe: 'application/vnd.microsoft.portable-executable',
  msi: 'application/x-msdownload',
  apk: 'application/vnd.android.package-archive',
  deb: 'application/vnd.debian.binary-package',
  rpm: 'application/x-rpm',
  dmg: 'application/x-apple-diskimage',
  iso: 'application/x-iso9660-image',
  bin: 'application/octet-stream',
  img: 'application/octet-stream',
  scrolldoc: 'application/scrolldoc+zip',
  scrollmap: 'text/scrollmenu',
  scrollmenu: 'text/scrollmenu',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  json: 'application/json',
  xml: 'application/xml',
  rss: 'application/rss+xml',
  atom: 'application/atom+xml',
  rdf: 'application/rdf+xml',
  sqlite: 'application/vnd.sqlite3',
  db: 'application/octet-stream',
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
  scrollmap: 'text/scrollmenu',
  scrollmenu: 'text/scrollmenu',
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

/**
 * Peek at the start of a base64 payload to tell binary files apart from text.
 * ESC (0x1b) is allowed so ANSI-coloured pages still count as text.
 */
export function isBinaryBase64(base64: string): boolean {
  const b = peekBytes(base64, 1368); // ~1024 decoded bytes
  if (!b.length) return false;
  let ctrl = 0;
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (c === 0) return true;
    if (c < 0x09 || (c >= 0x0e && c <= 0x1a) || (c >= 0x1c && c <= 0x1f)) ctrl++;
  }
  return ctrl / b.length > 0.1;
}

/** Sniff common image, audio, video and binary container formats from a base64 payload. */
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
  if (asciiAt(b, 0, 'MThd')) return 'audio/midi';
  if (asciiAt(b, 0, '%PDF-')) return 'application/pdf';
  if (
    b.length >= 4 &&
    b[0] === 0x50 &&
    b[1] === 0x4b &&
    ((b[2] === 0x03 && b[3] === 0x04) || (b[2] === 0x05 && b[3] === 0x06) || (b[2] === 0x07 && b[3] === 0x08))
  ) {
    return fallback && fallback !== 'application/octet-stream' && !fallback.startsWith('text/')
      ? fallback
      : 'application/zip';
  }
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return 'application/gzip';
  if (asciiAt(b, 0, 'BZh')) return 'application/x-bzip2';
  if (b.length >= 6 && b[0] === 0xfd && asciiAt(b, 1, '7zXZ') && b[5] === 0x00) return 'application/x-xz';
  if (b.length >= 6 && asciiAt(b, 0, '7z') && b[2] === 0xbc && b[3] === 0xaf && b[4] === 0x27 && b[5] === 0x1c)
    return 'application/x-7z-compressed';
  if (asciiAt(b, 0, 'Rar!')) return 'application/vnd.rar';
  if (b.length >= 4 && b[0] === 0x00 && asciiAt(b, 1, 'asm')) return 'application/wasm';
  if (b.length >= 4 && b[0] === 0x7f && asciiAt(b, 1, 'ELF')) return 'application/x-elf';
  if (asciiAt(b, 0, 'SQLite format 3\0')) return 'application/vnd.sqlite3';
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
  if (Platform.OS === 'web') return dataUri(base64, type);
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const file = new File(Paths.cache, `joon-${Date.now()}-${counter++}.${ext}`);
  file.writeSync(base64, { encoding: 'base64' });
  return file.uri;
}

export const dataUri = (base64: string, mime: string) => `data:${mime.split(';')[0].trim()};base64,${base64}`;

const VIDEO_EXT = /\.(mp4|m4v|mkv|mov|ogv)$/i;

const DOWNLOAD_SCHEMES = new Set([
  'gemini',
  'gopher',
  'gopher+',
  'gophers',
  'finger',
  'spartan',
  'nex',
  'guppy',
  'scroll',
]);

/** Offer "Download" for media links and any browsable smolweb link regardless of extension. */
export function isDownloadable(url: string): boolean {
  if (mediaKindOf(url)) return true;
  const { scheme } = parse(url);
  return DOWNLOAD_SCHEMES.has(scheme);
}
