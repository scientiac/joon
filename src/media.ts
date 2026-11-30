import { File, Paths } from 'expo-file-system';
import { parse } from './url';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
const AUDIO_EXT = /\.(mp3|ogg|oga|opus|wav|flac|m4a|aac)$/i;

export type MediaKind = 'image' | 'audio' | 'video';

/** Guess from the link alone, so media links get their own UI before anything is fetched. */
export function mediaKindOf(url: string): MediaKind | null {
  if (url.startsWith('gopher://')) {
    // Gopher says what an item is in its type: g/I/p images, s sound.
    const type = parse(url).path.charAt(1);
    if (type === 'g' || type === 'I' || type === 'p') return 'image';
    if (type === 's') return 'audio';
    if (type === ';') return 'video';
    return null;
  }
  if (!url.startsWith('gemini://')) return null;
  const path = parse(url).path;
  if (IMAGE_EXT.test(path)) return 'image';
  if (AUDIO_EXT.test(path)) return 'audio';
  if (VIDEO_EXT.test(path)) return 'video';
  return null;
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
  return url.startsWith('gopher://') && '4569'.includes(parse(url).path.charAt(1) || '-');
}
