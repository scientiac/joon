import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Theme } from '../../theme';
import { RETAIN } from '../m3';

export function SectionHeader({
  t,
  title,
  action,
}: {
  t: Theme;
  title: string;
  action?: { label: string; onPress: () => void };
}) {
  return (
    <View style={styles.row}>
      <Text style={[styles.title, { color: t.accent }]}>{title}</Text>
      {action && (
        <Pressable pressRetentionOffset={RETAIN} onPress={action.onPress} hitSlop={10}>
          {({ pressed }) => (
            <Text style={[styles.action, { color: t.accent, opacity: pressed ? 0.5 : 1 }]}>{action.label}</Text>
          )}
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 6,
  },
  title: { fontSize: 14, fontWeight: '500', letterSpacing: 0.1 },
  action: { fontSize: 14, fontWeight: '500', letterSpacing: 0.1 },
});
