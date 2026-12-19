import { File, Paths } from 'expo-file-system';
import { parse } from './url';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
const AUDIO_EXT = /\.(mp3|ogg|oga|opus|wav|flac|m4a|aac)$/i;

export type MediaKind = 'image' | 'audio' | 'video';

const MEDIA_SCHEMES = new Set(['gemini', 'http', 'https']);

/** Guess from the link alone, so media links get their own UI before anything is fetched. */
export function mediaKindOf(url: string): MediaKind | null {
  const { scheme, path } = parse(url);
  if (scheme === 'gopher' || scheme === 'gophers') {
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
  return (scheme === 'gopher' || scheme === 'gophers') && '4569'.includes(path.charAt(1) || '-');
}
