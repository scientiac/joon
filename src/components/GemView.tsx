import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  Vibration,
  useWindowDimensions,
  type FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { GestureDetector, usePanGesture, type PanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  cancelAnimation,
  cubicBezier,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { hasAnsi, isEmptyAnsiStyle, parseAnsi, parseAnsiBlock, stripAnsi, type AnsiSpan, type AnsiStyle } from '../ansi';
import { HAND, MONO, MONO_BOLD } from '../fonts';
import type { Line } from '../gemtext';
import { parseInline, type TextFormat } from '../inline';
import type { Theme } from '../theme';
import { mediaKindOf } from '../media';
import { FireflyIcon } from '../feed/FireflyIcon';
import { isFeedPayload } from '../feed/parsers';
import { displayUrl, fileName, visitKey } from '../url';
import { Button, emojiChildren, EmojiText, splitLeadingEmoji } from './m3';
import { AudioPlayerView, FittedImage, MediaCard, VideoPlayerView, type MediaState } from './media';

export type FileLine = Extract<Line, { kind: 'file' }>;

type Props = {
  lines: Line[];
  t: Theme;
  pageHost: string;
  pageScheme: string;
  tabSwipeGesture?: PanGesture;
  visited: Set<string>;
  media: Record<string, MediaState>;
  onMedia: (href: string) => void; // load/preview or put away an image/audio link
  onAutoMedia?: (href: string) => void; // auto-load media links as they scroll into view
  inlineMedia?: boolean; // render media inline as part of the page, no card header
  onView: (uri: string) => void; // full-screen image
  onLink: (href: string) => void;
  onInputRequest?: (url: string, prompt: string) => void;
  onLinkMenu: (href: string, label: string, at: { x: number; y: number }) => void; // at: where the finger is
  onPageMenu?: (at: { x: number; y: number }) => void; // browser context menu on page content
  onSelectText?: (lineIndex?: number) => void; // long-press on text: switch to whole-page text selection
  onSaveFile: (line: FileLine) => void;
  onAddToFeed?: (url: string) => void;
  feedChip?: { url: string; added: boolean };
  onScroll?: any; // animated scroll handler
  scrollY?: SharedValue<number>; // live vertical scroll offset, used to guard pull-to-refresh
  contentStyle?: ViewStyle;
  refreshing: boolean;
  onRefresh: () => void;
  restoreY?: number; // scroll offset to return to (going back)
  showWhileRestoring?: boolean; // offscreen tab previews already start at their saved offset
  canRefresh: boolean; // built-in pages have nothing to refresh
  onReady?: () => void; // the page is on screen at its final scroll position
  onFits?: (fits: boolean) => void; // content fits on screen without scrolling (updated on layout/size)
  find?: Find;
  follow?: boolean; // a live stream: stay at the newest line while you're at the bottom
  navTop?: SharedValue<number>; // live peel top edge from screen bottom, so a stream ends above it
  reserveNavigatorSpace?: boolean; // keep page content above the open input and keyboard
};

/** Find in page: highlight `query`; the active match is occurrence `occ` on line `line`. */
export type Find = { query: string; line: number; occ: number };

const MEDIA_VIEWABILITY = { itemVisiblePercentThreshold: 1, minimumViewTime: 80 };
const TOP_EPS = 1; // absorb sub-pixel rounding at y = 0 on Android

// Haptic tick for long-press interactions so the user knows when to release.
const hapticTick = () => {
  Vibration.vibrate(10);
};

type Ctx = Pick<
  Props,
  | 't'
  | 'pageHost'
  | 'pageScheme'
  | 'tabSwipeGesture'
  | 'visited'
  | 'onMedia'
  | 'onAutoMedia'
  | 'onView'
  | 'onLink'
  | 'onInputRequest'
  | 'onLinkMenu'
  | 'onSaveFile'
  | 'onAddToFeed'
  | 'find'
  | 'onSelectText'
  | 'inlineMedia'
> & {
  onImageReady?: (uri: string) => void;
  mediaRef: React.MutableRefObject<Record<string, MediaState>>;
  mediaDimsRef: React.MutableRefObject<Record<string, { width: number; height: number }>>;
};

type QuoteEntry = { line: Extract<Line, { kind: 'quote' }>; index: number };

type DisplayItem =
  | { kind: 'single'; line: Line; index: number }
  | { kind: 'quoteGroup'; entries: QuoteEntry[] };

type QuoteNode =
  | { kind: 'line'; entry: QuoteEntry }
  | { kind: 'blank'; key: number }
  | { kind: 'group'; depth: number; children: QuoteNode[] };

const MAX_QUOTE_DEPTH_INDENT = 5;

function trimAndCollapseBlanks(nodes: QuoteNode[]): QuoteNode[] {
  const out: QuoteNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'blank') {
      if (out.length === 0 || out[out.length - 1].kind === 'blank') continue;
    }
    out.push(node);
  }
  while (out.length > 0 && out[out.length - 1].kind === 'blank') out.pop();
  return out;
}

/** Build a nested block tree from contiguous quote entries, collapsing blank separator lines. */
function buildQuoteTree(entries: QuoteEntry[], level: number): QuoteNode[] {
  const nodes: QuoteNode[] = [];
  let i = 0;
  while (i < entries.length) {
    const entry = entries[i];
    const depth = Math.max(1, entry.line.depth ?? 1);
    if (depth > level) {
      let j = i;
      while (j < entries.length && Math.max(1, entries[j].line.depth ?? 1) > level) j++;
      const children = buildQuoteTree(entries.slice(i, j), level + 1);
      if (children.length > 0) nodes.push({ kind: 'group', depth: level + 1, children });
      i = j;
      continue;
    }
    if (entry.line.text.trim() === '') {
      nodes.push({ kind: 'blank', key: entry.index });
    } else {
      nodes.push({ kind: 'line', entry });
    }
    i++;
  }
  return trimAndCollapseBlanks(nodes);
}

function groupLines(lines: Line[]): { displayItems: DisplayItem[]; lineToDisplay: number[] } {
  const displayItems: DisplayItem[] = [];
  const lineToDisplay = new Array<number>(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.kind === 'quote') {
      const rowIndex = displayItems.length;
      const entries: QuoteEntry[] = [];
      while (i < lines.length && lines[i].kind === 'quote') {
        lineToDisplay[i] = rowIndex;
        entries.push({ line: lines[i] as Extract<Line, { kind: 'quote' }>, index: i });
        i++;
      }
      i--;
      displayItems.push({ kind: 'quoteGroup', entries });
    } else {
      lineToDisplay[i] = displayItems.length;
      displayItems.push({ kind: 'single', line, index: i });
    }
  }
  return { displayItems, lineToDisplay };
}

