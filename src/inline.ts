// Lightweight inline formatter for Markdown (CommonMark + GFM) and Scrolltext.
// Pure and dependency-free so GemView, SelectView and find-in-page share one parser.

export type TextFormat = 'md' | 'scroll';

export type InlineSpan =
  | { kind: 'text'; text: string; bold?: boolean; italic?: boolean; strike?: boolean }
  | { kind: 'code'; text: string }
  | { kind: 'link'; label: string; url: string; bold?: boolean; italic?: boolean; strike?: boolean };

type Style = { bold?: boolean; italic?: boolean; strike?: boolean };

function pushText(out: InlineSpan[], text: string, style: Style) {
  if (!text) return;
  const prev = out[out.length - 1];
  if (
    prev &&
    prev.kind === 'text' &&
    Boolean(prev.bold) === Boolean(style.bold) &&
    Boolean(prev.italic) === Boolean(style.italic) &&
    Boolean(prev.strike) === Boolean(style.strike)
  ) {
    prev.text += text;
    return;
  }
  out.push({
    kind: 'text',
    text,
    ...(style.bold ? { bold: true } : {}),
    ...(style.italic ? { italic: true } : {}),
    ...(style.strike ? { strike: true } : {}),
  });
}

function findCodeClose(src: string, start: number, tickLen: number): number {
  let i = start;
  while (i < src.length) {
    if (src[i] === '`') {
      let j = i;
      while (j < src.length && src[j] === '`') j++;
      if (j - i === tickLen) return i;
      i = j;
      continue;
    }
    i++;
  }
  return -1;
}

function normalizeCodeSpan(raw: string): string {
  const flat = raw.replace(/\n/g, ' ');
  if (flat.length >= 2 && flat.startsWith(' ') && flat.endsWith(' ') && /[^ ]/.test(flat)) {
    return flat.slice(1, -1);
  }
  return flat;
}

/** Find closing `]` matching `[` at `start`, skipping escaped brackets and code spans. */
function findBracketClose(src: string, start: number): number {
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\' && i + 1 < src.length) {
      i++;
      continue;
    }
    if (ch === '`') {
      let j = i;
      while (j < src.length && src[j] === '`') j++;
      const close = findCodeClose(src, j, j - i);
      i = close >= 0 ? close + (j - i) - 1 : j - 1;
      continue;
    }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Parse `(url "optional title")` starting right after `[label]` (at `(`). */
function parseLinkDest(src: string, openParen: number): { url: string; end: number } | null {
  if (src[openParen] !== '(') return null;
  let i = openParen + 1;
  while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  if (i >= src.length) return null;
  let url = '';
  if (src[i] === '<') {
    const close = src.indexOf('>', i + 1);
    if (close < 0) return null;
    url = src.slice(i + 1, close);
    i = close + 1;
  } else {
    let depth = 0;
    const start = i;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '\\' && i + 1 < src.length) {
        i += 2;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') {
        if (depth === 0) break;
        depth--;
      } else if (ch === ' ' || ch === '\t') {
        break;
      }
      i++;
    }
    url = src.slice(start, i).replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1');
  }
  while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  // Skip optional "title", 'title', or (title).
  if (i < src.length && (src[i] === '"' || src[i] === "'" || src[i] === '(')) {
    const endCh = src[i] === '(' ? ')' : src[i];
    i++;
    while (i < src.length && src[i] !== endCh) {
      if (src[i] === '\\' && i + 1 < src.length) i += 2;
      else i++;
    }
    if (i >= src.length) return null;
    i++;
    while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i++;
  }
  if (src[i] !== ')') return null;
  return { url, end: i + 1 };
}

function isWordChar(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z0-9]/.test(ch);
}

