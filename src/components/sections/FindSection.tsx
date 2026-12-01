import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Theme } from '../../theme';
import { RETAIN } from '../m3';

/** Find in page: type to highlight, step through matches. */
export function FindSection({
  t,
  query,
  onQuery,
  count,
  index,
  onPrev,
  onNext,
}: {
  t: Theme;
  query: string;
  onQuery: (q: string) => void;
  count: number;
  index: number;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <View style={styles.root}>
      <View style={[styles.field, { backgroundColor: t.surface }]}>
        <Ionicons name="search" size={18} color={t.muted} />
        <TextInput
          disableFullscreenUI
          value={query}
          onChangeText={onQuery}
          autoFocus
          placeholder="Find in page"
          placeholderTextColor={t.muted}
          returnKeyType="search"
          onSubmitEditing={onNext}
          blurOnSubmit={false}
          autoCorrect={false}
          style={[styles.input, { color: t.fg }]}
        />
        {!!query && (
          <Text style={[styles.count, { color: count ? t.muted : t.error }]}>
            {count ? `${index + 1} of ${count}` : 'No matches'}
          </Text>
        )}
      </View>
      <IconButton t={t} icon="chevron-up" label="Previous match" onPress={onPrev} disabled={!count} />
      <IconButton t={t} icon="chevron-down" label="Next match" onPress={onNext} disabled={!count} />
    </View>
  );
}

function IconButton({
  t,
  icon,
  label,
  onPress,
  disabled,
}: {
  t: Theme;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      pressRetentionOffset={RETAIN}
      onPress={onPress}
      disabled={disabled}
      android_ripple={{ color: t.ripple, borderless: true, radius: 20 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.button, disabled && { opacity: 0.38 }]}
    >
      <Ionicons name={icon} size={22} color={t.fg} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 10 },
  field: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 22,
    paddingHorizontal: 14,
    height: 44,
  },
  input: { flex: 1, fontSize: 15, height: 44 },
  count: { fontSize: 12, fontVariant: ['tabular-nums'] },
  button: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