/** Renders a page. Nothing else on screen but the capsule. */
export const GemView = memo(
  forwardRef<FlatList<Line> | null, Props>(function GemView(props, ref) {
    const {
      lines,
      t,
      pageHost,
      pageScheme,
      tabSwipeGesture,
      visited,
      media,
      onMedia,
      onAutoMedia,
      inlineMedia,
      onView,
      onLink,
      onInputRequest,
      onLinkMenu,
      onPageMenu,
      onSaveFile,
      onAddToFeed,
      feedChip,
      onSelectText,
    } = props;
    const {
      onScroll,
      scrollY,
      contentStyle,
      refreshing,
      onRefresh,
      restoreY,
      showWhileRestoring,
      find,
      canRefresh,
      onReady,
      onFits,
      follow,
      navTop,
      reserveNavigatorSpace,
    } = props;
    const insets = useSafeAreaInsets();
    const { height: screenH } = useWindowDimensions();
    const viewH = useRef(0);
    const contentH = useRef(0);
    const contentHSV = useSharedValue(0);
    const lastFits = useRef<boolean | null>(null);
    const reportFits = () => {
      if (!onFits || !ready || !viewH.current || !contentH.current) return;
      const fits = contentH.current <= viewH.current + 48;
      if (fits !== lastFits.current) {
        lastFits.current = fits;
        onFits(fits);
      }
    };

    const webContextMenu = Platform.OS === 'web' && onPageMenu
      ? {
          onContextMenu: (event: any) => {
            event.preventDefault?.();
            onPageMenu({
              x: event.clientX ?? event.nativeEvent?.pageX ?? 0,
              y: event.clientY ?? event.nativeEvent?.pageY ?? 0,
            });
          },
        }
      : {};
    // Following: at the bottom when the page last stopped scrolling (a stream starts there).
    const atEnd = useRef(true);
    const atEndSV = useSharedValue(1);
    const trackEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      const end = contentOffset.y + layoutMeasurement.height >= contentSize.height - 80;
      atEnd.current = end;
      atEndSV.set(end ? 1 : 0);
    };
    // Guard Android SwipeRefreshLayout: scrolling up to reach y = 0 can trigger a reload
    // in the same drag (and ReactSwipeRefreshLayout doesn't block child intercepts). Only
    // enable RefreshControl once a gesture/fling has settled at the top; disable it as
    // soon as the page scrolls away from y = 0.
    const startsAtTop = !restoreY || restoreY <= TOP_EPS;
    const atTopSV = useSharedValue(startsAtTop);
    const draggingSV = useSharedValue(0);
    const momentumSV = useSharedValue(0);
    const [pullEnabled, setPullEnabled] = useState(startsAtTop);
    const webPullStartY = useRef<number | null>(null);
    const webPullTriggered = useRef(false);
    const onWebPullStart = useCallback((event: any) => {
      if (Platform.OS !== 'web' || !canRefresh || refreshing) return;
      const touch = event.nativeEvent?.touches?.[0];
      const y = touch?.pageY ?? event.nativeEvent?.pageY;
      if (typeof y !== 'number' || (scrollY?.get() ?? 0) > TOP_EPS) return;
      webPullStartY.current = y;
      webPullTriggered.current = false;
    }, [canRefresh, refreshing, scrollY]);
    const onWebPullMove = useCallback((event: any) => {
      if (Platform.OS !== 'web' || webPullStartY.current === null || webPullTriggered.current) return;
      const touch = event.nativeEvent?.touches?.[0];
      const y = touch?.pageY ?? event.nativeEvent?.pageY;
      if (typeof y !== 'number' || y - webPullStartY.current < 72) return;
      webPullTriggered.current = true;
      onRefresh();
    }, [onRefresh]);
    const onWebPullEnd = useCallback(() => {
      webPullStartY.current = null;
      webPullTriggered.current = false;
    }, []);
    const setPullAtTop = useCallback(
      (next: boolean) => {
        atTopSV.set(next);
        setPullEnabled((prev) => (prev === next ? prev : next));
      },
      [atTopSV],
    );
    const onScrollBeginDrag = useCallback(
      (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        draggingSV.set(1);
        momentumSV.set(0);
        if (e.nativeEvent.contentOffset.y > TOP_EPS) setPullAtTop(false);
      },
      [draggingSV, momentumSV, setPullAtTop],
    );
    const onScrollEndDrag = useCallback(
      (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        draggingSV.set(0);
        setPullAtTop(e.nativeEvent.contentOffset.y <= TOP_EPS);
        if (follow) trackEnd(e);
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [draggingSV, setPullAtTop, follow],
    );
    const onMomentumScrollBegin = useCallback(() => {
      momentumSV.set(1);
    }, [momentumSV]);
    const onMomentumScrollEnd = useCallback(
      (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        draggingSV.set(0);
        momentumSV.set(0);
        setPullAtTop(e.nativeEvent.contentOffset.y <= TOP_EPS);
        if (follow) trackEnd(e);
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [draggingSV, momentumSV, setPullAtTop, follow],
    );
    const onTouchCancel = useCallback(() => {
      draggingSV.set(0);
      webPullStartY.current = null;
      webPullTriggered.current = false;
    }, [draggingSV]);
    useAnimatedReaction(
      () => (canRefresh && scrollY ? scrollY.get() <= TOP_EPS : null),
      (nowTop, prevTop) => {
        if (nowTop === null || nowTop === prevTop) return;
        if (!nowTop) {
          if (atTopSV.get()) {
            atTopSV.set(false);
            scheduleOnRN(setPullEnabled, false);
          }
          return;
        }
        // Programmatic scroll-to-top (e.g. the top pill) settles here without drag events.
        // Mid-drag or mid-fling, wait for onScrollEndDrag / onMomentumScrollEnd instead.
        if (!draggingSV.get() && !momentumSV.get() && !atTopSV.get()) {
          atTopSV.set(true);
          scheduleOnRN(setPullEnabled, true);
        }
      },
      [canRefresh, scrollY],
    );
    const list = useAnimatedRef<FlatList<DisplayItem>>();
    const vScroll = useRef<any>(null);
    const restored = useRef(!restoreY);
    const { displayItems, lineToDisplay } = useMemo(() => groupLines(lines), [lines]);
    const lineToDisplayRef = useRef(lineToDisplay);
    lineToDisplayRef.current = lineToDisplay;
    // media changes every ~100ms while loading (progress bytes). Keep it out of ctx so
    // text rows never re-render while media loads — only MediaCard reads it directly.
    const mediaRef = useRef<Record<string, MediaState>>({});
    mediaRef.current = media;
    // Reserve per-media dimensions so inline image rows never shift after the image appears.
    const mediaDimsRef = useRef<Record<string, { width: number; height: number }>>({});
    // A page returning to a saved position stays invisible until it's scrolled
    // there, then fades in: no flash of the top of the page, no visible jump.
    const [ready, setReady] = useState(!restoreY);
    // An image-only page waits for its decoded bitmap to display before reporting
    // ready, so tab hand-offs keep the neighbour panel up until the new image is painted.
    const imageUri = lines.length === 1 && lines[0].kind === 'image' ? lines[0].uri : null;
    const [loadedImageUri, setLoadedImageUri] = useState<string | null>(null);
    const imageReady = !imageUri || loadedImageUri === imageUri;
    const onImageReady = useCallback((uri: string) => setLoadedImageUri(uri), []);
    useImperativeHandle(
      ref,
      () =>
        ({
          scrollToOffset: (params: { offset: number; animated?: boolean }) => list.current?.scrollToOffset(params),
          scrollToEnd: (params?: { animated?: boolean }) => list.current?.scrollToEnd(params),
          scrollToIndex: (params: {
            index: number;
            animated?: boolean;
            viewOffset?: number;
            viewPosition?: number;
          }) => {
            const mapped = lineToDisplayRef.current[params.index] ?? params.index;
            list.current?.scrollToIndex({ ...params, index: mapped });
          },
        }) as FlatList<Line>,
      [list],
    );
    // On a stream, end the viewport right above the navigator/input/keyboard so older
    // content clips at the top and the newest lines are never covered.
    const viewportOcclusionStyle = useAnimatedStyle(() => {
      if (!follow || !navTop) return { paddingBottom: 0 };
      const maxPad = Math.max(0, screenH - insets.top - 24);
      return { paddingBottom: Math.min(maxPad, Math.max(0, navTop.get())) };
    });
    // Add scrollable space after the page instead of shrinking its viewport. This lets
    // short pages scroll their final lines above the floating navigator on narrow screens.
    const contentOcclusionStyle = useAnimatedStyle(() => {
      if (!reserveNavigatorSpace || !navTop) return { height: 0 };
      const maxPad = Math.max(0, screenH - insets.top - 24);
      return { height: Math.min(maxPad, Math.max(0, navTop.get())) };
    });
    // Follow the viewport resize on the same UI-thread frame (no lag behind keyboard/peel).
    useAnimatedReaction(
      () => (follow && navTop ? navTop.get() : -1),
      (top, prev) => {
        if (top < 0 || prev === null || top === prev || !atEndSV.get()) return;
        const h = contentHSV.get();
        if (!h) return;
        const maxPad = Math.max(0, screenH - insets.top - 24);
        const pad = Math.min(maxPad, Math.max(0, top));
        scrollTo(list, 0, Math.max(0, h - (screenH - pad)), false);
      },
    );
    useEffect(() => {
      if (ready && imageReady) {
        onReady?.();
        reportFits();
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready, imageReady]);
    useEffect(() => {
      if (!imageUri || imageReady) return;
      const fallback = setTimeout(() => setLoadedImageUri(imageUri), 600);
      return () => clearTimeout(fallback);
    }, [imageUri, imageReady]);
    // Split view: focusing an already-mounted pane attaches onFits without remounting or re-laying out.
    useEffect(() => {
      if (!onFits) {
        lastFits.current = null;
        return;
      }
      reportFits();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [onFits]);
    useEffect(() => {
      if (ready) return;
      const fallback = setTimeout(() => setReady(true), 450); // short pages never get tall enough
      return () => clearTimeout(fallback);
    }, [ready]);

    // Auto-load visible media cards as they scroll into view (stable refs required by FlatList).
    const onAutoMediaRef = useRef(onAutoMedia);
    onAutoMediaRef.current = onAutoMedia;
    const visibleMediaRef = useRef<Set<string>>(new Set());
    const triggerVisibleMedia = useCallback(() => {
      const fn = onAutoMediaRef.current;
      if (!fn) return;
      for (const href of visibleMediaRef.current) fn(href);
    }, []);
    const onViewableItemsChanged = useRef(
      ({ viewableItems }: { viewableItems: Array<{ item: DisplayItem }> }) => {
        const next = new Set<string>();
        for (const v of viewableItems) {
          if (v.item?.kind !== 'single' || v.item.line.kind !== 'link') continue;
          const href = v.item.line.href ?? v.item.line.url;
          if (mediaKindOf(href)) next.add(href);
        }
        visibleMediaRef.current = next;
        const fn = onAutoMediaRef.current;
        if (!fn) return;
        for (const href of next) fn(href);
      },
    ).current;
    // Turning auto-load on while a page is open immediately loads media already on screen.
    useEffect(() => {
      if (onAutoMedia) triggerVisibleMedia();
    }, [onAutoMedia, triggerVisibleMedia]);

    const ctx = useMemo<Ctx>(
      () => ({ t, pageHost, pageScheme, tabSwipeGesture, visited, onMedia, onAutoMedia, onView, onLink, onInputRequest, onLinkMenu, onSaveFile, onAddToFeed, find, onSelectText, inlineMedia, mediaRef, mediaDimsRef, onImageReady }),
      [t, pageHost, pageScheme, tabSwipeGesture, visited, onMedia, onAutoMedia, onView, onLink, onInputRequest, onLinkMenu, onSaveFile, onAddToFeed, find, onSelectText, inlineMedia, mediaRef, mediaDimsRef, onImageReady],
    );
    const gopherPage = lines.length > 0 && lines.every((l) => (l as any).gopher || l.kind === 'notice');
    // Keep ANSI art mounted across long scrolls so returning to it never remounts and hitches mid-fling.
    const hasAnsiArt = useMemo(
      () => lines.some((l) => l.kind === 'pre' && hasAnsi(l.text)),
      [lines],
    );
    const renderItem = useCallback(
      ({ item }: { item: DisplayItem }) =>
        item.kind === 'quoteGroup' ? (
          <QuoteBlock entries={item.entries} ctx={ctx} />
        ) : (
          <GemLine line={item.line} index={item.index} ctx={ctx} media={mediaRef.current} />
        ),
      [ctx],
    );

    if (gopherPage) {
      return (
        <Animated.View style={[styles.fill, { opacity: ready ? 1 : 0 }, viewportOcclusionStyle]}>
          <Animated.ScrollView
            ref={vScroll as any}
            onScroll={onScroll}
            onScrollBeginDrag={onScrollBeginDrag}
            onScrollEndDrag={onScrollEndDrag}
            onMomentumScrollBegin={onMomentumScrollBegin}
            onMomentumScrollEnd={onMomentumScrollEnd}
            onTouchCancel={onTouchCancel}
            onTouchStart={onWebPullStart}
            onTouchMove={onWebPullMove}
            onTouchEnd={onWebPullEnd}
            scrollEventThrottle={16}
            contentContainerStyle={[styles.content, Platform.OS === 'web' && styles.webPageContent, contentStyle]}
            onLayout={(e) => {
              viewH.current = e.nativeEvent.layout.height;
              reportFits();
            }}
            onContentSizeChange={(_, h) => {
              contentH.current = h;
              contentHSV.set(h);
              reportFits();
              if (!restored.current && restoreY && h > restoreY) {
                restored.current = true;
                vScroll.current?.scrollTo?.({ y: restoreY, animated: false });
                requestAnimationFrame(() => setReady(true));
              } else if (!restored.current && !restoreY) {
                restored.current = true;
                setReady(true);
              }
            }}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                enabled={canRefresh && (pullEnabled || refreshing)}
                progressViewOffset={insets.top}
                colors={[t.accent]}
                progressBackgroundColor={t.chrome}
              />
            }
          >
            <PreScroll style={styles.gopherPageScroll} label="Gopher page" tabSwipeGesture={ctx.tabSwipeGesture}>
              <View style={[styles.gopherPageWrap, Platform.OS === 'web' && styles.webPreBlock, { backgroundColor: t.surface, borderColor: t.border }]}>
                {lines.map((item, index) => (
                  <GopherRow key={index} line={item} index={index} ctx={ctx} />
                ))}
              </View>
            </PreScroll>
            <Animated.View style={contentOcclusionStyle} />
          </Animated.ScrollView>
        </Animated.View>
      );
    }

    const feedHeader =
      feedChip && onAddToFeed ? (
        <View style={styles.feedChipClip}>
          <Pressable
            onPress={() => onAddToFeed(feedChip.url)}
            android_ripple={{ color: t.ripple }}
            accessibilityRole="button"
            accessibilityLabel={feedChip.added ? 'Update feed in Joonkiri' : 'Add to feed'}
            style={[styles.notice, styles.feedChip, { backgroundColor: t.surface }]}
          >
            <FireflyIcon size={15} color={t.accent} />
            <Text style={[styles.feedChipText, { color: t.fg }]}>
              {feedChip.added ? 'In Joonkiri' : 'Add to feed'}
            </Text>
          </Pressable>
        </View>
      ) : undefined;

    return (
      <Animated.View
        {...webContextMenu}
        style={[styles.fill, { opacity: ready || showWhileRestoring ? 1 : 0 }, viewportOcclusionStyle]}
      >
        <Animated.FlatList
          ref={list as any}
          style={Platform.OS === 'web' ? styles.webPageScroller : undefined}
          data={displayItems}
          extraData={ctx}
          ListHeaderComponent={feedHeader}
          keyExtractor={(item) => (item.kind === 'quoteGroup' ? `q-${item.entries[0].index}` : String(item.index))}
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentContainerStyle={[styles.content, Platform.OS === 'web' && styles.webPageContent, contentStyle]}
          ListFooterComponent={<Animated.View style={contentOcclusionStyle} />}
          contentOffset={restoreY ? { x: 0, y: restoreY } : undefined}
          renderItem={renderItem}
          initialNumToRender={hasAnsiArt ? Math.min(displayItems.length, 500) : restoreY ? 200 : 24}
          maxToRenderPerBatch={16}
          updateCellsBatchingPeriod={32}
          windowSize={hasAnsiArt ? 1000 : 9}
          // Keep every row mounted and its native view attached on ANSI-art pages so
          // scrolling back to the art never pays a mount / render / re-attach cost.
          removeClippedSubviews={hasAnsiArt ? false : undefined}
          viewabilityConfig={MEDIA_VIEWABILITY}
          onViewableItemsChanged={onViewableItemsChanged}
          // No removeClippedSubviews: on Android, rows it re-attached after scrolling sometimes
          // ignored taps until the list laid out again (links that "didn't click"). The list
          // already only keeps windowSize screens of rows mounted.
          // Returning to a page: jump to the saved position as soon as there's room, then reveal.
          onScrollBeginDrag={onScrollBeginDrag}
          onScrollEndDrag={onScrollEndDrag}
          onMomentumScrollBegin={onMomentumScrollBegin}
          onMomentumScrollEnd={onMomentumScrollEnd}
          onTouchCancel={onTouchCancel}
          onTouchStart={onWebPullStart}
          onTouchMove={onWebPullMove}
          onTouchEnd={onWebPullEnd}
          onLayout={(e) => {
            const nextH = e.nativeEvent.layout.height;
            const resized = viewH.current > 0 && Math.abs(nextH - viewH.current) > 0.5;
            viewH.current = nextH;
            reportFits();
            if (follow && restored.current && atEnd.current && resized) list.current?.scrollToEnd({ animated: false });
          }}
          onContentSizeChange={(_, h) => {
            contentH.current = h;
            contentHSV.set(h);
            reportFits();
            if (follow && atEnd.current) list.current?.scrollToEnd({ animated: true });
            if (!restored.current && restoreY && h > restoreY) {
              restored.current = true;
              list.current?.scrollToOffset({ offset: restoreY, animated: false });
              requestAnimationFrame(() => setReady(true));
            }
          }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              enabled={canRefresh && (pullEnabled || refreshing)}
              progressViewOffset={insets.top} // clear the status bar fill sitting above the list
              colors={[t.accent]} // the spinning arc: theme accent (Material You / site colours)
              progressBackgroundColor={t.chrome} // its disc: the navigator's surface colour
            />
          }
          // Find in page jumps to lines that may not be rendered yet: estimate, then retry.
          onScrollToIndexFailed={(info) => {
            list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
            setTimeout(
              () => list.current?.scrollToIndex({ index: info.index, viewPosition: 0.3, animated: true }),
              120,
            );
          }}
        />
      </Animated.View>
    );
  }),
);

/**
 * Sideways scrolling for preformatted text. The nested pan blocks the page-level tab
 * swipe for any drag that starts in this box, even when the text fits. A vertical drag
 * never activates this pan, so the page's native vertical scroll remains available.
 */
function PreScroll({
  style,
  label,
  tabSwipeGesture,
  children,
}: {
  style: object;
  label?: string;
  tabSwipeGesture?: PanGesture;
  children: React.ReactNode;
}) {
  const ref = useAnimatedRef<Animated.ScrollView>();
  const [viewportWidth, setViewportWidth] = useState(0);
  const x = useSharedValue(0);
  const start = useSharedValue(0);
  const max = useSharedValue(0);
  const viewW = useSharedValue(0);
  const contentW = useSharedValue(0);
  useAnimatedReaction(
    () => x.get(),
    (offset, prev) => {
      if (prev === null || offset === prev) return;
      scrollTo(ref, offset, 0, false);
    },
  );
  const pan = usePanGesture({
    // Keep this recognizer active over the whole preformatted box. When it fits,
    // horizontal drags still belong here rather than accidentally changing tabs.
    // A wide block owns horizontal drags. The page-level tab swipe waits to see
    // whether this pan fails (for example, because the user is scrolling vertically).
    block: tabSwipeGesture,
    // A slightly wider dead zone keeps small reading gestures from nudging ASCII
    // art and Gopher/Nex menus sideways. Matching failOffsetY with the page's tab
    // swipe ([-10, 10]) lets vertical scrolls fail both recognizers immediately so
    // sideways drift mid-scroll can never steal vertical scrolling or switch tabs.
    activeOffsetX: [-16, 16],
    failOffsetY: [-10, 10],
    onBegin: () => {
      'worklet';
      cancelAnimation(x); // a touch stops a glide, as native scrolling does
      start.set(x.get());
    },
    onUpdate: (e) => {
      'worklet';
      x.set(Math.min(max.get(), Math.max(0, start.get() - e.translationX * 0.9)));
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled && max.get() > 1) x.set(withDecay({ velocity: -e.velocityX, clamp: [0, max.get()] }));
    },
  });
  const scrollView = (
      <Animated.ScrollView
        ref={ref}
        horizontal
        scrollEnabled={Platform.OS === 'web'} // browsers own two-finger/trackpad horizontal scrolling
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={Platform.OS === 'web' ? { width: '100%', minWidth: '100%', flexGrow: 1, alignItems: 'stretch' } as any : undefined}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          if (Platform.OS !== 'web') setViewportWidth((prev) => (Math.abs(prev - w) < 0.5 ? prev : w));
          viewW.set(w);
          max.set(Math.max(0, contentW.get() - w));
        }}
        onContentSizeChange={(w) => {
          contentW.set(w);
          max.set(Math.max(0, w - viewW.get()));
        }}
        style={Platform.OS === 'web' ? [style, { width: '100%', minWidth: 0, alignSelf: 'stretch', overflowX: 'auto', overflowY: 'hidden', touchAction: 'pan-x pan-y', overscrollBehaviorX: 'contain' } as any] : style}
        accessibilityLabel={label}
      >
        {/* Keep the scroll content and its block backgrounds at the reading width.
            The preformatted Text itself owns any intrinsic width and horizontal overflow. */}
        <View style={Platform.OS === 'web' ? { width: '100%', minWidth: '100%', flexGrow: 1, alignSelf: 'stretch', boxSizing: 'border-box' } as any : { minWidth: viewportWidth }}>{children}</View>
      </Animated.ScrollView>
  );
  return Platform.OS === 'web' ? scrollView : <GestureDetector gesture={pan}>{scrollView}</GestureDetector>;
}

