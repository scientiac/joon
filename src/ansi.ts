// ANSI escape codes (SGR colours and styles) as used by capsules like astrobotany
// for coloured ASCII art. Pure, so it can be tested in Node.

export type AnsiStyle = {
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
};
export type AnsiSpan = { text: string; style: AnsiStyle };

const EMPTY_STYLE: AnsiStyle = Object.freeze({});
export const isEmptyAnsiStyle = (style: AnsiStyle): boolean => style === EMPTY_STYLE || (
  !style.fg && !style.bg && !style.bold && !style.dim && !style.italic && !style.underline && !style.inverse
);

/** The 16 base colours. Tuned per theme so they read on light and dark pages. */
const BASE = {
  dark: [
    '#3b3b3b',
    '#f2777a',
    '#99cc99',
    '#ffcc66',
    '#6699cc',
    '#cc99cc',
    '#66cccc',
    '#d3d0c8',
    '#747369',
    '#ff8a8d',
    '#b5e0b5',
    '#ffe08a',
    '#8ab4f8',
    '#e2b5e2',
    '#8ee0e0',
    '#ffffff',
  ],
  light: [
    '#1f1f1f',
    '#c4161c',
    '#2e7d32',
    '#9a6700',
    '#1a5fb4',
    '#8e3a9d',
    '#00838f',
    '#5f5f5f',
    '#6b6b6b',
    '#e0242b',
    '#3fa046',
    '#b98200',
    '#2a7de1',
    '#ad4fbf',
    '#0aa3b0',
    '#8a8a8a',
  ],
};

const HEX_LUT = Array.from({ length: 256 }, (_, n) => n.toString(16).padStart(2, '0'));
const hex = (n: number) => HEX_LUT[n & 255];

/** xterm 256-colour palette: 0–15 base, 16–231 colour cube, 232–255 greys. */
const CUBE_LEVELS = [0, 95, 135, 175, 215, 255];
const COLOR256_DARK: string[] = Array.from({ length: 256 }, (_, n) => {
  if (n < 16) return BASE.dark[n];
  if (n < 232) {
    const i = n - 16;
    return `#${hex(CUBE_LEVELS[Math.floor(i / 36)])}${hex(CUBE_LEVELS[Math.floor(i / 6) % 6])}${hex(CUBE_LEVELS[i % 6])}`;
  }
  const g = 8 + (n - 232) * 10;
  return `#${hex(g)}${hex(g)}${hex(g)}`;
});
const COLOR256_LIGHT: string[] = Array.from({ length: 256 }, (_, n) =>
  n < 16 ? BASE.light[n] : COLOR256_DARK[n],
);

function color256(n: number, dark: boolean): string | undefined {
  if (n < 0 || n > 255) return undefined;
  return dark ? COLOR256_DARK[n] : COLOR256_LIGHT[n];
}

