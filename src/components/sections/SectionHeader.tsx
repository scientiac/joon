import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Theme } from '../../theme';
import { RETAIN } from '../m3';

/**
 * A section's title, with an optional action on the right. The action is a small tonal
 * pill, so it reads as a button and not as more of the heading.
 */
export function SectionHeader({
  t,
  title,
  action,
}: {
  t: Theme;
  title: string;
  action?: { label: string; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap };
}) {
  return (
    <View style={styles.row}>
      <Text style={[styles.title, { color: t.accent }]}>{title}</Text>
      {action && (
        <View style={[styles.actionClip, { backgroundColor: t.accentSoft }]}>
          <Pressable
            pressRetentionOffset={RETAIN}
            onPress={action.onPress}
            hitSlop={6}
            android_ripple={{ color: t.ripple }}
            accessibilityRole="button"
            style={[styles.action, action.icon && styles.actionWithIcon]}
          >
            {action.icon && <Ionicons name={action.icon} size={18} color={t.onAccentSoft} />}
            <Text style={[styles.actionLabel, { color: t.onAccentSoft }]}>{action.label}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 20,
    paddingRight: 12, // the pill's edge lines up with the cards below (12 dp in)
    paddingVertical: 4,
  },
  title: { fontSize: 14, fontWeight: '500', letterSpacing: 0.1 },
  actionClip: { borderRadius: 16, overflow: 'hidden' },
  // M3 small button: 32 dp tall, 16 dp padding, 12 dp on the icon side with a 6 dp gap.
  action: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 16 },
  actionWithIcon: { paddingLeft: 12 },
  actionLabel: { fontSize: 14, fontWeight: '500', letterSpacing: 0.1 },
});