// Material 3 type scale: headline/title roles for headings, bodyLarge for text (5 levels for Scrolltext/Markdown).
const HEADINGS = {
  1: { size: 28, line: 36, weight: '400' },
  2: { size: 22, line: 28, weight: '500' },
  3: { size: 18, line: 24, weight: '500' },
  4: { size: 16, line: 22, weight: '600' },
  5: { size: 14, line: 20, weight: '600' },
} as const;

// JetBrains Mono's full-block and box-drawing glyphs span y=-300..1020 (1.32× em).
// Keep line height just under 1.32× (floored) so adjacent ASCII-art rows touch with no gap.
function monoMetrics(t: Theme) {
  const fontSize = 14 * t.scale;
  return { fontSize, lineHeight: Math.floor(fontSize * 1.31) };
}

function contextPoint(event: any) {
  const native = event.nativeEvent ?? event;
  return { x: native.clientX ?? native.pageX ?? 0, y: native.clientY ?? native.pageY ?? 0 };
}

function webLinkContextMenu(ctx: Ctx, href: string, label: string): object {
  if (Platform.OS !== 'web') return {};
  return {
    onContextMenu: (event: any) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      ctx.onLinkMenu(href, label, contextPoint(event));
    },
  };
}

function GopherRow({ line, index, ctx }: { line: Line; index: number; ctx: Ctx }) {
  const { t, visited } = ctx;
  const s = t.scale;
  const { fontSize, lineHeight: h } = monoMetrics(t);
  const text = line.kind === 'link' ? line.label : (line as any).text ?? '';
  const shown = text === '' ? ' ' : text;
  const isLink = line.kind === 'link';
  const href = isLink ? (line.href ?? line.url) : '';
  const scheme = href.split(':')[0].toLowerCase();
  const icon: LinkIcon | null = !isLink
    ? null
    : scheme === 'gopher' || scheme === 'gopher+' || scheme === 'gophers'
      ? gopherIcon(href)
      : protocolIcon(scheme);
  const isVisited = isLink && visited.has(visitKey(href));

  const content = (
    <>
      <View style={[styles.gopherIconCell, { width: Math.ceil(24 * s), height: h }, isVisited && styles.visited]}>
        {icon ? (
          icon.set === 'mci' ? (
            <MaterialCommunityIcons name={icon.name} size={13 * s} color={t.muted} />
          ) : (
            <Ionicons name={icon.name} size={12 * s} color={t.muted} />
          )
        ) : null}
      </View>
      <Text
        numberOfLines={1}
        ellipsizeMode="clip"
        style={[styles.gopherLineText, { color: isLink ? t.accent : t.fg, fontSize, lineHeight: h }, Platform.OS === 'web' && styles.webPreformattedBlock, isVisited && styles.visited]}
      >
        {hasAnsi(text) ? <Ansi text={shown} t={t} /> : <Highlight text={shown} find={ctx.find} index={index} t={t} />}
      </Text>
    </>
  );

  if (isLink) {
    return (
      <Pressable
        {...(webLinkContextMenu(ctx, href, stripAnsi(line.label)) as any)}
        onPress={() => ctx.onLink(href)}
        onLongPress={(e) => {
          hapticTick();
          ctx.onLinkMenu(href, stripAnsi(line.label), { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })
        }}
        android_ripple={{ color: t.ripple }}
        accessibilityRole="link"
        accessibilityHint={href}
        style={[styles.gopherRow, { height: h }, Platform.OS === 'web' && styles.webPreBlock]}
      >
        {content}
      </Pressable>
    );
  }

  return (
    <Pressable onLongPress={() => { hapticTick(); ctx.onSelectText?.(index) }} style={[styles.gopherRow, { height: h }, Platform.OS === 'web' && styles.webPreBlock]}>
      {content}
    </Pressable>
  );
}