// CSI sequences (ESC [ … final byte), OSC sequences (ESC ] … BEL/ST), and lone escapes.
const ESCAPES = /\x1b\[([0-9;:?]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
const WHITESPACE_ONLY = /^[ \t]+$/;

// Per-parse canonical style cache keeps identical styles referentially equal so
// redundant SGR sequences (common in 256/truecolor ANSI art) collapse losslessly.
type MutableStyle = {
  fg?: string;
  bg?: string;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
};

function makeInterner() {
  const pool = new Map<string, AnsiStyle>();
  return (s: MutableStyle): AnsiStyle => {
    const flags =
      (s.bold ? 1 : 0) |
      (s.dim ? 2 : 0) |
      (s.italic ? 4 : 0) |
      (s.underline ? 8 : 0) |
      (s.inverse ? 16 : 0);
    if (!s.fg && !s.bg && flags === 0) return EMPTY_STYLE;
    const key = `${s.fg ?? ''}|${s.bg ?? ''}|${flags}`;
    let hit = pool.get(key);
    if (!hit) {
      const obj: AnsiStyle = {};
      if (s.fg) obj.fg = s.fg;
      if (s.bg) obj.bg = s.bg;
      if (s.bold) obj.bold = true;
      if (s.dim) obj.dim = true;
      if (s.italic) obj.italic = true;
      if (s.underline) obj.underline = true;
      if (s.inverse) obj.inverse = true;
      hit = obj;
      pool.set(key, hit);
    }
    return hit;
  };
}

/** True when a whitespace-only run looks identical under `a` and `b` (same bg/underline/inverse). */
function sameSpaceAppearance(a: AnsiStyle, b: AnsiStyle): boolean {
  if (a.inverse || b.inverse) return a === b;
  return a.bg === b.bg && a.underline === b.underline;
}

function appendSpan(spans: AnsiSpan[], text: string, style: AnsiStyle) {
  if (!text) return;
  const prev = spans[spans.length - 1];
  if (prev) {
    if (prev.style === style) {
      prev.text += text;
      return;
    }
    if (WHITESPACE_ONLY.test(text) && sameSpaceAppearance(prev.style, style)) {
      prev.text += text;
      return;
    }
    if (WHITESPACE_ONLY.test(prev.text) && sameSpaceAppearance(prev.style, style)) {
      prev.text += text;
      prev.style = style;
      return;
    }
  }
  spans.push({ text, style });
}

export const hasAnsi = (s: string) => s.includes('\x1b');

/** Drop ANSI escape sequences, leaving the visible text. */
export const stripAnsi = (input: string) => (hasAnsi(input) ? input.replace(ESCAPES, '') : input);

/** Split text into styled spans. Non-colour escapes (cursor moves etc.) are dropped. */
export function parseAnsi(input: string, dark: boolean): AnsiSpan[] {
  const spans: AnsiSpan[] = [];
  const state: MutableStyle = { bold: false, dim: false, italic: false, underline: false, inverse: false };
  const intern = makeInterner();
  let style: AnsiStyle = EMPTY_STYLE;
  let last = 0;

  ESCAPES.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ESCAPES.exec(input)) !== null) {
    if (m.index > last) appendSpan(spans, input.slice(last, m.index), style);
    last = m.index + m[0].length;
    if (m[2] !== 'm') continue; // only SGR changes appearance
    applySgrInPlace(state, m[1], dark);
    style = intern(state);
  }
  if (last < input.length) appendSpan(spans, input.slice(last), style);
  return spans;
}

export type ParsedAnsiBlock = {
  lines: AnsiSpan[][];
  maxCols: number; // max visible line length in UTF-16 code units (safe width estimate for monospace)
  spanCount: number;
};

const ANSI_CACHE_MAX = 16;
const ANSI_CACHE_MAX_LEN = 512 * 1024;
const ansiBlockCacheDark = new Map<string, ParsedAnsiBlock>();
const ansiBlockCacheLight = new Map<string, ParsedAnsiBlock>();

/**
 * Split multi-line ANSI text into per-line span arrays while carrying active SGR
 * state across newlines, with a small LRU cache so scrolling or remounting avoids
 * re-parsing the same block. Keeps each rendered `<Text>` to a single line so
 * Android's StaticLayout stays O(line spans) instead of O(lines × total spans).
 */
export function parseAnsiBlock(input: string, dark: boolean): ParsedAnsiBlock {
  const cache = dark ? ansiBlockCacheDark : ansiBlockCacheLight;
  const cacheable = input.length <= ANSI_CACHE_MAX_LEN;
  if (cacheable) {
    const hit = cache.get(input);
    if (hit) {
      // Refresh LRU order.
      cache.delete(input);
      cache.set(input, hit);
      return hit;
    }
  }

  const lines: AnsiSpan[][] = [];
  let cur: AnsiSpan[] = [];
  const state: MutableStyle = { bold: false, dim: false, italic: false, underline: false, inverse: false };
  const intern = makeInterner();
  let style: AnsiStyle = EMPTY_STYLE;
  let last = 0;

  const pushChunk = (chunk: string) => {
    if (!chunk) return;
    let start = 0;
    let nl = chunk.indexOf('\n');
    while (nl !== -1) {
      if (nl > start) appendSpan(cur, chunk.slice(start, nl), style);
      lines.push(cur);
      cur = [];
      start = nl + 1;
      nl = chunk.indexOf('\n', start);
    }
    if (start < chunk.length) appendSpan(cur, chunk.slice(start), style);
  };

  ESCAPES.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ESCAPES.exec(input)) !== null) {
    if (m.index > last) pushChunk(input.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[2] !== 'm') continue;
    applySgrInPlace(state, m[1], dark);
    style = intern(state);
  }
  if (last < input.length) pushChunk(input.slice(last));
  lines.push(cur);

  let maxCols = 0;
  let spanCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i];
    spanCount += row.length;
    let cols = 0;
    for (let j = 0; j < row.length; j++) cols += row[j].text.length;
    if (cols > maxCols) maxCols = cols;
  }

  const result: ParsedAnsiBlock = { lines, maxCols, spanCount };
  if (cacheable) {
    if (cache.size >= ANSI_CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(input, result);
  }
  return result;
}

