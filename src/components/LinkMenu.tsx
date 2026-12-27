import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import type { Theme } from '../theme';
import type { ReactNode } from 'react';
import { FireflyIcon } from '../feed/FireflyIcon';
import { EmojiText, RETAIN } from './m3';

export type LinkTarget = { href: string; label: string; at: { x: number; y: number }; page?: boolean };

type Action = { icon?: keyof typeof Ionicons.glyphMap; renderIcon?: () => ReactNode; label: string; onPress: () => void };

/** Long-press menu for a link: floats above the page with a shadow (no dimming). */
export function LinkMenu({
  t,
  target,
  bookmarked,
  onNewTab,
  onBookmark,
  onAddToFeed,
  onCopy,
  onSourceCode,
  onClose,
  onDownload,
  onCopyEncoded,
}: {
  t: Theme;
  target: LinkTarget;
  bookmarked: boolean;
  onNewTab?: () => void; // only for gemini:// links
  onBookmark?: () => void;
  onAddToFeed?: () => void;
  onDownload?: () => void; // images, audio, video and other files
  onCopy: () => void;
  onCopyEncoded: () => void;
  onSourceCode?: () => void;
  onClose: () => void;
}) {
  const actions: Action[] = [
    ...(onNewTab ? [{ icon: 'add-circle-outline' as const, label: 'Open in new tab', onPress: onNewTab }] : []),
    ...(onBookmark
      ? [
          {
            icon: bookmarked ? ('star' as const) : ('star-outline' as const),
            label: bookmarked ? 'Remove bookmark' : 'Bookmark',
            onPress: onBookmark,
          },
        ]
      : []),
    ...(onAddToFeed
      ? [{ renderIcon: () => <FireflyIcon size={20} color={t.accent} />, label: 'Add to Feed', onPress: onAddToFeed }]
      : []),
    ...(onDownload ? [{ icon: 'download-outline' as const, label: 'Download', onPress: onDownload }] : []),
    ...(onSourceCode ? [{ icon: 'code-slash-outline' as const, label: 'Source code mode', onPress: onSourceCode }] : []),
    { icon: 'copy-outline', label: 'Copy link', onPress: onCopy },
    { icon: 'link-outline', label: 'Copy URL-encoded link', onPress: onCopyEncoded },
  ];
  // Open at the finger: below it when there's room, otherwise above; always on screen.
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const menuW = Math.min(280, width - 24);
  const menuH = 64 + actions.length * 48 + 16; // header + rows + padding
  const left = Math.max(12, Math.min(target.at.x - menuW / 2, width - menuW - 12));
  const below = target.at.y + 12 + menuH <= height - insets.bottom - 12;
  const top = below ? target.at.y + 12 : Math.max(insets.top + 12, target.at.y - 12 - menuH);

  return (
    <>
      <Pressable
        pressRetentionOffset={RETAIN}
        style={StyleSheet.absoluteFill}
        onPress={onClose}
        accessibilityLabel="Close menu"
      />
      <Animated.View
        entering={FadeIn.duration(140)}
        exiting={FadeOut.duration(100)}
        style={[styles.card, { left, top, width: menuW, backgroundColor: t.chrome }]}
      >
        <View style={styles.head}>
          <Text numberOfLines={1} style={[styles.label, { color: t.fg }]}>
            <EmojiText text={target.label} monochrome={t.monochromeEmoji} />
          </Text>
          <Text numberOfLines={1} style={[styles.href, { color: t.muted }]}>
            {target.href.replace(/^gemini:\/\//, '')}
          </Text>
        </View>
        {actions.map((a) => (
          <Pressable
            pressRetentionOffset={RETAIN}
            key={a.label}
            onPress={() => {
              a.onPress();
              onClose();
            }}
            android_ripple={{ color: t.ripple }}
            accessibilityRole="menuitem"
            style={styles.item}
          >
            {a.renderIcon ? a.renderIcon() : <Ionicons name={a.icon!} size={20} color={t.accent} />}
            <Text style={[styles.itemLabel, { color: t.fg }]}>{a.label}</Text>
          </Pressable>
        ))}
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    borderRadius: 24,
    overflow: 'hidden',
    paddingVertical: 8,
    elevation: 10,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  head: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 10 },
  label: { fontSize: 15, fontWeight: '500' },
  href: { fontSize: 12, marginTop: 2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20, height: 48 },
  itemLabel: { fontSize: 15 },
});
