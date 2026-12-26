import { inlinePlainText, type TextFormat } from './inline';

export type Line =
  | { kind: 'text'; text: string; gopher?: boolean; fmt?: TextFormat; subtitle?: boolean }
  | { kind: 'link'; url: string; label: string; href?: string; gopher?: boolean; input?: boolean; meta?: string; desc?: string }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5; text: string; fmt?: TextFormat; anchor?: string }
  | { kind: 'list'; text: string; depth?: number; marker?: string; checked?: boolean; fmt?: TextFormat }
  | { kind: 'quote'; text: string; depth?: number; fmt?: TextFormat }
  | { kind: 'pre'; text: string; alt: string; gopher?: boolean }
  | { kind: 'table'; headers: string[]; rows: string[][]; align?: ('left' | 'center' | 'right')[]; fmt?: TextFormat }
  | { kind: 'hr' }
  // Not gemtext: produced by the app for non-text responses.
  | { kind: 'notice'; text: string } // e.g. "Saved copy · 2 h ago"
  | { kind: 'welcome' } // the built-in new-tab page
  | { kind: 'image'; uri: string; url?: string; mime?: string; base64?: string; alt?: string; float?: 'left' | 'right' }
  | { kind: 'audio'; url: string; mime: string; base64: string }
  | { kind: 'video'; url: string; mime: string; base64: string }
  | { kind: 'file'; url: string; mime: string; base64: string };

/** Parse text/gemini into typed lines. */
export function parseGemtext(src: string, options: { spartanPrompts?: boolean; trimFinalNewline?: boolean } = {}): Line[] {
  const out: Line[] = [];
  let pre: string[] | null = null;
  let alt = '';
  const normalized = src.replace(/\r\n/g, '\n');
  const content = options.trimFinalNewline ? normalized.replace(/\n$/, '') : normalized;
  if (options.trimFinalNewline && content === '') return out;
  for (const line of content.split('\n')) {
    if (line.startsWith('```')) {
      if (pre) {
        out.push({ kind: 'pre', text: pre.join('\n'), alt });
        pre = null;
      } else {
        pre = [];
        alt = line.slice(3).trim();
      }
      continue;
    }
    if (pre) pre.push(line);
    else if (options.spartanPrompts && line.startsWith('=:')) {
      const [url, ...rest] = line.slice(2).trim().split(/\s+/);
      if (url) out.push({ kind: 'link', url, label: rest.join(' ') || 'Enter a response', input: true });
      else out.push({ kind: 'text', text: line });
    } else if (line.startsWith('=>')) {
      const [url, ...rest] = line.slice(2).trim().split(/\s+/);
      if (url) out.push({ kind: 'link', url, label: rest.join(' ') || url });
      else out.push({ kind: 'text', text: line });
    } else if (line.startsWith('###')) out.push({ kind: 'heading', level: 3, text: line.slice(3).trim() });
    else if (line.startsWith('##')) out.push({ kind: 'heading', level: 2, text: line.slice(2).trim() });
    else if (line.startsWith('#')) out.push({ kind: 'heading', level: 1, text: line.slice(1).trim() });
    else if (line.startsWith('* ')) out.push({ kind: 'list', text: line.slice(2) });
    else if (line.startsWith('>')) out.push({ kind: 'quote', text: line.slice(1).trim() });
    else out.push({ kind: 'text', text: line });
  }
  if (pre) out.push({ kind: 'pre', text: pre.join('\n'), alt });
  return out;
}