function findCloseDelim(src: string, from: number, delim: string, disallowIntraword = false): number {
  for (let i = from; i <= src.length - delim.length; i++) {
    if (src[i] === '\\' && i + 1 < src.length) {
      i++;
      continue;
    }
    if (src[i] === '`') {
      let j = i;
      while (j < src.length && src[j] === '`') j++;
      const close = findCodeClose(src, j, j - i);
      i = close >= 0 ? close + (j - i) - 1 : j - 1;
      continue;
    }
    if (src.startsWith(delim, i)) {
      const prev = src[i - 1];
      const next = src[i + delim.length];
      if (!prev || /\s/.test(prev)) continue;
      if (disallowIntraword && isWordChar(next)) continue;
      // Don't match `**` when looking for `*` inside `**`.
      if (delim.length === 1 && next === delim) continue;
      if (delim.length === 1 && prev === delim) continue;
      return i;
    }
  }
  return -1;
}

function parseMdRange(src: string, style: Style, out: InlineSpan[]) {
  let i = 0;
  while (i < src.length) {
    const ch = src[i];

    // Backslash escape for ASCII punctuation.
    if (ch === '\\' && i + 1 < src.length && /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(src[i + 1])) {
      pushText(out, src[i + 1], style);
      i += 2;
      continue;
    }

    // Inline code span (CommonMark matching backtick runs).
    if (ch === '`') {
      let j = i;
      while (j < src.length && src[j] === '`') j++;
      const tickLen = j - i;
      const close = findCodeClose(src, j, tickLen);
      if (close >= 0) {
        out.push({ kind: 'code', text: normalizeCodeSpan(src.slice(j, close)) });
        i = close + tickLen;
        continue;
      }
      pushText(out, src.slice(i, j), style);
      i = j;
      continue;
    }

    // Autolinks: <https://...>, <gemini://...>, <scroll://...>, <mailto:...>
    if (ch === '<') {
      const auto = /^<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/.exec(src.slice(i));
      if (auto) {
        out.push({ kind: 'link', label: auto[1], url: auto[1], ...style });
        i += auto[0].length;
        continue;
      }
    }

    // Inline links [label](url) and inline images ![alt](url).
    const isImg = ch === '!' && src[i + 1] === '[';
    if (isImg || ch === '[') {
      const open = isImg ? i + 1 : i;
      const close = findBracketClose(src, open);
      if (close >= 0 && src[close + 1] === '(') {
        const dest = parseLinkDest(src, close + 1);
        if (dest) {
          const rawLabel = src.slice(open + 1, close);
          const label = rawLabel ? inlinePlainText(rawLabel, 'md') : dest.url;
          out.push({ kind: 'link', label, url: dest.url, ...style });
          i = dest.end;
          continue;
        }
      }
    }

    // Strikethrough: ~~text~~
    if (ch === '~' && src[i + 1] === '~') {
      const next = src[i + 2];
      if (next && !/\s/.test(next)) {
        const close = findCloseDelim(src, i + 2, '~~');
        if (close > i + 2) {
          parseMdRange(src.slice(i + 2, close), { ...style, strike: true }, out);
          i = close + 2;
          continue;
        }
      }
    }

    // Emphasis / Strong: ***, ___, **, __, *, _
    if (ch === '*' || ch === '_') {
      const intraword = ch === '_';
      const prev = src[i - 1];
      let matched = false;
      if (!(intraword && isWordChar(prev))) {
        for (const len of [3, 2, 1] as const) {
          const delim = ch.repeat(len);
          if (!src.startsWith(delim, i)) continue;
          const after = src[i + len];
          if (!after || /\s/.test(after) || after === ch) continue;
          const close = findCloseDelim(src, i + len, delim, intraword);
          if (close > i + len) {
            const nextStyle: Style = {
              ...style,
              ...(len === 3 ? { bold: true, italic: true } : len === 2 ? { bold: true } : { italic: true }),
            };
            parseMdRange(src.slice(i + len, close), nextStyle, out);
            i = close + len;
            matched = true;
            break;
          }
        }
        if (matched) continue;
      }
      // Unmatched delimiter falls through to literal text.
      let j = i;
      while (j < src.length && src[j] === ch) j++;
      pushText(out, src.slice(i, j), style);
      i = j;
      continue;
    }

    pushText(out, ch, style);
    i++;
  }
}

