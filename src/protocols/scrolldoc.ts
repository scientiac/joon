// Pure-JS reader for Scrolldoc packages (flat ZIP STORE archives containing index.scroll).
// Zero native or external dependencies so Expo Go and release builds behave identically.
import type { Line } from '../gemtext';
import { mimeFromUrl, sniffMime, dataUri } from '../media';
import { parse, resolve } from '../url';
import { parseScrolltext } from './scroll';
import { decodeBase64, encodeBase64 } from './wire';

export type ScrolldocArchive = {
  indexScroll: string;
  entries: Map<string, Uint8Array>;
};

export type ScrolldocResult =
  | { ok: true; archive: ScrolldocArchive }
  | { ok: false; reason: string };

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const MAX_EOCD_SEARCH = 65557; // 22-byte EOCD + max 65535-byte comment

function findEocd(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - MAX_EOCD_SEARCH);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) return i;
  }
  return -1;
}

/**
 * Parse a Scrolldoc ZIP archive (compression method 0 / STORE, flat root entries,
 * single `index.scroll` document).
 */
export function parseScrolldoc(input: Uint8Array | string): ScrolldocResult {
  const bytes = typeof input === 'string' ? decodeBase64(input) : input;
  if (bytes.length < 22) return { ok: false, reason: 'Archive is too short.' };

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(bytes, view);
  if (eocd < 0) return { ok: false, reason: 'Not a valid ZIP archive.' };

  const diskNum = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  if (diskNum !== 0 || cdDisk !== 0) {
    return { ok: false, reason: 'Multi-disk ZIP archives are not supported.' };
  }

  const entryCount = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (cdOffset + cdSize > bytes.length) {
    return { ok: false, reason: 'Corrupt ZIP central directory.' };
  }

  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, Uint8Array>();
  let pos = cdOffset;
  let scrollFiles = 0;

  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > bytes.length) return { ok: false, reason: 'Truncated ZIP directory entry.' };
    if (view.getUint32(pos, true) !== CD_SIG) return { ok: false, reason: 'Invalid ZIP directory entry.' };

    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);

    const nameStart = pos + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd + extraLen + commentLen > bytes.length) {
      return { ok: false, reason: 'Truncated ZIP entry metadata.' };
    }

    const name = decoder.decode(bytes.subarray(nameStart, nameEnd));
    pos = nameEnd + extraLen + commentLen;

    // Scrolldoc spec forbids subdirectories and path separators.
    if (!name || name.includes('/') || name.includes('\\') || name.includes('\0')) {
      return { ok: false, reason: `Invalid Scrolldoc entry name: ${name || '(empty)'}` };
    }
    if (method !== 0) {
      return { ok: false, reason: `Unsupported ZIP compression method (${method}) for ${name}.` };
    }
    if (compSize !== uncompSize) {
      return { ok: false, reason: `Mismatched entry size for ${name}.` };
    }
    if (name.toLowerCase().endsWith('.scroll')) {
      scrollFiles++;
      if (name !== 'index.scroll') {
        return { ok: false, reason: `Unexpected Scrolltext file in archive: ${name}` };
      }
    }

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== LFH_SIG) {
      return { ok: false, reason: `Invalid local file header for ${name}.` };
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) {
      return { ok: false, reason: `Truncated entry data for ${name}.` };
    }

    entries.set(name, bytes.subarray(dataStart, dataEnd));
  }

  const indexBytes = entries.get('index.scroll');
  if (!indexBytes || scrollFiles !== 1) {
    return { ok: false, reason: 'Scrolldoc is missing index.scroll.' };
  }

  return {
    ok: true,
    archive: {
      indexScroll: decoder.decode(indexBytes),
      entries,
    },
  };
}

/** True if `target` is a bare Scrolldoc archive filename (no scheme, slash, query, or hash). */
function isBareFilename(target: string): boolean {
  if (!target || target.startsWith('#') || target.startsWith('./') || target.startsWith('../')) return false;
  return !target.includes('/') && !target.includes('\\') && !target.includes(':') && !target.includes('?') && !target.includes('#');
}

function assetLineFor(
  name: string,
  bytes: Uint8Array,
  label: string,
  float?: 'left' | 'right',
): Line {
  const b64 = encodeBase64(bytes);
  const mime = sniffMime(b64, mimeFromUrl(name) ?? 'application/octet-stream');
  if (mime.startsWith('image/')) {
    return {
      kind: 'image',
      uri: dataUri(b64, mime),
      mime,
      base64: b64,
      alt: label || name,
      ...(float ? { float } : {}),
    };
  }
  if (mime.startsWith('audio/')) {
    return { kind: 'audio', url: name, mime, base64: b64 };
  }
  if (mime.startsWith('video/')) {
    return { kind: 'video', url: name, mime, base64: b64 };
  }
  return { kind: 'file', url: name, mime, base64: b64 };
}

/** Check whether a response MIME type or URL denotes a Scrolldoc package. */
export function isScrolldocMime(mime: string, url?: string): boolean {
  const clean = mime.split(';')[0].trim().toLowerCase();
  if (clean === 'application/scrolldoc+zip' || clean === 'application/zip+scrolldoc') return true;
  if (!url) return false;
  return (clean === '' || clean === 'application/octet-stream' || clean === 'application/zip') && /\.scrolldoc$/i.test(parse(url).path);
}

/**
 * Convert a parsed Scrolldoc archive into renderable `Line[]`, resolving bare filenames
 * from inside the archive and `./`/`../` paths against the Scrolldoc's requested URI.
 */
export function scrolldocLines(archive: ScrolldocArchive, pageUrl: string): Line[] {
  const parsed = parseScrolltext(archive.indexScroll);
  const out: Line[] = [];
  for (const line of parsed) {
    if (line.kind === 'image' && isBareFilename(line.uri)) {
      const entry = archive.entries.get(line.uri);
      if (entry) {
        out.push(assetLineFor(line.uri, entry, line.alt ?? line.uri, line.float));
      } else {
        out.push({ kind: 'text', text: `[Missing image: ${line.alt || line.uri}]` });
      }
      continue;
    }
    if (line.kind === 'link') {
      if (isBareFilename(line.url)) {
        const entry = archive.entries.get(line.url);
        if (entry) {
          out.push(assetLineFor(line.url, entry, line.label || line.url));
          continue;
        }
      }
      out.push({ ...line, href: resolve(line.url, pageUrl) });
      continue;
    }
    out.push(line);
  }
  return out;
}