const GemLine = memo(function GemLine({ line, index, ctx, media }: { line: Line; index: number; ctx: Ctx; media: Record<string, MediaState> }) {
  const { t } = ctx;
  const s = t.scale;
  const body: TextStyle = { color: t.fg, fontSize: 16 * s, lineHeight: 24 * s, letterSpacing: 0.15 };
  const hi = (text: string, fmt?: TextFormat, fontSize: number = body.fontSize as number) =>
    fmt ? (
      <RichText text={text} fmt={fmt} find={ctx.find} index={index} t={t} onLink={ctx.onLink} fontSize={fontSize} />
    ) : (
      <Highlight text={text} find={ctx.find} index={index} t={t} />
    );
  switch (line.kind) {
    case 'heading': {
      const h = HEADINGS[line.level];
      const headingText = (
        <Text
          onLongPress={() => { hapticTick(); ctx.onSelectText?.(index) }}
          accessibilityRole="header"
          style={{
            color: line.level === 3 ? t.accent : line.level === 5 ? t.muted : t.fg,
            fontSize: h.size * s,
            lineHeight: h.line * s,
            fontWeight: h.weight,
            marginTop: line.level === 1 ? 20 : 16,
            marginBottom: 6,
          }}
        >
          {line.anchor && (
            <Text style={{ color: t.muted, fontWeight: '400', fontSize: Math.round(h.size * 0.78) * s }}>
              {line.anchor}{'  '}
            </Text>
          )}
          {hi(line.text, line.fmt, h.size * s)}
        </Text>
      );
      if (ctx.pageScheme === 'joon' && line.level === 1 && line.text.startsWith('Joonkiri')) {
        return (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ marginTop: 14 }}>
              <FireflyIcon size={Math.round(24 * s)} color={t.accent} />
            </View>
            {headingText}
          </View>
        );
      }
      return headingText;
    }
    case 'link':
      return <LinkLine line={line} index={index} ctx={ctx} body={body} media={media} />;
    case 'list': {
      const depth = line.depth ?? 0;
      const bullet =
        line.checked !== undefined ? null : line.marker ?? (depth === 0 ? '•' : depth === 1 ? '◦' : '▪');
      return (
        <View style={[styles.listRow, { paddingLeft: 4 + depth * 18 }]}>
          {line.checked !== undefined ? (
            <Ionicons
              name={line.checked ? 'checkbox-outline' : 'square-outline'}
              size={17 * s}
              color={line.checked ? t.accent : t.muted}
              style={{ marginTop: Math.round(3 * s) }}
            />
          ) : (
            <Text style={[body, { color: t.accent, minWidth: line.marker ? 18 * s : undefined }]}>{bullet}</Text>
          )}
          <Text onLongPress={() => { hapticTick(); ctx.onSelectText?.(index) }} style={[body, styles.flex]}>
            {hi(line.text, line.fmt)}
          </Text>
        </View>
      );
    }
    case 'quote':
      return <QuoteBlock entries={[{ line, index }]} ctx={ctx} />;
    case 'hr':
      return <View style={[styles.hr, { backgroundColor: t.border }]} />;
    case 'table':
      return <TableBlock line={line} index={index} ctx={ctx} />;
    case 'pre': {
      const { fontSize, lineHeight } = monoMetrics(t);
      const ansi = hasAnsi(line.text);
      return (
        <View style={styles.preWrap}>
          {!!line.alt && (
            <Text style={[styles.alt, { color: t.muted }]}>
              <EmojiText text={line.alt} monochrome={t.monochromeEmoji} />
            </Text>
          )}
          <PreScroll style={styles.gopherPageScroll} label={line.alt || undefined} tabSwipeGesture={ctx.tabSwipeGesture}>
            <View style={[styles.preBlockWrap, Platform.OS === 'web' && styles.webPreBlock, { backgroundColor: t.surface, borderColor: t.border }]}>
              {ansi ? (
                <AnsiBlock
                  text={line.text}
                  t={t}
                  fontSize={fontSize}
                  lineHeight={lineHeight}
                  index={index}
                  onSelectText={ctx.onSelectText}
                />
              ) : (
                <Text
                  onLongPress={() => { hapticTick(); ctx.onSelectText?.(index) }}
                  textBreakStrategy="simple"
                  android_hyphenationFrequency="none"
                  style={[styles.gopherLineText, { color: t.fg, fontSize, lineHeight, paddingHorizontal: 12 }, Platform.OS === 'web' && styles.webPreformattedBlock]}
                >
                  {hi(line.text)}
                </Text>
              )}
            </View>
          </PreScroll>
        </View>
      );
    }
    case 'welcome':
      return <Welcome t={t} onLink={ctx.onLink} />;
    case 'notice':
      return (
        <View style={[styles.notice, { backgroundColor: t.surface }]}>
          <Ionicons name="time-outline" size={15} color={t.muted} />
          <Text style={{ color: t.muted, fontSize: 13 }}>{line.text}</Text>
        </View>
      );
    case 'image': {
      const image = (
        <FittedImage
          uri={line.uri}
          style={ctx.inlineMedia ? styles.inlineImage : styles.image}
          mutedColor={t.muted}
          onPress={() => ctx.onView(line.uri)}
          onLongPress={
            line.url && line.base64
              ? (e) => { hapticTick(); ctx.onLinkMenu(line.url!, fileName(line.url!), { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }) }
              : undefined
          }
          onReady={ctx.onImageReady ? () => ctx.onImageReady!(line.uri) : undefined}
        />
      );
      if (ctx.inlineMedia) {
        return (
          <View style={styles.inlineWrap}>
            {!!line.alt && (
              <Text style={[styles.inlineAlt, { color: t.muted }]}>
                <EmojiText text={line.alt} monochrome={t.monochromeEmoji} />
              </Text>
            )}
            {image}
          </View>
        );
      }
      return (
        <View>
          {image}
          {!!line.alt && (
            <Text style={[styles.alt, { color: t.muted, marginTop: 4 }]}>
              <EmojiText text={line.alt} monochrome={t.monochromeEmoji} />
            </Text>
          )}
        </View>
      );
    }
    case 'audio': {
      const player = <AudioPlayerView t={t} base64={line.base64} mime={line.mime} inline />;
      if (ctx.inlineMedia) {
        return (
          <View style={styles.inlineWrap}>
            {player}
          </View>
        );
      }
      return (
        <View style={[styles.audioPage, { backgroundColor: t.surface }]}>
          <View style={styles.audioHead}>
            <Text numberOfLines={1} style={[styles.fileName, styles.flex, { color: t.fg }]}>
              {fileName(line.url)}
            </Text>
            <Button
              t={t}
              variant="tonal"
              label="Save"
              icon="download-outline"
              onPress={() => ctx.onSaveFile({ kind: 'file', url: line.url, mime: line.mime, base64: line.base64 })}
            />
          </View>
          {player}
        </View>
      );
    }
    case 'video': {
      const video = (
        <VideoPlayerView
          base64={line.base64}
          mime={line.mime}
          mutedColor={t.muted}
          style={ctx.inlineMedia ? styles.inlineVideo : styles.image}
          onLongPress={(e) => {
            hapticTick();
            ctx.onLinkMenu(line.url, fileName(line.url), { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })
          }}
          inline
        />
      );
      if (ctx.inlineMedia) {
        return (
          <View style={styles.inlineWrap}>
            {video}
          </View>
        );
      }
      return (
        <VideoPlayerView
          base64={line.base64}
          mime={line.mime}
          mutedColor={t.muted}
          style={styles.image}
          onLongPress={(e) => {
            hapticTick();
            ctx.onLinkMenu(line.url, fileName(line.url), { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })
          }}
        />
      );
    }
    case 'file': {
      const isFeed = !!ctx.onAddToFeed && isFeedPayload(line.mime, undefined, line.base64);
      return (
        <View style={[styles.file, { backgroundColor: t.surface }]}>
          {isFeed ? (
            <FireflyIcon size={26} color={t.accent} />
          ) : (
            <Ionicons name="document-outline" size={28} color={t.accent} />
          )}
          <View style={styles.flex}>
            <Text numberOfLines={1} style={[styles.fileName, { color: t.fg }]}>
              {fileName(line.url)}
            </Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>
              {line.mime.split(';')[0]} · {formatBytes((line.base64.length * 3) / 4)}
            </Text>
          </View>
          {isFeed && (
            <Button t={t} variant="tonal" label="Add to Feed" onPress={() => ctx.onAddToFeed!(line.url)} />
          )}
          <Button t={t} variant="tonal" label="Save" icon="download-outline" onPress={() => ctx.onSaveFile(line)} />
        </View>
      );
    }
    default:
      // Empty gemtext lines are paragraph spacing. An empty Text collapses on
      // the web, unlike Android's Text view, so keep its body-line height explicit.
      if (line.text === '') {
        return <View style={{ height: body.lineHeight, flexShrink: 0 }} />;
      }
      if (line.subtitle) {
        return (
          <Text
            onLongPress={() => { hapticTick(); ctx.onSelectText?.(index) }}
            style={[body, { color: t.muted, fontSize: 17 * s, lineHeight: 24 * s, marginBottom: 4 }]}
          >
            {hi(line.text, line.fmt, 17 * s)}
          </Text>
        );
      }
      return (
        <Text onLongPress={() => { hapticTick(); ctx.onSelectText?.(index) }} style={body}>
          {hasAnsi(line.text) ? <Ansi text={line.text} t={t} /> : hi(line.text, line.fmt)}
        </Text>
      );
  }
});

