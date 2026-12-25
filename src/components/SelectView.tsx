import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useRef, type ComponentRef, type ReactNode } from 'react';
import { findNodeHandle, ScrollView, StyleSheet, Text, TextInput, type ViewStyle } from 'react-native';
import GeminiSocket from '../../modules/gemini-socket';
import { hasAnsi, parseAnsi, stripAnsi } from '../ansi';
import { MONO, MONO_BOLD } from '../fonts';
import type { Line } from '../gemtext';
import { inlinePlainText } from '../inline';
import { useBarOverride, type Theme } from '../theme';
import { EmojiText, emojiTextLength } from './m3';

/**
 * Select-text mode: the whole page as ONE selectable native text input (keyboard
 * suppressed), so Android's selection can run across paragraphs, headings, lists,
 * links and preformatted text, pre-selects the long-pressed line, and exits cleanly
 * as soon as the user copies or cuts.
 */
export function SelectView({
  lines,
  t,
  initialY,
  initialLine,
  contentStyle,
  onDone,
}: {
  lines: Line[];
  t: Theme;
  initialY: number;
  initialLine?: number;
  contentStyle: ViewStyle;
  onDone: () => void;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  // A different surface (the navigator's tint) says "you're in a mode", edge to edge.
  useBarOverride(t.chrome, t.dark);
  const placed = useRef(false);
  const selected = useRef(false);
  const appliedFocus = useRef(false);
  const { spans, range } = useMemo(() => toSpans(lines, t, initialLine), [lines, t, initialLine]);

  // Any copy or cut puts new data on the clipboard: return straight to rendered mode.
  useEffect(() => {
    const sub = Clipboard.addClipboardListener(onDone);
    return () => sub.remove();
  }, [onDone]);

  // Pre-select the long-pressed line once scrolled into place, without summoning the
  // keyboard. On Android, programmatic setSelection() alone paints a highlight with NO
  // drag handles and NO Copy/Paste/Share toolbar, so only pre-select when the native
  // helper is available (release builds). In Expo Go, leave the page ready for a clean
  // native long-press instead of showing a dead highlight.
  const applyInitialSelection = () => {
    if (selected.current || !range || !GeminiSocket?.showSelectionHandles) return;
    const tag = findNodeHandle(input.current);
    if (!tag) return;
    selected.current = true;
    appliedFocus.current = true;
    input.current?.focus();
    GeminiSocket.showSelectionHandles(tag, range.start, range.end);
  };
  useEffect(() => {
    if (!range || !GeminiSocket?.showSelectionHandles) return;
    // Fallback if content height never reaches initialY (e.g. shorter layout after reflow).
    const timer = setTimeout(() => {
      if (!placed.current) {
        placed.current = true;
        if (initialY) scroll.current?.scrollTo({ y: initialY, animated: false });
      }
      applyInitialSelection();
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range]);

  return (
    <ScrollView
      ref={scroll}
      style={{ backgroundColor: t.chrome }}
      contentContainerStyle={[styles.content, contentStyle]}
      keyboardShouldPersistTaps="handled"
      // The input is as tall as the page: focusing it for the native selection handles
      // would otherwise make Android scroll this view to reveal it, landing at the end.
      scrollsChildToFocus={false}
      // Land where the page was (the layout matches closely, so this is very near).
      onContentSizeChange={(_, h) => {
        if (!placed.current && (!initialY || h >= initialY)) {
          placed.current = true;
          if (initialY) scroll.current?.scrollTo({ y: initialY, animated: false });
          requestAnimationFrame(applyInitialSelection);
        }
      }}
    >
      <TextInput
        ref={input}
        multiline
        scrollEnabled={false}
        showSoftInputOnFocus={false}
        // Keep Android's cursor controller enabled (caretHidden disables selection
        // handles too); a transparent cursor keeps the idle caret hidden instead.
        cursorColor="transparent"
        selectionHandleColor={t.accent}
        disableFullscreenUI
        selectionColor={t.accentSoft}
        textAlignVertical="top"
        onFocus={() => {
          if (!range || appliedFocus.current || !GeminiSocket?.showSelectionHandles) return;
          const tag = findNodeHandle(input.current);
          if (!tag) return;
          appliedFocus.current = true;
          GeminiSocket.showSelectionHandles(tag, range.start, range.end);
        }}
        style={[styles.input, { color: t.fg, fontSize: 16 * t.scale, lineHeight: 24 * t.scale }]}
      >
        {spans}
      </TextInput>
    </ScrollView>
  );
}

const HEADINGS = {
  1: [28, 36, '400'],
  2: [22, 28, '500'],
  3: [18, 24, '500'],
  4: [16, 22, '600'],
  5: [14, 20, '600'],
} as const;

function toSpans(
  lines: Line[],
  t: Theme,
  targetLine?: number,
): { spans: ReactNode[]; range: { start: number; end: number } | null } {
  const s = t.scale;
  const mono = t.monochromeEmoji;
  const len = (text: string) => emojiTextLength(text, mono);
  const out: ReactNode[] = [];
  let cursor = 0;
  let range: { start: number; end: number } | null = null;
  const mark = (lineIndex: number, start: number, text: string) => {
    const end = start + len(text);
    if (lineIndex === targetLine && text.trim().length > 0 && end > start) range = { start, end };
    return end;
  };
  lines.forEach((line, i) => {
    switch (line.kind) {
      case 'heading': {
        const [size, lh, weight] = HEADINGS[line.level];
        const prefix = i > 0 ? '\n' : '';
        const text = line.fmt ? inlinePlainText(line.text, line.fmt) : line.text;
        out.push(
          <Text
            key={i}
            style={{
              fontSize: size * s,
              lineHeight: lh * s,
              fontWeight: weight,
              color: line.level === 3 ? t.accent : line.level === 5 ? t.muted : t.fg,
            }}
          >
            {prefix}
            <EmojiText text={text} monochrome={mono} />
            {'\n'}
          </Text>,
        );
        cursor = mark(i, cursor + prefix.length, text) + 1;
        break;
      }
      case 'text': {
        const raw = hasAnsi(line.text) ? plainAnsi(line.text) : line.text;
        const body = line.fmt && !hasAnsi(line.text) ? inlinePlainText(raw, line.fmt) : raw;
        out.push(
          <Text key={i}>
            <EmojiText text={body} monochrome={mono} />
            {'\n'}
          </Text>,
        );
        cursor = mark(i, cursor, body) + 1;
        break;
      }
      case 'list': {
        const text = line.fmt ? inlinePlainText(line.text, line.fmt) : line.text;
        const indent = line.depth ? '  '.repeat(line.depth) : '';
        const bullet =
          line.checked === true ? '☑  ' : line.checked === false ? '☐  ' : line.marker ? `${line.marker}  ` : '•  ';
        out.push(
          <Text key={i}>
            <Text style={{ color: t.accent }}>{`${indent}${bullet}`}</Text>
            <EmojiText text={text} monochrome={mono} />
            {'\n'}
          </Text>,
        );
        cursor = mark(i, cursor + indent.length + bullet.length, text) + 1;
        break;
      }
      case 'quote': {
        const text = line.fmt ? inlinePlainText(line.text, line.fmt) : line.text;
        out.push(
          <Text key={i} style={{ color: t.muted, fontStyle: 'italic' }}>
            <EmojiText text={text} monochrome={mono} />
            {'\n'}
          </Text>,
        );
        cursor = mark(i, cursor, text) + 1;
        break;
      }
      case 'link': {
        // the label only: a capsule that wrote link text meant that text
        const label = hasAnsi(line.label) ? stripAnsi(line.label) : line.label;
        out.push(
          <Text key={i}>
            <Text style={{ color: t.accent, fontWeight: '500' }}>
              {hasAnsi(line.label) ? ansiSpans(line.label, t) : <EmojiText text={line.label} monochrome={mono} />}
            </Text>
            {'\n'}
          </Text>,
        );
        cursor = mark(i, cursor, label) + 1;
        break;
      }
      case 'pre': {
        const plain = hasAnsi(line.text) ? plainAnsi(line.text) : line.text;
        const fontSize = 14 * s;
        out.push(
          <Text key={i} style={{ fontFamily: MONO, fontSize, lineHeight: Math.floor(fontSize * 1.31) }}>
            {'\n'}
            {hasAnsi(line.text) ? ansiSpans(line.text, t) : <EmojiText text={line.text} monochrome={mono} />}
            {'\n\n'}
          </Text>,
        );
        cursor = mark(i, cursor + 1, plain) + 2;
        break;
      }
      case 'table': {
        const text = [line.headers, ...line.rows]
          .map((row) => row.map((c) => inlinePlainText(c, line.fmt)).join('  |  '))
          .join('\n');
        out.push(
          <Text key={i} style={{ fontFamily: MONO, fontSize: 13 * s, lineHeight: 19 * s }}>
            {text}
            {'\n'}
          </Text>,
        );
        cursor = mark(i, cursor, text) + 1;
        break;
      }
      case 'hr':
        out.push(<Text key={i}>{'\n'}</Text>);
        cursor += 1;
        break;
      case 'image':
      case 'audio':
      case 'file': {
        const label = `[${line.kind}]`;
        out.push(
          <Text key={i} style={{ color: t.muted }}>
            {label}
            {'\n'}
          </Text>,
        );
        cursor += label.length + 1;
        break;
      }
      default:
        break; // notice, welcome: not page content
    }
  });
  return { spans: out, range };
}

const plainAnsi = stripAnsi;

function ansiSpans(text: string, t: Theme): ReactNode[] {
  return parseAnsi(text, t.dark).map((span, i) => (
    <Text
      key={i}
      style={{
        color: span.style.fg,
        backgroundColor: span.style.bg,
        fontFamily: span.style.bold ? MONO_BOLD : undefined,
      }}
    >
      <EmojiText text={span.text} monochrome={t.monochromeEmoji} />
    </Text>
  ));
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20 },
  input: { padding: 0, margin: 0, backgroundColor: 'transparent' },
});
