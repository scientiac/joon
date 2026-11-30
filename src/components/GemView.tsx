import Ionicons from '@expo/vector-icons/Ionicons';
import { forwardRef, memo, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type FlatList,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { hasAnsi, parseAnsi } from '../ansi';
import { MONO, MONO_BOLD } from '../fonts';
import type { Line } from '../gemtext';
import type { Theme } from '../theme';
import { mediaKindOf } from '../media';
import { displayUrl, fileName } from '../url';
import { Button } from './m3';
import { AudioPlayerView, FittedImage, MediaCard, type MediaState } from './media';

export type FileLine = Extract<Line, { kind: 'file' }>;

type Props = {
  lines: Line[];
  t: Theme;
  pageHost: string;
  visited: Set<string>;
  media: Record<string, MediaState>;
  onMedia: (href: string) => void; // load/preview or put away an image/audio link
  onView: (uri: string) => void; // full-screen image
  onLink: (href: string) => void;
  onLinkMenu: (href: string, label: string) => void;
  onSaveFile: (line: FileLine) => void;
  onScroll?: any; // animated scroll handler
  contentStyle?: ViewStyle;
  refreshing: boolean;
  onRefresh: () => void;
  restoreY?: number; // scroll offset to return to (going back)
};

type Ctx = Pick<
  Props,
  't' | 'pageHost' | 'visited' | 'media' | 'onMedia' | 'onView' | 'onLink' | 'onLinkMenu' | 'onSaveFile'
>;

/** Renders a page. Nothing else on screen but the capsule. */
export const GemView = memo(
  forwardRef<FlatList<Line> | null, Props>(function GemView(props, ref) {
    const { lines, t, pageHost, visited, media, onMedia, onView, onLink, onLinkMenu, onSaveFile } = props;
    const { onScroll, contentStyle, refreshing, onRefresh, restoreY } = props;
    const list = useRef<FlatList<Line>>(null);
    const restored = useRef(!restoreY);
    useImperativeHandle(ref, () => list.current as FlatList<Line>, []);

    const ctx = useMemo<Ctx>(
      () => ({ t, pageHost, visited, media, onMedia, onView, onLink, onLinkMenu, onSaveFile }),
      [t, pageHost, visited, media, onMedia, onView, onLink, onLinkMenu, onSaveFile],
    );
    const renderItem = useCallback(({ item }: { item: Line }) => <GemLine line={item} ctx={ctx} />, [ctx]);

    return (
      <Animated.FlatList
        ref={list as any}
        data={lines}
        extraData={ctx}
        keyExtractor={(_, i) => String(i)}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.content, contentStyle]}
        renderItem={renderItem}
        initialNumToRender={restoreY ? 200 : 30}
        windowSize={11}
        // Going back: return to where you were once the content is tall enough.
        onContentSizeChange={(_, h) => {
          if (!restored.current && restoreY && h > restoreY) {
            restored.current = true;
            list.current?.scrollToOffset({ offset: restoreY, animated: false });
          }
        }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      />
    );
  }),
);

// Material 3 type scale: headline/title roles for headings, bodyLarge for text.
const HEADINGS = {
  1: { size: 28, line: 36, weight: '400' },
  2: { size: 22, line: 28, weight: '500' },
  3: { size: 16, line: 24, weight: '500' },
} as const;

const GemLine = memo(function GemLine({ line, ctx }: { line: Line; ctx: Ctx }) {
  const { t } = ctx;
  const s = t.scale;
  const body: TextStyle = { color: t.fg, fontSize: 16 * s, lineHeight: 24 * s, letterSpacing: 0.15 };
  switch (line.kind) {
    case 'heading': {
      const h = HEADINGS[line.level];
      return (
        <Text
          accessibilityRole="header"
          style={{
            color: line.level === 3 ? t.accent : t.fg,
            fontSize: h.size * s,
            lineHeight: h.line * s,
            fontWeight: h.weight,
            marginTop: line.level === 1 ? 20 : 16,
            marginBottom: 6,
          }}
        >
          {line.text}
        </Text>
      );
    }
    case 'link':
      return <LinkLine line={line} ctx={ctx} body={body} />;
    case 'list':
      return (
        <View style={styles.listRow}>
          <Text style={[body, { color: t.accent }]}>•</Text>
          <Text style={[body, styles.flex]}>{line.text}</Text>
        </View>
      );
    case 'quote':
      return (
        <View style={[styles.quote, { borderColor: t.accent }]}>
          <Text style={[body, { color: t.muted }]}>{line.text}</Text>
        </View>
      );
    case 'pre':
      return (
        <View style={styles.preWrap}>
          {!!line.alt && <Text style={[styles.alt, { color: t.muted }]}>{line.alt}</Text>}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={[styles.preBox, { backgroundColor: t.surface }]}
            accessibilityLabel={line.alt || undefined}
          >
            <Text style={[styles.pre, { color: t.fg, fontSize: 13 * s, lineHeight: Math.round(13 * s * 1.3) }]}>
              <Ansi text={line.text} t={t} />
            </Text>
          </ScrollView>
        </View>
      );
    case 'notice':
      return (
        <View style={[styles.notice, { backgroundColor: t.surface }]}>
          <Ionicons name="time-outline" size={15} color={t.muted} />
          <Text style={{ color: t.muted, fontSize: 13 }}>{line.text}</Text>
        </View>
      );
    case 'image':
      return (
        <Pressable onPress={() => ctx.onView(line.uri)} accessibilityLabel="Open image full screen">
          <FittedImage uri={line.uri} style={styles.image} />
        </Pressable>
      );
    case 'audio':
      return (
        <View style={[styles.audioPage, { backgroundColor: t.surface }]}>
          <Text numberOfLines={1} style={[styles.fileName, { color: t.fg }]}>
            {fileName(line.url)}
          </Text>
          <AudioPlayerView t={t} base64={line.base64} mime={line.mime} />
        </View>
      );
    case 'file':
      return (
        <View style={[styles.file, { backgroundColor: t.surface }]}>
          <Ionicons name="document-outline" size={28} color={t.accent} />
          <View style={styles.flex}>
            <Text numberOfLines={1} style={[styles.fileName, { color: t.fg }]}>
              {fileName(line.url)}
            </Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>
              {line.mime.split(';')[0]} · {formatBytes((line.base64.length * 3) / 4)}
            </Text>
          </View>
          <Button t={t} variant="tonal" label="Save" icon="download-outline" onPress={() => ctx.onSaveFile(line)} />
        </View>
      );
    default:
      return (
        <Text style={body}>
          <Ansi text={line.text} t={t} />
        </Text>
      );
  }
});

