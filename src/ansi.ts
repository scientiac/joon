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

const hex = (n: number) => n.toString(16).padStart(2, '0');

/** xterm 256-colour palette: 0–15 base, 16–231 colour cube, 232–255 greys. */
function color256(n: number, dark: boolean): string | undefined {
  if (n < 0 || n > 255) return undefined;
  if (n < 16) return BASE[dark ? 'dark' : 'light'][n];
  if (n < 232) {
    const i = n - 16;
    const level = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return `#${hex(level(Math.floor(i / 36)))}${hex(level(Math.floor(i / 6) % 6))}${hex(level(i % 6))}`;
  }
  const g = 8 + (n - 232) * 10;
  return `#${hex(g)}${hex(g)}${hex(g)}`;
}

// CSI sequences (ESC [ … final byte), OSC sequences (ESC ] … BEL/ST), and lone escapes.
const ESCAPES = /\x1b\[([0-9;:?]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export const hasAnsi = (s: string) => s.includes('\x1b');

/** Drop ANSI escape sequences, leaving the visible text. */
export const stripAnsi = (input: string) => (hasAnsi(input) ? input.replace(ESCAPES, '') : input);

/** Split text into styled spans. Non-colour escapes (cursor moves etc.) are dropped. */
export function parseAnsi(input: string, dark: boolean): AnsiSpan[] {
  const spans: AnsiSpan[] = [];
  let style: AnsiStyle = {};
  let last = 0;
  const push = (text: string) => {
    if (!text) return;
    const prev = spans[spans.length - 1];
    if (prev && prev.style === style) prev.text += text;
    else spans.push({ text, style });
  };

  for (const m of input.matchAll(ESCAPES)) {
    push(input.slice(last, m.index));
    last = m.index! + m[0].length;
    if (m[2] !== 'm') continue; // only SGR changes appearance
    style = applySgr(style, m[1], dark);
  }
  push(input.slice(last));
  return spans;
}

function applySgr(current: AnsiStyle, params: string, dark: boolean): AnsiStyle {
  const codes = (params === '' ? '0' : params).split(/[;:]/).map((p) => (p === '' ? 0 : Number(p)));
  const s: AnsiStyle = { ...current };
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    if (c === 0) Object.keys(s).forEach((k) => delete s[k as keyof AnsiStyle]);
    else if (c === 1) s.bold = true;
    else if (c === 2) s.dim = true;
    else if (c === 3) s.italic = true;
    else if (c === 4) s.underline = true;
    else if (c === 7) s.inverse = true;
    else if (c === 22) s.bold = s.dim = false;
    else if (c === 23) s.italic = false;
    else if (c === 24) s.underline = false;
    else if (c === 27) s.inverse = false;
    else if (c >= 30 && c <= 37) s.fg = color256(c - 30, dark);
    else if (c >= 90 && c <= 97) s.fg = color256(c - 90 + 8, dark);
    else if (c >= 40 && c <= 47) s.bg = color256(c - 40, dark);
    else if (c >= 100 && c <= 107) s.bg = color256(c - 100 + 8, dark);
    else if (c === 39) delete s.fg;
    else if (c === 49) delete s.bg;
    else if (c === 38 || c === 48) {
      const key = c === 38 ? 'fg' : 'bg';
      if (codes[i + 1] === 5) {
        s[key] = color256(codes[i + 2], dark);
        i += 2;
      } else if (codes[i + 1] === 2) {
        const [r, g, b] = codes.slice(i + 2, i + 5).map((v) => Math.max(0, Math.min(255, v || 0)));
        s[key] = `#${hex(r)}${hex(g)}${hex(b)}`;
        i += 4;
      }
    }
  }
  return s;
}