/** Split a GFM table row into cells, ignoring escaped pipes (`\|`) and pipes inside code spans. */
function splitTableRow(row: string): string[] {
  let s = row.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '\\' && s[i + 1] === '`') {
      cur += '\\`';
      i++;
      continue;
    }
    if (ch === '`') {
      let j = i;
      while (j < s.length && s[j] === '`') j++;
      const len = j - i;
      let close = -1;
      for (let k = j; k < s.length; k++) {
        if (s[k] === '`') {
          let m = k;
          while (m < s.length && s[m] === '`') m++;
          if (m - k === len) {
            close = m;
            break;
          }
          k = m - 1;
        }
      }
      if (close > 0) {
        cur += s.slice(i, close);
        i = close - 1;
        continue;
      }
      cur += s.slice(i, j);
      i = j - 1;
      continue;
    }
    if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableDelimiter(line: string): ('left' | 'center' | 'right')[] | null {
  if (!line.includes('|') && !/^:?-{3,}:?$/.test(line.trim())) return null;
  const cells = splitTableRow(line);
  if (!cells.length) return null;
  const aligns: ('left' | 'center' | 'right')[] = [];
  for (const c of cells) {
    if (!/^:?-+:?$/.test(c)) return null;
    if (c.startsWith(':') && c.endsWith(':')) aligns.push('center');
    else if (c.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

const isHr = (line: string) => {
  const s = line.trim();
  return /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(s);
};

/** Parse CommonMark + GFM Markdown into typed lines (tables, code, headings, lists, tasks, quotes, links, inline). */
export function parseMarkdown(src: string): Line[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  // Collect reference-style link definitions: [id]: url "optional title"
  const refs = new Map<string, string>();
  const bodyLines: string[] = [];
  let scanFence: string | null = null;
  for (const line of lines) {
    const f = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (scanFence && f[1][0] === scanFence[0] && f[1].length >= scanFence.length) scanFence = null;
      else if (!scanFence) scanFence = f[1];
      bodyLines.push(line);
      continue;
    }
    if (!scanFence) {
      const def = /^[ ]{0,3}\[([^\]]+)\]:[ \t]+<?([^\s>]+)>?(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/.exec(line);
      if (def) {
        refs.set(def[1].trim().toLowerCase(), def[2]);
        continue;
      }
    }
    bodyLines.push(line);
  }
  const resolveRefLinks = (s: string) =>
    refs.size === 0
      ? s
      : s.replace(/(!?)\[([^\]]+)\]\[([^\]]*)\]/g, (all, img, label, id) => {
          const target = refs.get((id || label).trim().toLowerCase());
          return target ? `${img}[${label}](${target})` : all;
        });

  const out: Line[] = [];
  let fence: string | null = null;
  let pre: string[] | null = null;
  let alt = '';
  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i];
    const f = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (f) {
      if (pre && fence && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) {
        out.push({ kind: 'pre', text: pre.join('\n'), alt });
        pre = null;
        fence = null;
      } else if (!pre) {
        pre = [];
        fence = f[1];
        alt = f[2].trim();
      } else {
        pre.push(line);
      }
      continue;
    }
    if (pre) {
      pre.push(line);
      continue;
    }

    // Indented code block (4 spaces or leading tab).
    if (/^(?: {4}|\t)/.test(line) && (i === 0 || bodyLines[i - 1].trim() === '')) {
      const code: string[] = [];
      while (i < bodyLines.length && (/^(?: {4}|\t)/.test(bodyLines[i]) || bodyLines[i].trim() === '')) {
        code.push(bodyLines[i].replace(/^(?: {4}|\t)/, ''));
        i++;
      }
      while (code.length && code[code.length - 1] === '') code.pop();
      out.push({ kind: 'pre', text: code.join('\n'), alt: '' });
      i--;
      continue;
    }

    // GFM table: header row + delimiter row + 0 or more body rows.
    const next = bodyLines[i + 1];
    if (line.includes('|') && next !== undefined) {
      const align = parseTableDelimiter(next);
      if (align) {
        const headers = splitTableRow(resolveRefLinks(line));
        const colCount = Math.max(headers.length, align.length);
        const pad = (cells: string[]) =>
          Array.from({ length: colCount }, (_, idx) => cells[idx] ?? '');
        const rows: string[][] = [];
        i += 2;
        while (i < bodyLines.length && bodyLines[i].trim() !== '' && bodyLines[i].includes('|')) {
          rows.push(pad(splitTableRow(resolveRefLinks(bodyLines[i]))));
          i++;
        }
        i--;
        out.push({
          kind: 'table',
          headers: pad(headers),
          rows,
          align: Array.from({ length: colCount }, (_, idx) => align[idx] ?? 'left'),
          fmt: 'md',
        });
        continue;
      }
    }

    // Setext heading: non-empty line followed by === or ---.
    if (line.trim() && !isHr(line) && next !== undefined) {
      if (/^[ ]{0,3}=+([ \t]*)$/.test(next)) {
        out.push({ kind: 'heading', level: 1, text: resolveRefLinks(line.trim()), fmt: 'md' });
        i++;
        continue;
      }
      if (/^[ ]{0,3}-+([ \t]*)$/.test(next)) {
        out.push({ kind: 'heading', level: 2, text: resolveRefLinks(line.trim()), fmt: 'md' });
        i++;
        continue;
      }
    }

    if (isHr(line)) {
      out.push({ kind: 'hr' });
      continue;
    }

    const heading = /^[ ]{0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length, 5) as 1 | 2 | 3 | 4 | 5;
      out.push({ kind: 'heading', level, text: resolveRefLinks((heading[2] ?? '').trim()), fmt: 'md' });
      continue;
    }

    const resolved = resolveRefLinks(line);
    const standalone = /^!?\[([^\]]*)\]\(<?([^)\s>]+)>?(?:[ \t]+(?:"[^"]*"|'[^']*'))?\)[ \t]*$/.exec(resolved.trim());
    if (standalone) {
      const [, rawLabel, url] = standalone;
      const label = rawLabel ? inlinePlainText(rawLabel, 'md') : url;
      out.push({ kind: 'link', url, label });
      continue;
    }

    const quote = /^[ ]{0,3}((?:>[ \t]?)+)(.*)$/.exec(resolved);
    if (quote) {
      const depth = (quote[1].match(/>/g) ?? ['>']).length;
      out.push({ kind: 'quote', text: quote[2].trim(), depth, fmt: 'md' });
      continue;
    }

    const task = /^([ \t]*)[-*+][ \t]+\[([ xX])\][ \t]+(.*)$/.exec(resolved);
    if (task) {
      const depth = Math.floor(task[1].replace(/\t/g, '  ').length / 2);
      out.push({ kind: 'list', text: task[3], depth, checked: task[2].toLowerCase() === 'x', fmt: 'md' });
      continue;
    }

    const bullet = /^([ \t]*)[-*+][ \t]+(.*)$/.exec(resolved);
    if (bullet) {
      const depth = Math.floor(bullet[1].replace(/\t/g, '  ').length / 2);
      out.push({ kind: 'list', text: bullet[2], depth, fmt: 'md' });
      continue;
    }

    const ordered = /^([ \t]*)(\d{1,9}[.)])[ \t]+(.*)$/.exec(resolved);
    if (ordered) {
      const depth = Math.floor(ordered[1].replace(/\t/g, '  ').length / 2);
      out.push({ kind: 'list', text: ordered[3], depth, marker: ordered[2], fmt: 'md' });
      continue;
    }

    out.push({ kind: 'text', text: resolved, fmt: 'md' });
  }
  if (pre) out.push({ kind: 'pre', text: pre.join('\n'), alt });
  return out;
}
