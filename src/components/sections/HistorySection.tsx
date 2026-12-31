import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState, type ReactNode } from 'react';
import { FlatList, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { addressTarget } from '../../gemini';
import type { Bookmark } from '../../bookmarks';
import type { Visit } from '../../history';
import type { Theme } from '../../theme';
import { displayUrl, isAboutUrl, isBookmarksUrl, isHistoryUrl, isInternal } from '../../url';
import { SectionHeader } from './SectionHeader';
import { FireflyIcon } from '../../feed/FireflyIcon';
import { isFeedUrl } from '../../feed/url';
import { EmojiText, RETAIN, SchemeIcon } from '../m3';

export type ReloadInterval = 0 | 15 | 30 | 60 | 300 | 600;
export const RELOAD_CYCLE: ReloadInterval[] = [0, 15, 30, 60, 300, 600];

function reloadLabel(seconds: ReloadInterval): string {
  if (!seconds) return 'Auto-reload';
  if (seconds < 60) return `Reload ${seconds}s`;
  return `Reload ${seconds / 60}m`;
}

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
  bookmarks: Bookmark[];
  bookmarked: boolean; // is the current page bookmarked
  onToggleBookmark: () => void;
  onRemoveBookmark: (url: string) => void;
  onFind: () => void;
  onAddToFeed: () => void;
  onNewTab: () => void;
  isStream: boolean;
  reloadInterval: ReloadInterval;
  onCycleReload: () => void;
};

type Entry = { url: string; title: string; kind: 'visit' | 'bookmark' };