/**
 * A link, Lagrange-style: an icon for what it leads to, the host when it leaves
 * this capsule, dimmed once visited. Image links open inline below themselves.
 * Long-press for copy/share.
 */
function LinkLine({
  line,
  index,
  ctx,
  body,
  media,
}: {
  line: Extract<Line, { kind: 'link' }>;
  index: number;
  ctx: Ctx;
  body: TextStyle;
  media: Record<string, MediaState>;
}) {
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
        media={media[href]}
        inlineMedia={ctx.inlineMedia}
        onToggle={() => ctx.onMedia(href)}
        onMenu={(at) => ctx.onLinkMenu(href, line.label, at)}
        onView={ctx.onView}
        onAutoMedia={ctx.onAutoMedia}
        mediaDimsRef={ctx.mediaDimsRef}
      />
    );
  }
  const scheme = href.split(':')[0].toLowerCase();
  const smol =
    scheme === 'gemini' ||
    scheme === 'titan' ||
    scheme === 'gopher' ||
    scheme === 'gopher+' ||
    scheme === 'gophers' ||
    scheme === 'finger' ||
    scheme === 'spartan' ||
    scheme === 'nex' ||
    scheme === 'guppy' ||
    scheme === 'scroll' ||
    scheme === 'misfin'; // opens in Joon
  const host = smol ? displayUrl(href).host : '';
  const otherCapsule = smol && host !== ctx.pageHost;
  const visited = ctx.visited.has(visitKey(href));
  const gopher = !!line.gopher;
  const leading = !gopher && t.emojiLinkIcons ? splitLeadingEmoji(line.label) : null;
  const label = leading ? leading.rest : line.label;
  const sameCapsule =
    (scheme === 'gemini' || scheme === 'spartan' || scheme === 'nex' || scheme === 'guppy' || scheme === 'scroll') &&
    scheme === ctx.pageScheme &&
    host === ctx.pageHost;
  const icon: LinkIcon =
    scheme === 'gopher' || scheme === 'gopher+' || scheme === 'gophers'
      ? gopherIcon(href)
      : sameCapsule
        ? { set: 'ion', name: 'arrow-forward' }
        : protocolIcon(scheme);
  const gopherBody: TextStyle = {
    color: t.fg,
    fontSize: 13 * t.scale,
    lineHeight: Math.round(13 * t.scale * 1.3),
    fontFamily: MONO,
  };

  if (gopher) {
    return <View />; // gopher menus render via GopherContentLine/GopherIconCell
  }

  return (
    <View>
      <View style={styles.linkClip}>
        <Pressable
        {...(webLinkContextMenu(ctx, href, line.label) as any)}
          onPress={() => (line.input ? ctx.onInputRequest?.(href, line.label) : ctx.onLink(href))}
          onLongPress={(e) => { hapticTick(); ctx.onLinkMenu(href, line.label, { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }) }}
          android_ripple={{ color: t.ripple }}
          accessibilityRole="link"
          accessibilityHint={href}
          style={styles.link}
        >
          <View style={[styles.linkIcon, { minWidth: Math.ceil(20 * t.scale) }, visited && styles.visited]}>
            {leading ? (
              <Text
                style={{
                  color: t.accent,
                  fontSize: 15 * t.scale,
                  lineHeight: 20 * t.scale,
                  includeFontPadding: false,
                }}
              >
                <EmojiText text={leading.emoji} monochrome={t.monochromeEmoji} />
              </Text>
            ) : icon.set === 'mci' ? (
              <MaterialCommunityIcons name={icon.name} size={17 * t.scale} color={t.accent} />
            ) : (
              <Ionicons name={icon.name} size={16 * t.scale} color={t.accent} />
            )}
          </View>
          <Text style={[body, styles.flex, visited && styles.visited]}>
            <Text style={[styles.linkText, { color: t.accent }]}>
              <Highlight text={label} find={ctx.find} index={index} t={t} />
            </Text>
            {!!line.meta && (
              <Text style={{ color: t.muted, fontSize: 13 * t.scale }}>
                {'  '}
                {line.meta}
              </Text>
            )}
            {(otherCapsule || (scheme !== 'gemini' && scheme !== 'joon')) && (
              <Text style={{ color: t.muted, fontSize: 13 * t.scale }}>
                {'  '}
                {smol ? (scheme === 'gemini' ? host : `${scheme} · ${host}`) : scheme}
              </Text>
            )}
          </Text>
        </Pressable>
      </View>
      {!!line.desc && (
        <Text
          onLongPress={() => { hapticTick(); ctx.onSelectText?.(index) }}
          style={[
            body,
            {
              color: t.muted,
              fontSize: 14 * t.scale,
              lineHeight: 20 * t.scale,
              paddingLeft: Math.ceil(20 * t.scale) + 10,
              paddingBottom: 4,
              marginTop: -2,
            },
          ]}
        >
          <Highlight text={line.desc} find={ctx.find} index={index} t={t} />
        </Text>
      )}
    </View>
  );
}

