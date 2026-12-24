export type Line =
  | { kind: 'text'; text: string; gopher?: boolean }
  | { kind: 'link'; url: string; label: string; href?: string; gopher?: boolean; input?: boolean }
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'list'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'pre'; text: string; alt: string; gopher?: boolean }
  // Not gemtext: produced by the app for non-text responses.
  | { kind: 'notice'; text: string } // e.g. "Saved copy · 2 h ago"
  | { kind: 'welcome' } // the built-in new-tab page
  | { kind: 'image'; uri: string }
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
      out.push({ kind: 'link', url, label: rest.join(' ') || url });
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
