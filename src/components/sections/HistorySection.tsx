import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { addressTarget } from '../../gemini';
import type { Visit } from '../../history';
import type { Theme } from '../../theme';
import { displayUrl } from '../../url';
import { SectionHeader } from './SectionHeader';

type Props = {
  t: Theme;
  items: Visit[];
  query: string;
  current: string;
  maxHeight: number;
  onPick: (url: string) => void;
  onClear: () => void;
  engine: string; // search engine for queries that aren't addresses
  onGo: (text: string) => void;
};

/** Where you've been, filtered by what you're typing. Tap to go. */
export function HistorySection({ t, items, query, current, maxHeight, onPick, onClear, engine, onGo }: Props) {
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    // While the bar still shows the current page, list everything; once you type, filter.
    if (!q || q === current.toLowerCase()) return items;
    return items.filter((v) => v.url.toLowerCase().includes(q) || v.title.toLowerCase().includes(q));
  }, [items, query, current]);

  // What Enter will do with the typed text: open it, or search for it.
  const typed = query.trim() && query.trim() !== current ? addressTarget(query, engine) : null;

  return (
    <View style={{ maxHeight }}>
      {typed && (
        <View style={styles.goClip}>
          <Pressable
            onPress={() => onGo(query)}
            android_ripple={{ color: t.ripple }}
            style={[styles.go, { backgroundColor: t.accentSoft }]}
          >
            <Ionicons name={typed.search ? 'search' : 'arrow-forward'} size={20} color={t.onAccentSoft} />
            <View style={styles.itemText}>
              <Text numberOfLines={1} style={[styles.itemTitle, { color: t.onAccentSoft }]}>
                {typed.search ? `Search “${query.trim()}”` : typed.url.replace('gemini://', '')}
              </Text>
              <Text numberOfLines={1} style={[styles.itemUrl, { color: t.onAccentSoft }]}>
                {typed.search ? displayUrl(engine).host : 'Open'}
              </Text>
            </View>
          </Pressable>
        </View>
      )}
      <SectionHeader t={t} title="History" action={items.length ? { label: 'Clear', onPress: onClear } : undefined} />
      {shown.length === 0 ? (
        <Text style={[styles.empty, { color: t.muted }]}>
          {items.length ? 'No matches. Press enter to go there.' : 'Capsules you visit will show up here.'}
        </Text>
      ) : (
        // Four items in view at a time; the rest scroll.
        <ScrollView
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          persistentScrollbar
          showsVerticalScrollIndicator
          style={{ height: Math.min(shown.length, VISIBLE) * ITEM_HEIGHT + 8 }}
          contentContainerStyle={styles.list}
        >
          {shown.slice(0, 100).map((v) => {
            const { host, path } = displayUrl(v.url);
            return (
              <View key={v.url} style={styles.itemClip}>
                <Pressable onPress={() => onPick(v.url)} android_ripple={{ color: t.ripple }} style={styles.item}>
                  <Ionicons name="time-outline" size={20} color={t.muted} />
                  <View style={styles.itemText}>
                    <Text numberOfLines={1} style={[styles.itemTitle, { color: t.fg }]}>
                      {v.title || host}
                    </Text>
                    <Text numberOfLines={1} style={[styles.itemUrl, { color: t.muted }]}>
                      {host}
                      {path}
                    </Text>
                  </View>
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const ITEM_HEIGHT = 60;
const VISIBLE = 4;

const styles = StyleSheet.create({
  goClip: { marginHorizontal: 8, marginTop: 4, borderRadius: 16, overflow: 'hidden' },
  go: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 12, height: 56 },
  list: { paddingHorizontal: 8, paddingBottom: 8 },
  itemClip: { borderRadius: 16, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 12, height: ITEM_HEIGHT },
  itemText: { flex: 1 },
  itemTitle: { fontSize: 16 },
  itemUrl: { fontSize: 13, marginTop: 2 },
  empty: { paddingHorizontal: 20, paddingVertical: 16, fontSize: 14 },
});