// The app icon's moon on a transparent layer (it fills the middle half of the image).
const MOON = require('../../assets/moon.png');
const GITHUB_BADGE = require('../../images/badge_github.png');
const OBTAINIUM_BADGE = require('../../images/badge_obtainium.png');
const FDROID_BADGE = require('../../images/badge_fdroid.png');
const OBTAINIUM_URL = 'https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22space.scientiac.joon%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fscientiac%2Fjoon%22%2C%22author%22%3A%22scientiac%22%2C%22name%22%3A%22Joon%22%7D';
const GITHUB_RELEASES_URL = 'https://github.com/scientiac/joon/releases/latest';

/** The built-in new-tab page: the moon, the name, and one line of guidance. */
const PROTOCOL_GUIDES = [
  ['Gemini', 'gemini://3o14.com/'],
  ['Titan', 'gemini://transjovian.org/titan'],
  ['Gopher', 'gopher://3o14.com/1/~scientiac'],
  ['Gopher+', 'gopher://3o14.com/1/~scientiac'],
  ['Gophers', 'gopher://3o14.com/1/~scientiac'],
  ['Finger', 'finger://3o14.com/scientiac'],
  ['Spartan', 'spartan://3o14.com/'],
  ['Nex', 'nex://3o14.com/~scientiac'],
  ['Guppy', 'guppy://3o14.com/'],
  ['Scroll', 'scroll://3o14.com/'],
  ['Misfin', 'gemini://misfin.org/specification.gmi'],
] as const;