function isScrollWhitespace(ch: string | undefined): boolean {
  return ch === undefined || ch === '\u200B' || /\s/.test(ch);
}

function isScrollSymbol(ch: string | undefined): boolean {
  return !!ch && /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(ch);
}

function findScrollCodeClose(src: string, start: number, tickLen: number): number {
  let i = start;
  while (i < src.length) {
    if (tickLen === 1 && src[i] === '\\' && src[i + 1] === '`') {
      i += 2;
      continue;
    }
    if (src[i] === '`') {
      let j = i;
      while (j < src.length && src[j] === '`') j++;
      if (j - i === tickLen) return i;
      i = j;
      continue;
    }
    i++;
  }
  return -1;
}

function unescapeScrollCode(raw: string): string {
  return raw.replace(/\\`/g, '`');
}

/**
 * Scrolltext inline syntax: `*strong*`, `_emphasis_`, `` `code` ``.
 * Per the Scrolltext spec:
 * - Toggles must touch a non-whitespace character (incl. U+200B) that is not the same toggle.
 * - A toggle between two punctuation/symbol characters is not a toggle (for `*` and `_`).
 * - Backslash escapes only `*`, `_`, and `` ` ``.
 * - Inline code matches equal-length backtick runs (so `` `` `x` `` `` escapes backticks,
 *   and symbols like `` `=>`. `` or `` (`*x*`) `` work cleanly). Inside code, `*` and `_` are literal.
 * - Unclosed toggles fall through as literal text.
 */
function parseScrollRange(src: string, out: InlineSpan[]) {
  let bold = false;
  let italic = false;
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    if (ch === '\\' && i + 1 < src.length && /[*_`]/.test(src[i + 1])) {
      pushText(out, src[i + 1], { bold, italic });
      i += 2;
      continue;
    }

    // Inline code spans: match equal-length backtick runs (no symbol rejection so
    // `=>`. or (`*bold*`) parse cleanly, and `` `inside` `` preserves inner backticks).
    if (ch === '`') {
      let j = i;
      while (j < src.length && src[j] === '`') j++;
      const tickLen = j - i;
      const close = findScrollCodeClose(src, j, tickLen);
      if (close > j) {
        const raw = src.slice(j, close);
        const text = tickLen === 1 ? unescapeScrollCode(raw) : normalizeCodeSpan(raw);
        out.push({ kind: 'code', text });
        i = close + tickLen;
        continue;
      }
      pushText(out, src.slice(i, j), { bold, italic });
      i = j;
      continue;
    }

    if (ch === '*' || ch === '_') {
      const prev = src[i - 1];
      const next = src[i + 1];
      const good = (c: string | undefined) => !isScrollWhitespace(c) && c !== ch;
      const bothSymbols = isScrollSymbol(prev) && isScrollSymbol(next);
      if (!bothSymbols && (good(prev) || good(next))) {
        if (ch === '*') bold = !bold;
        else italic = !italic;
        i++;
        continue;
      }
    }

    pushText(out, ch, { bold, italic });
    i++;
  }
}

export function parseInline(src: string, fmt?: TextFormat): InlineSpan[] {
  if (!fmt || !src) return [{ kind: 'text', text: src }];
  const out: InlineSpan[] = [];
  if (fmt === 'md') parseMdRange(src, {}, out);
  else parseScrollRange(src, out);
  return out;
}

export function inlinePlainText(src: string, fmt?: TextFormat): string {
  if (!fmt) return src;
  return parseInline(src, fmt)
    .map((s) => (s.kind === 'link' ? s.label : s.text))
    .join('');
}
