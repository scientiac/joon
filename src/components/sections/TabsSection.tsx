import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Theme } from '../../theme';
import { displayUrl } from '../../url';
import { SectionHeader } from './SectionHeader';
import { RETAIN } from '../m3';

export type TabInfo = { id: number; url: string; title: string };

/** Open tabs: tap to switch, ✕ to close, "New" for another. */
export function TabsSection({
  t,
  tabs,
  activeId,
  maxHeight,
  onSelect,
  onClose,
  onNew,
}: {
  t: Theme;
  tabs: TabInfo[];
  activeId: number;
  maxHeight: number;
  onSelect: (id: number) => void;
  onClose: (id: number) => void;
  onNew: () => void;
}) {
  return (
    <View style={{ maxHeight }}>
      <SectionHeader
        t={t}
        title={tabs.length === 1 ? '1 tab' : `${tabs.length} tabs`}
        action={{ label: 'New tab', onPress: onNew }}
      />
      <ScrollView style={styles.shrink} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          // The empty page has no address: show it like any site, as "N" / "Empty page".
          const empty = tab.url.startsWith('about:');
          const { host, path } = empty ? { host: 'Empty page', path: '' } : displayUrl(tab.url);
          const initial = empty ? 'N' : host.charAt(0).toUpperCase() || '·';
          const title = tab.title || (empty ? 'New tab' : host);
          return (
            <View key={tab.id} style={[styles.clip, active && { backgroundColor: t.accentSoft }]}>
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={() => onSelect(tab.id)}
                android_ripple={{ color: t.ripple }}
                style={styles.main}
              >
                <View style={[styles.tile, { backgroundColor: active ? t.accent : t.primaryContainer }]}>
                  <Text style={{ color: active ? t.onAccent : t.onPrimaryContainer, fontWeight: '600' }}>
                    {initial}
                  </Text>
                </View>
                <View style={styles.text}>
                  <Text numberOfLines={1} style={[styles.title, { color: active ? t.onAccentSoft : t.fg }]}>
                    {title}
                  </Text>
                  <Text numberOfLines={1} style={[styles.url, { color: active ? t.onAccentSoft : t.muted }]}>
                    {host}
                    {path}
                  </Text>
                </View>
              </Pressable>
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={() => onClose(tab.id)}
                hitSlop={8}
                android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
                accessibilityLabel={`Close ${title}`}
                style={styles.close}
              >
                <Ionicons name="close" size={18} color={active ? t.onAccentSoft : t.muted} />
              </Pressable>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  shrink: { flexShrink: 1 },
  list: { paddingHorizontal: 8, paddingBottom: 10, gap: 2 },
  clip: { flexDirection: 'row', alignItems: 'center', borderRadius: 16, overflow: 'hidden', paddingRight: 6 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 12, height: 60 },
  tile: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1 },
  title: { fontSize: 15, fontWeight: '500' },
  url: { fontSize: 12, marginTop: 1 },
  close: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
