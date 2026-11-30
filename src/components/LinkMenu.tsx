import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import type { Theme } from '../theme';

export type LinkTarget = { href: string; label: string };

type Action = { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void };

/** Long-press menu for a link: floats above the page with a shadow (no dimming). */
export function LinkMenu({
  t,
  target,
  bottom,
  bookmarked,
  onNewTab,
  onBookmark,
  onCopy,
  onShare,
  onClose,
}: {
  t: Theme;
  target: LinkTarget;
  bottom: number;
  bookmarked: boolean;
  onNewTab?: () => void; // only for gemini:// links
  onBookmark?: () => void;
  onCopy: () => void;
  onShare: () => void;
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
    { icon: 'copy-outline', label: 'Copy link', onPress: onCopy },
    { icon: 'share-outline', label: 'Share', onPress: onShare },
  ];
  return (
    <>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
      <Animated.View
        entering={FadeIn.duration(140)}
        exiting={FadeOut.duration(100)}
        style={[styles.card, { bottom, backgroundColor: t.chrome }]}
      >
        <View style={styles.head}>
          <Text numberOfLines={1} style={[styles.label, { color: t.fg }]}>
            {target.label}
          </Text>
          <Text numberOfLines={1} style={[styles.href, { color: t.muted }]}>
            {target.href.replace(/^gemini:\/\//, '')}
          </Text>
        </View>
        {actions.map((a) => (
          <Pressable
            key={a.label}
            onPress={() => {
              a.onPress();
              onClose();
            }}
            android_ripple={{ color: t.ripple }}
            accessibilityRole="menuitem"
            style={styles.item}
          >
            <Ionicons name={a.icon} size={20} color={t.accent} />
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
    left: 12,
    right: 12,
    borderRadius: 28,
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