export function parseAnsiLines(input: string, dark: boolean): AnsiSpan[][] {
  return parseAnsiBlock(input, dark).lines;
}

// Reused scratch array avoids allocating split/map arrays on every SGR sequence.
const sgrCodes: number[] = [];

function parseSgrCodes(params: string): number {
  sgrCodes.length = 0;
  if (params === '') {
    sgrCodes.push(0);
    return 1;
  }
  let val = 0;
  let hasDigit = false;
  for (let i = 0; i < params.length; i++) {
    const ch = params.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      val = val * 10 + (ch - 48);
      hasDigit = true;
    } else if (ch === 59 || ch === 58) {
      sgrCodes.push(hasDigit ? val : 0);
      val = 0;
      hasDigit = false;
    } else {
      // Ignore stray private-mode bytes such as `?`.
      sgrCodes.push(Number.NaN);
      val = 0;
      hasDigit = false;
    }
  }
  sgrCodes.push(hasDigit ? val : 0);
  return sgrCodes.length;
}

function applySgrInPlace(s: MutableStyle, params: string, dark: boolean): void {
  const len = parseSgrCodes(params);
  for (let i = 0; i < len; i++) {
    const c = sgrCodes[i];
    if (c === 0) {
      s.fg = undefined;
      s.bg = undefined;
      s.bold = false;
      s.dim = false;
      s.italic = false;
      s.underline = false;
      s.inverse = false;
    } else if (c === 1) s.bold = true;
    else if (c === 2) s.dim = true;
    else if (c === 3) s.italic = true;
    else if (c === 4) s.underline = true;
    else if (c === 7) s.inverse = true;
    else if (c === 22) {
      s.bold = false;
      s.dim = false;
    } else if (c === 23) s.italic = false;
    else if (c === 24) s.underline = false;
    else if (c === 27) s.inverse = false;
    else if (c >= 30 && c <= 37) s.fg = color256(c - 30, dark);
    else if (c >= 90 && c <= 97) s.fg = color256(c - 90 + 8, dark);
    else if (c >= 40 && c <= 47) s.bg = color256(c - 40, dark);
    else if (c >= 100 && c <= 107) s.bg = color256(c - 100 + 8, dark);
    else if (c === 39) s.fg = undefined;
    else if (c === 49) s.bg = undefined;
    else if (c === 38 || c === 48) {
      const isFg = c === 38;
      if (sgrCodes[i + 1] === 5) {
        if (i + 2 < len) {
          const col = color256(sgrCodes[i + 2], dark);
          if (isFg) s.fg = col;
          else s.bg = col;
          i += 2;
        } else {
          break;
        }
      } else if (sgrCodes[i + 1] === 2) {
        if (i + 4 < len) {
          const r = Math.max(0, Math.min(255, sgrCodes[i + 2] || 0));
          const g = Math.max(0, Math.min(255, sgrCodes[i + 3] || 0));
          const b = Math.max(0, Math.min(255, sgrCodes[i + 4] || 0));
          const col = `#${hex(r)}${hex(g)}${hex(b)}`;
          if (isFg) s.fg = col;
          else s.bg = col;
          i += 4;
        } else {
          break;
        }
      }
    }
  }
}