/** Where you've been, filtered by what you're typing. Tap to go. */
export function HistorySection(props: Props) {
  const { t, items, query, current, maxHeight, onPick, onClear, engine, onGo, bookmarks } = props;
  const [list, setList] = useState<'recent' | 'bookmarks'>('recent');
  const q = query.trim().toLowerCase();
  const typing = !!q && q !== current.toLowerCase();

  // While the bar still shows the current page, show the chosen list; once you type,
  // search bookmarks and history together (bookmarks first).
  const shown = useMemo<Entry[]>(() => {
    const visits: Entry[] = items.map((v) => ({ url: v.url, title: v.title, kind: 'visit' }));
    const marks: Entry[] = bookmarks.map((b) => ({ url: b.url, title: b.title, kind: 'bookmark' }));
    if (!typing) return list === 'recent' ? visits : marks;
    const match = (e: Entry) => e.url.toLowerCase().includes(q) || e.title.toLowerCase().includes(q);
    const hits = marks.filter(match);
    const seen = new Set(hits.map((e) => e.url));
    return [...hits, ...visits.filter((e) => match(e) && !seen.has(e.url))];
  }, [items, bookmarks, typing, q, list]);

  // What Enter will do with the typed text: open it, or search for it.
  const typed = query.trim() && query.trim() !== current ? addressTarget(query, engine) : null;

  // Everything above the rows (Go, the chips, the list tabs) is the list's header, so
  // the whole section scrolls as one when space is short (landscape, keyboard up).
  // Its height is remembered per state, so the next open sizes the peel right at once.
  const headerKind = typing ? 'typing' : 'browse';
  const [headerH, setHeaderH] = useState(lastHeaderH[headerKind] ?? 0);
  const rowsH = shown.length ? Math.min(shown.length, VISIBLE) * ITEM_HEIGHT + 8 : EMPTY_H;

  const header = (
    <View
      onLayout={(e) => {
        const h = e.nativeEvent.layout.height;
        lastHeaderH[headerKind] = h;
        setHeaderH(h);
      }}
    >
      {typed && (
        <View style={styles.goClip}>
          <Pressable
            pressRetentionOffset={RETAIN}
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
      {!typing && (
        <View style={styles.chips}>
          <Chip
            t={t}
            icon={props.bookmarked ? 'star' : 'star-outline'}
            label={props.bookmarked ? 'Bookmarked' : 'Bookmark'}
            active={props.bookmarked}
            onPress={props.onToggleBookmark}
          />
          {!isInternal(current) && (
            // The system share sheet, with the page's address.
            <Chip t={t} icon="share-outline" label="Share" onPress={() => Share.share({ message: current })} />
          )}
          {!isInternal(current) && !props.isStream && (
            <Chip
              t={t}
              icon={props.reloadInterval ? 'refresh' : 'refresh-outline'}
              label={reloadLabel(props.reloadInterval)}
              active={props.reloadInterval > 0}
              onPress={props.onCycleReload}
            />
          )}
          <Chip t={t} icon="search-outline" label="Find in page" onPress={props.onFind} />
          {!isInternal(current) && !isFeedUrl(current) && !isHistoryUrl(current) && !isBookmarksUrl(current) && !isAboutUrl(current) && (
            <Chip
              t={t}
              iconNode={<FireflyIcon size={16} color={t.accent} />}
              label="Add to Feed"
              onPress={props.onAddToFeed}
            />
          )}
          <Chip t={t} icon="add" label="New tab" onPress={props.onNewTab} />
        </View>
      )}
      {typing ? (
        <SectionHeader t={t} title="Matches" />
      ) : (
        <View style={styles.listTabs}>
          <ListTab t={t} label="Recent" active={list === 'recent'} onPress={() => setList('recent')} />
          <ListTab t={t} label="Bookmarks" active={list === 'bookmarks'} onPress={() => setList('bookmarks')} />
          <View style={styles.flex} />
          {list === 'recent' && items.length > 0 && (
            <Pressable
              pressRetentionOffset={RETAIN}
              onPress={onClear}
              hitSlop={10}
              android_ripple={{ color: t.ripple, borderless: true }}
            >
              <Text style={[styles.clear, { color: t.accent }]}>Clear</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );

  return (
    <View style={{ maxHeight }}>
      {/* Four rows in view at a time; the rest scroll. Virtualized with fixed row heights,
          so opening History renders only what's visible (no stutter while the peel grows). */}
      <FlatList
        data={shown.slice(0, 200)}
        keyExtractor={(v) => v.kind + v.url}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: t.muted }]}>
            {typing
              ? 'No matches. Press enter to go there.'
              : list === 'recent'
                ? 'Capsules you visit will show up here.'
                : 'Bookmark a page with the star above.'}
          </Text>
        }
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        persistentScrollbar
        showsVerticalScrollIndicator
        initialNumToRender={6}
        maxToRenderPerBatch={8}
        windowSize={5}
        getItemLayout={(_, index) => ({ length: ITEM_HEIGHT, offset: headerH + ITEM_HEIGHT * index, index })}
        // Its natural height is the header plus up to four rows; with less room it shrinks and scrolls.
        style={{ height: headerH + rowsH, flexShrink: 1 }}
        contentContainerStyle={styles.list}
        renderItem={({ item: v }) => {
          const bookmark = v.kind === 'bookmark';
          const { host, path } = displayUrl(v.url);
          return (
            <View style={styles.itemClip}>
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={() => onPick(v.url)}
                android_ripple={{ color: t.ripple }}
                style={styles.item}
              >
                <SchemeIcon url={v.url} size={20} color={bookmark ? t.accent : t.muted} />
                <View style={styles.itemText}>
                  <Text numberOfLines={1} style={[styles.itemTitle, { color: t.fg }]}>
                    <EmojiText text={v.title || host} monochrome={t.monochromeEmoji} />
                  </Text>
                  <Text numberOfLines={1} style={[styles.itemUrl, { color: t.muted }]}>
                    {host}
                    {path}
                  </Text>
                </View>
              </Pressable>
              {bookmark && !typing && (
                <Pressable
                  pressRetentionOffset={RETAIN}
                  onPress={() => props.onRemoveBookmark(v.url)}
                  hitSlop={8}
                  android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
                  accessibilityLabel={`Remove bookmark ${v.title || host}`}
                  style={styles.remove}
                >
                  <Ionicons name="close" size={18} color={t.muted} />
                </Pressable>
              )}
            </View>
          );
        }}
      />
    </View>
  );
}

function Chip({
  t,
  icon,
  iconNode,
  label,
  active,
  onPress,
}: {
  t: Theme;
  icon?: keyof typeof Ionicons.glyphMap;
  iconNode?: ReactNode;
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <View style={[styles.chipClip, { borderColor: active ? 'transparent' : t.outline }]}>
      <Pressable
        pressRetentionOffset={RETAIN}
        onPress={onPress}
        android_ripple={{ color: t.ripple }}
        accessibilityRole="button"
        style={[styles.chip, active && { backgroundColor: t.accentSoft }]}
      >
        {iconNode ?? <Ionicons name={icon!} size={16} color={active ? t.onAccentSoft : t.accent} />}
        <Text style={[styles.chipLabel, { color: active ? t.onAccentSoft : t.fg }]}>{label}</Text>
      </Pressable>
    </View>
  );
}

function ListTab({ t, label, active, onPress }: { t: Theme; label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      pressRetentionOffset={RETAIN}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      style={styles.listTab}
    >
      <Text style={[styles.listTabLabel, { color: active ? t.accent : t.muted }]}>{label}</Text>
      <View style={[styles.listTabBar, { backgroundColor: active ? t.accent : 'transparent' }]} />
    </Pressable>
  );
}

const ITEM_HEIGHT = 60;
const VISIBLE = 4;
const EMPTY_H = 52; // the one-line empty message
const lastHeaderH: Record<string, number> = {}; // header height per state, across opens

const styles = StyleSheet.create({
  goClip: { marginHorizontal: 8, marginTop: 4, borderRadius: 16, overflow: 'hidden' },
  go: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 12, height: 56 },
  list: { paddingBottom: 8 },
  itemClip: { flexDirection: 'row', alignItems: 'center', borderRadius: 16, overflow: 'hidden', marginHorizontal: 8 },
  remove: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', marginRight: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 2 },
  chipClip: { borderRadius: 8, borderWidth: 1, overflow: 'hidden' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12 },
  chipLabel: { fontSize: 14, fontWeight: '500' },
  listTabs: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 20, paddingTop: 8 },
  listTab: { paddingTop: 6, alignItems: 'center' },
  listTabLabel: { fontSize: 14, fontWeight: '500' },
  listTabBar: { height: 3, width: '100%', borderRadius: 2, marginTop: 6 },
  clear: { fontSize: 14, fontWeight: '500' },
  flex: { flex: 1 },
  item: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 12, height: ITEM_HEIGHT },
  itemText: { flex: 1 },
  itemTitle: { fontSize: 16 },
  itemUrl: { fontSize: 13, marginTop: 2 },
  empty: { height: EMPTY_H, paddingHorizontal: 20, paddingTop: 16, fontSize: 14 },
});