function Welcome({ t, onLink }: { t: Theme; onLink: (url: string) => void }) {
  const { height } = useWindowDimensions();
  const [downloadingApk, setDownloadingApk] = useState(false);
  const installAndroid = () => {
    if (Platform.OS !== 'web') return;
    setDownloadingApk(true);
    void fetch('https://api.github.com/repos/scientiac/joon/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' },
    }).then(async (response) => {
      if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
      const release = await response.json();
      const apk = release.assets?.find((asset: { name?: string }) => asset.name?.toLowerCase().endsWith('.apk'));
      if (!apk?.browser_download_url) throw new Error('The latest release has no APK asset.');
      window.location.assign(apk.browser_download_url);
    }).catch(() => {
      // The release page remains useful if GitHub's API is rate limited or unavailable.
      window.location.assign('https://github.com/scientiac/joon/releases/latest');
    }).finally(() => setDownloadingApk(false));
  };
  return (
    <View style={[styles.welcome, { minHeight: height * 0.85 }]}>
      <Image source={MOON} style={styles.welcomeMoon} accessible={false} fadeDuration={0} />
      <Text style={[styles.welcomeTitle, { color: t.fg }]}>Joon</Text>
      <Text style={[styles.welcomeText, { color: t.muted }]}>Explore the smolweb.</Text>
      <View style={styles.protocolGuide}>
        <View style={styles.protocolGuideLinks}>
          {PROTOCOL_GUIDES.map(([label, url]) => (
            <Pressable key={label} accessibilityRole="link" accessibilityLabel={`${label} protocol guide`} onPress={() => onLink(url)} style={styles.protocolGuideLink}>
              <Text style={[styles.protocolGuideText, { color: t.accent }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      {Platform.OS === 'web' && (
        <View style={styles.proxyNote}>
          <View style={styles.proxyNoteTape} />
          <Text style={styles.proxyNoteTitle}>A little heads-up</Text>
          <Text style={styles.proxyNoteText}>
            The web app’s proxy runs on my phone, so it only works when I’m online and my battery’s holding up. That can make the web version a bit unreliable. For the most dependable Joon experience, I recommend the Android app.
          </Text>
        </View>
      )}
      {Platform.OS === 'web' ? (
        <View style={styles.androidInstall}>
          <View style={styles.androidInstallActions}>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Get Joon on Obtainium"
              onPress={() => window.location.assign(OBTAINIUM_URL)}
            >
              <Image source={OBTAINIUM_BADGE} style={styles.storeBadge} resizeMode="contain" />
            </Pressable>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="View the latest Joon release on GitHub"
              onPress={() => window.location.assign(GITHUB_RELEASES_URL)}
            >
              <Image source={GITHUB_BADGE} style={styles.storeBadge} resizeMode="contain" />
            </Pressable>
            <View style={styles.fdroidBadgeGroup}>
              <Pressable
                accessibilityRole="text"
                accessibilityLabel="F-Droid after 4 more months of maintenance"
                accessibilityState={{ disabled: true }}
                disabled
              >
                <Image source={FDROID_BADGE} style={[styles.storeBadge, styles.disabledStoreBadge]} resizeMode="contain" />
              </Pressable>
              <View pointerEvents="none" style={styles.fdroidNote}>
                <View style={styles.fdroidNoteTape} />
                <Text style={styles.fdroidNoteText}>After 4 more months</Text>
              </View>
            </View>
          </View>
        </View>
      ) : (
        <Button
          t={t}
          label="Install on Android"
          icon="download-outline"
          variant="tonal"
          loading={downloadingApk}
          onPress={installAndroid}
        />
      )}
      <Text style={[styles.welcomeText, { color: t.muted }]}>Not sure where to start?</Text> 
      <Text style={[styles.welcomeText, { color: t.muted }]}>Try `gemini://3o14.com` in the URL bar.</Text>
    </View>
  );
}

type LinkIcon =
  | { set: 'ion'; name: keyof typeof Ionicons.glyphMap }
  | { set: 'mci'; name: keyof typeof MaterialCommunityIcons.glyphMap };

function protocolIcon(scheme: string): LinkIcon {
  if (scheme === 'finger') return { set: 'mci', name: 'hand-pointing-right' };
  if (scheme === 'nex') return { set: 'mci', name: 'file-tree-outline' };
  if (scheme === 'guppy') return { set: 'mci', name: 'ip-network-outline' };
  if (scheme === 'scroll') return { set: 'mci', name: 'script-text-outline' };
  if (scheme === 'spartan') return { set: 'ion', name: 'shield-outline' };
  if (scheme === 'gemini') return { set: 'ion', name: 'planet-outline' };
  if (scheme === 'misfin' || scheme === 'mailto') return { set: 'ion', name: 'mail-outline' };
  if (scheme === 'titan') return { set: 'ion', name: 'cloud-upload-outline' };
  return { set: 'ion', name: 'globe-outline' };
}

/**
 * Gopher links say what they lead to in their item type (the first path character).
 * A menu is a gopherhole, so it gets a hole; other items keep what they are.
 */
function gopherIcon(href: string): LinkIcon {
  const type = href.replace(/^gopher[s+]?:\/\/[^/]*\/?/, '').charAt(0) || '1';
  switch (type) {
    case '1':
      return { set: 'mci', name: 'tunnel-outline' }; // a gopherhole (menu)
    case '0':
      return { set: 'ion', name: 'document-text-outline' }; // text
    case '7':
      return { set: 'ion', name: 'search-outline' }; // search
    case 'h':
      return { set: 'ion', name: 'globe-outline' }; // web page
    case '4':
    case '5':
    case '6':
    case '9':
      return { set: 'ion', name: 'download-outline' }; // binary file
    default:
      return { set: 'mci', name: 'tunnel-outline' };
  }
}

/**
 * Renders one or more consecutive quote lines in a quiet, Lagrange-inspired italic
 * tonal card (no side bar), with collapsed blank-line breaks and inset nested cards.
 */
const QuoteBlock = memo(function QuoteBlock({ entries, ctx }: { entries: QuoteEntry[]; ctx: Ctx }) {
  const { t } = ctx;
  const s = t.scale;
  const fontSize = 16 * s;
  const body: TextStyle = {
    color: t.muted,
    fontSize,
    lineHeight: 24 * s,
    letterSpacing: 0.15,
    fontStyle: 'italic',
  };
  const tree = useMemo(() => buildQuoteTree(entries, 1), [entries]);

  if (tree.length === 0) return <View style={{ height: Math.round(6 * s) }} />;

  const lineGap = Math.round(6 * s);
  const groupGap = Math.round(8 * s);
  const paraGap = Math.round(12 * s);

  const renderNodes = (nodes: QuoteNode[]): React.ReactNode =>
    nodes.map((node, i) => {
      if (node.kind === 'blank') return <View key={`b-${node.key}`} style={{ height: paraGap }} />;
      const prev = i > 0 ? nodes[i - 1] : undefined;
      const gap = !prev || prev.kind === 'blank' ? 0 : prev.kind === 'group' || node.kind === 'group' ? groupGap : lineGap;
      if (node.kind === 'group') {
        const inset = node.depth <= MAX_QUOTE_DEPTH_INDENT;
        return (
          <View
            key={`g-${node.depth}-${i}`}
            style={[
              inset && [styles.quoteNested, { borderColor: t.border }],
              gap > 0 && { marginTop: gap },
            ]}
          >
            {renderNodes(node.children)}
          </View>
        );
      }
      const { line, index } = node.entry;
      return (
        <Text
          key={index}
          onLongPress={() => { hapticTick(); ctx.onSelectText?.(index) }}
          style={[body, gap > 0 && { marginTop: gap }]}
        >
          {line.fmt ? (
            <RichText
              text={line.text}
              fmt={line.fmt}
              find={ctx.find}
              index={index}
              t={t}
              onLink={ctx.onLink}
              fontSize={fontSize}
              italicBase
            />
          ) : (
            <Highlight text={line.text} find={ctx.find} index={index} t={t} />
          )}
        </Text>
      );
    });

  return (
    <View style={[styles.quoteCard, { backgroundColor: t.chrome }]}>
      <Text
        accessible={false}
        importantForAccessibility="no"
        style={[
          styles.quoteMark,
          {
            color: t.accent,
            fontSize: Math.round(30 * s),
            lineHeight: Math.round(28 * s),
            marginTop: -Math.round(2 * s),
          },
        ]}
      >
        {'\u201C'}
      </Text>
      <View style={styles.quoteBody}>{renderNodes(tree)}</View>
    </View>
  );
});

/** Render Markdown or Scrolltext inline spans (code, bold, italic, strike, inline links). */
function RichText({
  text,
  fmt,
  find,
  index,
  t,
  onLink,
  fontSize,
  italicBase,
}: {
  text: string;
  fmt: TextFormat;
  find?: Find;
  index: number;
  t: Theme;
  onLink: (href: string) => void;
  fontSize: number;
  italicBase?: boolean;
}) {
  const spans = useMemo(() => parseInline(text, fmt), [text, fmt]);
  const codeSize = Math.round(fontSize * 0.9);
  const resolveItalic = (spanItalic?: boolean): 'italic' | 'normal' | undefined => {
    if (italicBase) return spanItalic ? 'normal' : 'italic';
    return spanItalic ? 'italic' : undefined;
  };
  return (
    <>
      {spans.map((span, i) => {
        if (span.kind === 'code') {
          return (
            <Text
              key={i}
              style={{
                fontFamily: MONO,
                fontSize: codeSize,
                fontWeight: '400',
                fontStyle: 'normal',
                backgroundColor: t.surface,
                color: t.fg,
              }}
            >
              {' '}
              <Highlight text={span.text} find={find} index={index} t={t} />
              {' '}
            </Text>
          );
        }
        if (span.kind === 'link') {
          return (
            <Text
              key={i}
              onPress={() => onLink(span.url)}
              style={{
                color: t.accent,
                fontWeight: span.bold ? '700' : '500',
                fontStyle: resolveItalic(span.italic),
                textDecorationLine: span.strike ? 'line-through' : 'underline',
              }}
            >
              <Highlight text={span.label} find={find} index={index} t={t} />
            </Text>
          );
        }
        return (
          <Text
            key={i}
            style={{
              fontWeight: span.bold ? '700' : undefined,
              fontStyle: resolveItalic(span.italic),
              textDecorationLine: span.strike ? 'line-through' : undefined,
            }}
          >
            <Highlight text={span.text} find={find} index={index} t={t} />
          </Text>
        );
      })}
    </>
  );
}

/** Horizontally scrollable GFM table with aligned columns and inline formatting in every cell. */
function TableBlock({ line, index, ctx }: { line: Extract<Line, { kind: 'table' }>; index: number; ctx: Ctx }) {
  const { t } = ctx;
  const s = t.scale;
  const cellFont = 14 * s;
  const cellLine = Math.round(20 * s);
  const colWidths = useMemo(() => {
    const count = line.headers.length;
    const widths: number[] = [];
    for (let c = 0; c < count; c++) {
      let maxLen = (line.headers[c] ?? '').length;
      for (const r of line.rows) maxLen = Math.max(maxLen, (r[c] ?? '').length);
      widths.push(Math.min(240 * s, Math.max(68 * s, Math.ceil(maxLen * 8.2 * s) + 24)));
    }
    return widths;
  }, [line.headers, line.rows, s]);

  const renderCell = (value: string, c: number, header: boolean) => {
    const textAlign = line.align?.[c] ?? 'left';
    return (
      <View
        key={c}
        style={[
          styles.tableCell,
          { width: colWidths[c] },
          c > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: t.border },
        ]}
      >
        <Text
          onLongPress={() => { hapticTick(); ctx.onSelectText?.(index) }}
          style={{
            color: t.fg,
            fontSize: cellFont,
            lineHeight: cellLine,
            fontWeight: header ? '600' : undefined,
            textAlign,
          }}
        >
          {line.fmt ? (
            <RichText
              text={value}
              fmt={line.fmt}
              find={ctx.find}
              index={index}
              t={t}
              onLink={ctx.onLink}
              fontSize={cellFont}
            />
          ) : (
            <Highlight text={value} find={ctx.find} index={index} t={t} />
          )}
        </Text>
      </View>
    );
  };

  return (
    <View style={styles.tableWrap}>
      <PreScroll style={styles.gopherPageScroll} label="Table" tabSwipeGesture={ctx.tabSwipeGesture}>
        <View style={[styles.tableCard, { borderColor: t.border }]}>
          <View style={[styles.tableRow, { backgroundColor: t.surface }]}>
            {line.headers.map((h, c) => renderCell(h, c, true))}
          </View>
          {line.rows.map((row, r) => (
            <View
              key={r}
              style={[styles.tableRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}
            >
              {row.map((cell, c) => renderCell(cell, c, false))}
            </View>
          ))}
        </View>
      </PreScroll>
    </View>
  );
}

/** Text with find-in-page matches marked; the active match stands out. */
function Highlight({ text, find, index, t }: { text: string; find?: Find; index: number; t: Theme }) {
  if (!find?.query) return <EmojiText text={text} monochrome={t.monochromeEmoji} />;
  const q = find.query.toLowerCase();
  const lower = text.toLowerCase();
  const parts: React.ReactNode[] = [];
  let from = 0;
  let occ = 0;
  for (let at = lower.indexOf(q); at !== -1; at = lower.indexOf(q, at + q.length)) {
    if (at > from)
      parts.push(<EmojiText key={`p${at}`} text={text.slice(from, at)} monochrome={t.monochromeEmoji} />);
    const active = find.line === index && find.occ === occ;
    parts.push(
      <Text
        key={at}
        style={
          active
            ? { backgroundColor: t.accent, color: t.onAccent }
            : { backgroundColor: t.accentSoft, color: t.onAccentSoft }
        }
      >
        <EmojiText text={text.slice(at, at + q.length)} monochrome={t.monochromeEmoji} />
      </Text>,
    );
    from = at + q.length;
    occ++;
  }
  if (!parts.length) return <EmojiText text={text} monochrome={t.monochromeEmoji} />;
  parts.push(<EmojiText key="end" text={text.slice(from)} monochrome={t.monochromeEmoji} />);
  return <>{parts}</>;
}

/** Build and cache resolved RN TextStyle objects for interned AnsiStyle entries. */
function makeAnsiStyleResolver(t: Theme): (style: AnsiStyle) => TextStyle {
  const cache = new Map<AnsiStyle, TextStyle>();
  return (style: AnsiStyle) => {
    let hit = cache.get(style);
    if (!hit) {
      const { fg, bg, bold, dim, italic, underline, inverse } = style;
      const color = inverse ? (bg ?? t.bg) : (fg ?? (dim ? t.muted : undefined));
      const backgroundColor = inverse ? (fg ?? t.fg) : bg;
      hit = {
        ...(color !== undefined ? { color } : {}),
        ...(backgroundColor !== undefined ? { backgroundColor } : {}),
        ...(bold ? { fontFamily: MONO_BOLD } : {}),
        ...(italic ? { fontStyle: 'italic' as const } : {}),
        ...(underline ? { textDecorationLine: 'underline' as const } : {}),
      };
      cache.set(style, hit);
    }
    return hit;
  };
}

function renderAnsiSpans(
  spans: AnsiSpan[],
  monochrome: boolean,
  resolveStyle: (style: AnsiStyle) => TextStyle,
): React.ReactNode {
  if (spans.length === 0) return ' ';
  if (spans.length === 1 && isEmptyAnsiStyle(spans[0].style)) {
    return emojiChildren(spans[0].text, monochrome);
  }
  return spans.map((span, i) => {
    if (isEmptyAnsiStyle(span.style)) {
      return emojiChildren(span.text, monochrome);
    }
    return (
      <Text key={i} style={resolveStyle(span.style)}>
        {emojiChildren(span.text, monochrome)}
      </Text>
    );
  });
}

/** Text with ANSI colour codes rendered as styled spans (astrobotany and friends). */
const Ansi = memo(function Ansi({ text, t }: { text: string; t: Theme }) {
  const spans = useMemo(() => (hasAnsi(text) ? parseAnsi(text, t.dark) : null), [text, t.dark]);
  const resolveStyle = useMemo(() => makeAnsiStyleResolver(t), [t]);
  if (!spans) return <>{emojiChildren(text, t.monochromeEmoji)}</>;
  return <>{renderAnsiSpans(spans, t.monochromeEmoji, resolveStyle)}</>;
});

/**
 * Multi-line ANSI art block rendered as a single native `<Text>` view — like copy
 * mode's single TextInput, which is why copy mode scrolls smoothly. One view means
 * Android's StaticLayout lays the whole block out once, and there are no per-span
 * views and no `renderToHardwareTextureAndroid` GPU texture created on the scroll
 * frame the art enters the viewport — that was the freeze. Copy/paste long-press
 * still works via the Pressable wrapper.
 */
const AnsiBlock = memo(function AnsiBlock({
  text,
  t,
  fontSize,
  lineHeight,
  index,
  onSelectText,
}: {
  text: string;
  t: Theme;
  fontSize: number;
  lineHeight: number;
  index: number;
  onSelectText?: (lineIndex?: number) => void;
}) {
  const parsed = useMemo(() => parseAnsiBlock(text, t.dark), [text, t.dark]);
  const resolveStyle = useMemo(() => makeAnsiStyleResolver(t), [t]);
  const lineStyle = useMemo(
    () => [styles.gopherLineText, { color: t.fg, fontSize, lineHeight }, Platform.OS === 'web' && styles.webPreformatted],
    [t.fg, fontSize, lineHeight],
  );
  const handleLongPress = useCallback(() => { hapticTick(); onSelectText?.(index) }, [onSelectText, index]);

  // Flatten every line+span into one flat list of styled nodes inside a single outer
  // <Text>. Line breaks between lines are preserved as \n text nodes so the art
  // keeps its exact row structure. This is O(total spans) views instead of
  // O(lines × spans), and nothing is created on the scroll frame the art appears.
  const content = useMemo(() => {
    const nodes: React.ReactNode[] = [];
    const lines = parsed.lines;
    for (let i = 0; i < lines.length; i++) {
      const spans = lines[i];
      if (i > 0) nodes.push('\n');
      for (const span of spans) {
        const style = resolveStyle(span.style);
        if (isEmptyAnsiStyle(span.style)) {
          nodes.push(<Text key={nodes.length} style={lineStyle}>{emojiChildren(span.text, t.monochromeEmoji)}</Text>);
        } else {
          nodes.push(
            <Text key={nodes.length} style={[lineStyle, style]}>
              {emojiChildren(span.text, t.monochromeEmoji)}
            </Text>,
          );
        }
      }
    }
    return nodes;
  }, [parsed, lineStyle, t.monochromeEmoji, resolveStyle]);

  return (
    <Pressable onLongPress={handleLongPress} style={[styles.preBlockPad, Platform.OS === 'web' && styles.webPreBlock]}>
      <Text style={[lineStyle, Platform.OS === 'web' && styles.webPreformattedBlock]} textBreakStrategy="simple" android_hyphenationFrequency="none">
        {content}
      </Text>
    </Pressable>
  );
});

function formatBytes(n: number): string {
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  webPageScroller: { overscrollBehaviorY: 'contain' } as any,
  welcome: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  welcomeMoon: { width: 192, height: 192, marginVertical: -44 }, // moon is ~96 px; trim the transparent margin
  welcomeTitle: { fontSize: 28, fontWeight: '400' },
  welcomeText: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
  androidInstall: { alignItems: 'center', gap: 8, marginTop: 12 },
  androidInstallActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 12 },
  fdroidBadgeGroup: { position: 'relative', width: 160, height: 62, alignItems: 'center', justifyContent: 'center' },
  fdroidNote: { position: 'absolute', top: -4, right: -3, zIndex: 1, maxWidth: 94, paddingHorizontal: 5, paddingTop: 3, paddingBottom: 2, borderWidth: 1, borderColor: '#e6d99e', borderRadius: 3, backgroundColor: '#fff4c4', transform: [{ rotate: '2deg' }] },
  fdroidNoteTape: { position: 'absolute', top: -3, left: '42%', width: 22, height: 6, backgroundColor: '#d7cb91', opacity: 0.72, transform: [{ rotate: '-3deg' }] },
  fdroidNoteText: { color: '#514a35', fontFamily: HAND, fontSize: 9, lineHeight: 11, textAlign: 'center' },
  storeBadge: { width: 160, height: 62 },
  disabledStoreBadge: { opacity: 0.45 },
  proxyNote: { position: 'relative', width: '100%', maxWidth: 300, marginTop: 14, paddingHorizontal: 14, paddingTop: 13, paddingBottom: 11, borderRadius: 4, borderWidth: 1, borderColor: '#e6d99e', backgroundColor: '#fff4c4', transform: [{ rotate: '-1deg' }], shadowColor: '#000000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 1, height: 4 }, elevation: 3 },
  proxyNoteTape: { position: 'absolute', top: -8, left: '42%', width: 58, height: 16, backgroundColor: '#d7cb91', opacity: 0.72, transform: [{ rotate: '3deg' }] },
  proxyNoteTitle: { marginBottom: 4, color: '#4c452f', fontFamily: HAND, fontSize: 19, fontWeight: '700' },
  proxyNoteText: { color: '#514a35', fontFamily: HAND, fontSize: 16, lineHeight: 21 },
  protocolGuide: { alignSelf: 'center', width: '100%', maxWidth: 540, marginTop: 24, gap: 8 },
  protocolGuideTitle: { fontSize: 14, textAlign: 'center' },
  protocolGuideLinks: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 14, rowGap: 3, maxWidth: 460, alignSelf: 'center' },
  protocolGuideLink: { paddingHorizontal: 2, paddingVertical: 3, alignItems: 'center', justifyContent: 'center' },
  protocolGuideText: { fontSize: 15, fontWeight: '500', textAlign: 'center' },
  content: { paddingHorizontal: 20 },
  linkClip: { borderRadius: 12, overflow: 'hidden', marginHorizontal: -8 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, paddingHorizontal: 8 },
  linkIcon: { alignItems: 'center', justifyContent: 'center' },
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
  feedChipClip: { alignSelf: 'flex-start', borderRadius: 12, overflow: 'hidden', marginBottom: 8 },
  feedChip: { marginBottom: 0 },
  feedChipText: { fontSize: 13, fontWeight: '500' },
  audioPage: { borderRadius: 16, padding: 16, gap: 12, marginVertical: 12 },
  audioHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  listRow: { flexDirection: 'row', gap: 10, paddingLeft: 4 },
  flex: { flex: 1 },
  quoteCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    gap: 10,
    borderRadius: 14,
    paddingVertical: 12,
    paddingLeft: 14,
    paddingRight: 18,
    marginVertical: 8,
  },
  quoteBody: {
    flexShrink: 1,
  },
  quoteMark: {
    fontFamily: 'serif',
    fontWeight: '700',
    opacity: 0.7,
    includeFontPadding: false,
  },
  quoteNested: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: 14 },
  tableWrap: { marginVertical: 10 },
  tableCard: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', minWidth: '100%' },
  tableRow: { flexDirection: 'row', alignItems: 'stretch' },
  tableCell: { paddingHorizontal: 10, paddingVertical: 8, justifyContent: 'center' },
  preWrap: { marginVertical: 8 },
  alt: { fontSize: 12, marginBottom: 4, marginLeft: 4 },
  preBox: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  pre: { fontFamily: MONO, padding: 14, includeFontPadding: false },
  gopherRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  gopherIconCell: { alignItems: 'center', justifyContent: 'center', marginRight: 8 },
  gopherTextHit: { justifyContent: 'center' },
  gopherLineText: { fontFamily: MONO, includeFontPadding: false },
  gopherPageScroll: { flexGrow: 1 },
  gopherPageWrap: {
    minWidth: '100%',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingVertical: 10,
  },
  // No overflow:'hidden' here: avoids massive offscreen GPU clip layers on tall/wide ANSI art.
  preBlockWrap: {
    minWidth: '100%',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
  },
  webPreformatted: {
    whiteSpace: 'pre',
    wordBreak: 'normal',
    overflowWrap: 'normal',
  } as any,
  webPreformattedBlock: {
    display: 'block',
    whiteSpace: 'pre',
    wordBreak: 'normal',
    overflowWrap: 'normal',
    flexShrink: 0,
    width: 'max-content',
    minWidth: '100%',
    maxWidth: 'none',
  } as any,
  webPageContent: {
    width: '100%',
    minWidth: '100%',
    alignSelf: 'stretch',
    boxSizing: 'border-box',
  } as any,
  webPreBlock: {
    width: '100%',
    minWidth: '100%',
    maxWidth: 'none',
    flexShrink: 0,
    alignSelf: 'stretch',
    boxSizing: 'border-box',
  } as any,
  preBlockPad: { paddingHorizontal: 12 },
  inlineWrap: { marginVertical: 6 },
  inlineAlt: { fontSize: 12, marginBottom: 4, marginLeft: 4 },
  inlineImage: { width: '100%', borderRadius: 12, overflow: 'hidden' },
  inlineVideo: { width: '100%', borderRadius: 12, overflow: 'hidden', backgroundColor: '#000' },
  file: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 16, marginVertical: 12 },
  fileName: { fontSize: 16, fontWeight: '500' },
});
