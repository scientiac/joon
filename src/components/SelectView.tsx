import { useMemo, useRef, type ComponentRef, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, type ViewStyle } from 'react-native';
import { hasAnsi, parseAnsi } from '../ansi';
import { MONO, MONO_BOLD } from '../fonts';
import type { Line } from '../gemtext';
import { useBarOverride, type Theme } from '../theme';
import { EmojiText } from './m3';

/**
 * Select-text mode: the whole page as ONE selectable native text view, so Android's
 * selection can run across paragraphs, headings, lists, links and preformatted text.
 * (The normal page renders each line separately for speed, and Android can't select
 * across separate text views.) Same type scale and colours as the page, so switching
 * is barely visible.
 */
export function SelectView({
  lines,
  t,
  initialY,
  contentStyle,
}: {
  lines: Line[];
  t: Theme;
  initialY: number;
  contentStyle: ViewStyle;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // A different surface (the navigator's tint) says "you're in a mode", edge to edge.
  useBarOverride(t.chrome, t.dark);
  const placed = useRef(false);
  const spans = useMemo(() => toSpans(lines, t), [lines, t]);
  return (
    <ScrollView
      ref={scroll}
      style={{ backgroundColor: t.chrome }}
      contentContainerStyle={[styles.content, contentStyle]}
      // Land where the page was (the layout matches closely, so this is very near).
      onContentSizeChange={(_, h) => {
        if (placed.current || !initialY || h < initialY) return;
        placed.current = true;
        scroll.current?.scrollTo({ y: initialY, animated: false });
      }}
    >
      <Text selectable style={{ color: t.fg, fontSize: 16 * t.scale, lineHeight: 24 * t.scale }}>
        {spans}
      </Text>
    </ScrollView>
  );
}

const HEADINGS = { 1: [28, 36, '400'], 2: [22, 28, '500'], 3: [16, 24, '500'] } as const;

function toSpans(lines: Line[], t: Theme): ReactNode[] {
  const s = t.scale;
  const out: ReactNode[] = [];
  lines.forEach((line, i) => {
    switch (line.kind) {
      case 'heading': {
        const [size, lh, weight] = HEADINGS[line.level];
        out.push(
          <Text
            key={i}
            style={{
              fontSize: size * s,
              lineHeight: lh * s,
              fontWeight: weight,
              color: line.level === 3 ? t.accent : t.fg,
            }}
          >
            {i > 0 ? '\n' : ''}
            <EmojiText text={line.text} monochrome={t.monochromeEmoji} />
            {'\n'}
          </Text>,
        );
        break;
      }
      case 'text':
        out.push(
          <Text key={i}>
            <EmojiText text={hasAnsi(line.text) ? plainAnsi(line.text) : line.text} monochrome={t.monochromeEmoji} />
            {'\n'}
          </Text>,
        );
        break;
      case 'list':
        out.push(
          <Text key={i}>
            <Text style={{ color: t.accent }}>{'•  '}</Text>
            <EmojiText text={line.text} monochrome={t.monochromeEmoji} />
            {'\n'}
          </Text>,
        );
        break;
      case 'quote':
        out.push(
          <Text key={i} style={{ color: t.muted, fontStyle: 'italic' }}>
            <EmojiText text={line.text} monochrome={t.monochromeEmoji} />
            {'\n'}
          </Text>,
        );
        break;
      case 'link': // the label only: a capsule that wrote link text meant that text
        out.push(
          <Text key={i}>
            <Text style={{ color: t.accent, fontWeight: '500' }}>
              <EmojiText text={line.label} monochrome={t.monochromeEmoji} />
            </Text>
            {'\n'}
          </Text>,
        );
        break;
      case 'pre':
        out.push(
          <Text key={i} style={{ fontFamily: MONO, fontSize: 13 * s, lineHeight: Math.round(13 * s * 1.3) }}>
            {'\n'}
            {hasAnsi(line.text) ? ansiSpans(line.text, t) : <EmojiText text={line.text} monochrome={t.monochromeEmoji} />}
            {'\n\n'}
          </Text>,
        );
        break;
      case 'image':
      case 'audio':
      case 'file':
        out.push(
          <Text key={i} style={{ color: t.muted }}>
            [{line.kind}]{'\n'}
          </Text>,
        );
        break;
      default:
        break; // notice, welcome: not page content
    }
  });
  return out;
}

const plainAnsi = (text: string) =>
  parseAnsi(text, false)
    .map((span) => span.text)
    .join('');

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
});