/**
 * A link, Lagrange-style: an icon for what it leads to, the host when it leaves
 * this capsule, dimmed once visited. Image links open inline below themselves.
 * Long-press for copy/share.
 */
function LinkLine({ line, ctx, body }: { line: Extract<Line, { kind: 'link' }>; ctx: Ctx; body: TextStyle }) {
  const { t } = ctx;
  const href = line.href ?? line.url;
  const kind = mediaKindOf(href);
  if (kind) {
    return (
      <MediaCard
        t={t}
        kind={kind}
        href={href}
        label={line.label}
        media={ctx.media[href]}
        onToggle={() => ctx.onMedia(href)}
        onMenu={() => ctx.onLinkMenu(href, line.label)}
        onView={ctx.onView}
      />
    );
  }
  const scheme = href.split(':')[0].toLowerCase();
  const host = scheme === 'gemini' ? displayUrl(href).host : '';
  const otherCapsule = scheme === 'gemini' && host !== ctx.pageHost;
  const visited = ctx.visited.has(href);
  const icon: keyof typeof Ionicons.glyphMap =
    scheme === 'gemini'
      ? otherCapsule
        ? 'planet-outline'
        : 'arrow-forward'
      : scheme === 'mailto'
        ? 'mail-outline'
        : 'globe-outline';

  return (
    <View>
      <View style={styles.linkClip}>
        <Pressable
          onPress={() => ctx.onLink(href)}
          onLongPress={() => ctx.onLinkMenu(href, line.label)}
          android_ripple={{ color: t.ripple }}
          accessibilityRole="link"
          accessibilityHint={href}
          style={styles.link}
        >
          <View style={[styles.linkIcon, visited && styles.visited]}>
            <Ionicons name={icon} size={16 * t.scale} color={t.accent} />
          </View>
          <Text style={[body, styles.flex, visited && styles.visited]}>
            <Text style={[styles.linkText, { color: t.accent }]}>{line.label}</Text>
            {(otherCapsule || scheme !== 'gemini') && (
              <Text style={{ color: t.muted, fontSize: 13 * t.scale }}>
                {'  '}
                {scheme === 'gemini' ? host : scheme}
              </Text>
            )}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Text with ANSI colour codes rendered as styled spans (astrobotany and friends). */
function Ansi({ text, t }: { text: string; t: Theme }) {
  const spans = useMemo(() => (hasAnsi(text) ? parseAnsi(text, t.dark) : null), [text, t.dark]);
  if (!spans) return <>{text}</>;
  return (
    <>
      {spans.map((span, i) => {
        const { fg, bg, bold, dim, italic, underline, inverse } = span.style;
        const color = inverse ? (bg ?? t.bg) : (fg ?? (dim ? t.muted : undefined));
        const background = inverse ? (fg ?? t.fg) : bg;
        return (
          <Text
            key={i}
            style={{
              color,
              backgroundColor: background,
              fontFamily: bold ? MONO_BOLD : undefined,
              fontStyle: italic ? 'italic' : undefined,
              textDecorationLine: underline ? 'underline' : undefined,
            }}
          >
            {span.text}
          </Text>
        );
      })}
    </>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20 },
  linkClip: { borderRadius: 12, overflow: 'hidden', marginHorizontal: -8 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, paddingHorizontal: 8 },
  linkIcon: { width: 18, alignItems: 'center' },
  linkText: { fontWeight: '500' },
  visited: { opacity: 0.6 },
  image: { borderRadius: 12, marginVertical: 8 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    marginBottom: 8,
  },
  audioPage: { borderRadius: 16, padding: 16, gap: 12, marginVertical: 12 },
  listRow: { flexDirection: 'row', gap: 10, paddingLeft: 4 },
  flex: { flex: 1 },
  quote: { borderLeftWidth: 3, paddingLeft: 14, marginVertical: 6 },
  preWrap: { marginVertical: 8 },
  alt: { fontSize: 12, marginBottom: 4, marginLeft: 4 },
  preBox: { borderRadius: 12 },
  pre: { fontFamily: MONO, padding: 14, includeFontPadding: false },
  file: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 16, marginVertical: 12 },
  fileName: { fontSize: 16, fontWeight: '500' },
});
