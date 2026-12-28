import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
  Keyboard,
  Linking,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type FlatList,
} from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import Animated, {
  cubicBezier,
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import GeminiSocket from './modules/gemini-socket';
import { GemView, type FileLine, type Find } from './src/components/GemView';
import { LinkMenu, type LinkTarget } from './src/components/LinkMenu';
import { SelectView } from './src/components/SelectView';
import { ImageViewer, type MediaState } from './src/components/media';
import { COLLAPSED, Navigator, PHASE_MS, type Section, type SiteHome, type Toast } from './src/components/Navigator';
import { splitLeadingEmoji } from './src/components/m3';
import { describeError, describeStatus, unsupportedProtocol } from './src/errors';
import { RELOAD_CYCLE, type ReloadInterval } from './src/components/sections/HistorySection';
import type { InputRequest } from './src/components/sections/InputSection';
import type { TabInfo } from './src/components/sections/TabsSection';
import type { CertWarning } from './src/components/sections/TrustSection';
import { hasAnsi } from './src/ansi';
import { useBookmarks, type Bookmark } from './src/bookmarks';
import { fetchAny, fetchMedia, GOPHER_MENU, isBrowsable, parseGopherMenu } from './src/protocols';
import { parseMisfinTarget, sendMisfin } from './src/protocols/misfin';
import { formatScrollMeta, parseScrollmenu, parseScrolltext } from './src/protocols/scroll';
import { isScrolldocMime, parseScrolldoc, scrolldocLines } from './src/protocols/scrolldoc';
import { CertChanged, trustCert } from './src/tofu';
import { fontAssets } from './src/fonts';
import { addressTarget, fetchGemini, normalizeUrl, resolveUrl, transport, type GeminiResponse } from './src/gemini';
import {
  adoptStream,
  cancelPromotedStream,
  closeStream,
  dropStream,
  openStream,
  streamIds,
  streamOf,
  useStreamVersion,
} from './src/streams';
import { parseGemtext, parseMarkdown, type Line } from './src/gemtext';
import { inlinePlainText } from './src/inline';
import { useHistory, type Visit } from './src/history';
import { renderBookmarksLines, renderHistoryLines } from './src/internalPages';
import { IdentitiesProvider, useIdentities } from './src/identities';
import { log } from './src/log';
import { SettingsProvider, useSettings } from './src/settings';
import {
  ThemeProvider,
  useBarOverride,
  useEnterSite,
  usePreviewColors,
  useTheme,
  useThemeFor,
  type Color,
  type Theme,
} from './src/theme';
import { dataUri, isBinaryBase64, isDownloadable, mimeFromUrl, sniffMime, textMimeFromUrl } from './src/media';
import { decodeText } from './src/protocols/wire';
import { ago, getCached, pinCached, putCached } from './src/pageCache';
import { saveDownload } from './src/downloads';
import { siteRoot } from './src/siteColors';
import {
  addToFeed,
  editFeedSourceUrl,
  hasStaleFeeds,
  refreshFeeds,
} from './src/feed/fetcher';
import { isFeedPage } from './src/feed/parsers';
import { renderFeedLines } from './src/feed/render';
import {
  ensureFeedStoreLoaded,
  getFeedSources,
  hasFeedSource,
  normalizeFeedKey,
  removeSource,
  renameSource,
  restoreSource,
  useFeedVersion,
} from './src/feed/store';
import {
  FEED_URL,
  feedEditUrl,
  feedRenameUrl,
  isFeedManageUrl,
  isFeedUrl,
  parseFeedAddUrl,
  parseFeedEditUrl,
  parseFeedRemoveUrl,
  parseFeedRenameUrl,
} from './src/feed/url';
import {
  displayUrl,
  fileName,
  format,
  isBookmarksUrl,
  isHistoryClearUrl,
  isHistoryUrl,
  isInternal,
  parse,
  visitKey,
  webShareUrl,
  WELCOME_URL,
  withoutQuery,
} from './src/url';
import {
  companionGeminiUrl,
  defaultTitanMime,
  isTitanUrl,
  parseTitanUrl,
  titanUpload,
  utf8ToBase64,
  type TitanDraft,
  type TitanTarget,
} from './src/titan';
import { titanSiteKey, TitanTokensProvider, useTitanTokens } from './src/titanTokens';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_PAGE = Easing.bezier(0.32, 0.72, 0, 1); // page-turn: quick start, long gentle settle
const COLLAPSE_MS = 260;
const STREAM_BOTTOM = 16; // breathing room above the stream viewport (which ends at the navigator's top edge)
const READ_MAX = 720; // dp: the widest a page's text column gets (landscape, tablets)
const SPLIT_MIN = 680; // dp of screen width from which two tabs can sit side by side
const GUTTER = 16; // the divider between split panes
const SPLIT_CLOSE = 0.2; // dragged this close to an edge, a pane leaves the split
const STREAM_OFFER_MS = 5000; // still loading after this long: offer to open it as a live stream
const BACK_EDGE = 32; // dp: Android's back-gesture zones at each screen edge
const HOLD_MS = 350; // a drag that starts after holding this long is text selection // let the navigator fold into the circle before the page moves

// Where a flick would come to rest, and resistance past an edge (worklets).
function project(velocity: number) {
  'worklet';
  return ((velocity / 1000) * 0.998) / (1 - 0.998);
}
function rubberband(overshoot: number, dimension: number) {
  'worklet';
  return (overshoot * dimension * 0.55) / (dimension + 0.55 * Math.abs(overshoot));
}

/** The page on screen. Requests (1x input, 6x identity) never replace it. */
type Page = {
  id: number;
  url: string;
  restoreY?: number;
  cached?: { at: number; offline: boolean };
  noFade?: boolean; // arrived by a tab slide: it was already visible beside the page, so no fade-in
  stream?: string; // a live stream (streams.ts): the body is whatever has arrived so far
} & ({ state: 'error'; message: string } | { state: 'done'; res: GeminiResponse });
/**
 * Back/forward entries. In memory they keep the whole page (instant, no refetch);
 * restored from a saved session they're just URL + scroll, and their page comes
 * back from the page cache.
 */
type Entry = { url: string; scrollY: number; page?: Page };
type CertRequest = { url: string; status: number; meta: string; from?: string[] };
type LoadMode = 'push' | 'reload' | 'back';
/** A tab keeps its own page, back/forward trail and scroll position. */
type TabState = {
  id: number;
  url: string;
  title: string;
  page: Page | null;
  back: Entry[];
  forward: Entry[];
  scrollY: number;
  parentId?: number; // opened from this tab (link menu / stream offer); back returns to it
};
type PinnedInputs = Record<string, InputRequest>;
const AUTO_RELOAD_KEY = 'joon.auto-reload.v1';
const SESSION_KEY = 'joon.session.v2';
type SavedEntry = { url: string; scrollY: number };
type SavedTab = {
  id: number;
  url: string;
  title: string;
  scrollY: number;
  back: SavedEntry[];
  forward: SavedEntry[];
  parentId?: number;
};
const saveEntries = (entries: Entry[]): SavedEntry[] =>
  entries.slice(-30).map(({ url, scrollY }) => ({ url, scrollY }));

/** Text a line contributes to find-in-page (coloured ANSI art is skipped). */
function findText(line: Line, emojiLinkIcons = false): string {
  switch (line.kind) {
    case 'text':
    case 'heading':
    case 'list':
    case 'quote':
      return line.fmt ? inlinePlainText(line.text, line.fmt) : line.text;
    case 'table':
      return [line.headers, ...line.rows]
        .flat()
        .map((c) => inlinePlainText(c, line.fmt))
        .join(' ');
    case 'pre':
      return hasAnsi(line.text) ? '' : line.text;
    case 'link': {
      const label = emojiLinkIcons ? (splitLeadingEmoji(line.label)?.rest ?? line.label) : line.label;
      return line.desc ? `${label} ${line.desc}` : label;
    }
    default:
      return '';
  }
}

export default function App() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <SettingsProvider>
          <ThemeProvider>
            <IdentitiesProvider>
              <TitanTokensProvider>
                <Gate />
              </TitanTokensProvider>
            </IdentitiesProvider>
          </ThemeProvider>
        </SettingsProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

// Wait for saved settings and the mono font so the first paint is the real one.
function Gate() {
  const { loaded, settings } = useSettings();
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  const t = useTheme();
  if (!loaded || (!fontsLoaded && !fontError)) return <View style={{ flex: 1, backgroundColor: t.bg }} />;
  return <Browser home={settings.home || WELCOME_URL} />;
}

/** A live stream: how it's doing on top, then everything received so far. */
function streamLines(page: Page): Line[] {
  const s = streamOf(page.stream!);
  if (!s) return [{ kind: 'notice', text: 'Stream closed · pull to reconnect' }];
  const status =
    s.state === 'connecting'
      ? 'Connecting…'
      : s.state === 'live'
        ? 'Live · stays connected in other tabs'
        : s.state === 'closed'
          ? 'Disconnected · pull to reconnect'
          : `${describeError(s.error ?? '', s.url).title} · pull to reconnect`;
  const meta = (s.header ?? '').slice(3).trim().toLowerCase();
  const body =
    meta === '' || meta.startsWith('text/gemini')
      ? parseGemtext(s.text, { trimFinalNewline: true }).map((l) => (l.kind === 'link' ? { ...l, href: resolveUrl(l.url, page.url) } : l))
      : // Plain text (chat lines): one wrapped line each, not one wide preformatted block.
        s.text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').map((text): Line => ({ kind: 'text', text }));
  return [{ kind: 'notice', text: status }, ...body];
}

const charsetOfMeta = (meta: string) =>
  /charset=([^;\s]+)/i.exec(meta)?.[1]?.replace(/["']/g, '') ?? 'utf-8';

const isGenericMime = (mime: string) =>
  mime === '' || mime === 'application/octet-stream' || mime === 'binary/octet-stream';

/** Raw protocol source for copy/select mode (undefined falls back to rendered lines). */
function sourceFor(page: Page | null): string | undefined {
  if (!page || isInternal(page.url) || isFeedUrl(page.url) || isHistoryUrl(page.url) || isBookmarksUrl(page.url))
    return undefined;
  if (page.stream) return streamOf(page.stream)?.text ?? (page.state === 'done' ? page.res.body : undefined);
  if (page.state !== 'done' || page.res.status >= 40) return undefined;
  const { meta, body, bodyBase64 } = page.res;
  if (typeof bodyBase64 === 'string') {
    const rawMime = meta.split(';')[0].trim().toLowerCase();
    if (bodyBase64.length > 0 && isScrolldocMime(rawMime, page.url)) {
      const parsed = parseScrolldoc(bodyBase64);
      if (parsed.ok) return parsed.archive.indexScroll;
    }
    const canDecode =
      !body &&
      (rawMime.startsWith('text/') ||
        (isGenericMime(rawMime) && !!textMimeFromUrl(page.url) && !isBinaryBase64(bodyBase64)));
    return canDecode ? decodeText(bodyBase64, charsetOfMeta(meta)) : body || undefined;
  }
  return body;
}

/** Text used to locate and pre-select the long-pressed line inside raw source. */
function selectNeedle(line: Line | undefined): string | undefined {
  if (!line) return undefined;
  switch (line.kind) {
    case 'heading':
    case 'list':
    case 'quote':
      return line.text;
    case 'text':
      return line.text;
    case 'link':
      return line.label || line.url;
    case 'pre':
      return line.text.split(/\r?\n/).find((l) => l.trim().length > 0);
    case 'table':
      return line.headers[0];
    default:
      return undefined;
  }
}

type LocalPageData = { visits: Visit[]; bookmarks: Bookmark[] };

function linesFor(page: Page | null, local?: LocalPageData): Line[] {
  if (!page) return [];
  if (isInternal(page.url)) return [{ kind: 'welcome' }];
  if (isFeedUrl(page.url)) return renderFeedLines(page.url);
  if (isHistoryUrl(page.url)) return renderHistoryLines(local?.visits ?? []);
  if (isBookmarksUrl(page.url)) return renderBookmarksLines(local?.bookmarks ?? []);
  if (page.cached) {
    const { cached, ...rest } = page;
    const note = `${cached.offline ? 'Offline copy' : 'Saved copy'} · ${ago(cached.at)} · pull to refresh`;
    return [{ kind: 'notice', text: note }, ...linesFor(rest, local)];
  }
  if (page.stream) return streamLines(page);
  if (page.state === 'error') {
    const problem = describeError(page.message, page.url);
    return [
      { kind: 'heading', level: 2, text: problem.title },
      ...(problem.detail ? [{ kind: 'quote' as const, text: problem.detail }] : []),
    ];
  }
  const { status, meta, body, bodyBase64 } = page.res;
  if (status >= 40) {
    const { title, detail } = describeStatus(status, meta);
    return [{ kind: 'heading', level: 2, text: title }, ...(detail ? [{ kind: 'quote' as const, text: detail }] : [])];
  }
  const rawMime = meta.split(';')[0].trim().toLowerCase();
  const hasBase64 = typeof bodyBase64 === 'string';
  const generic = isGenericMime(rawMime);
  const textExt = textMimeFromUrl(page.url);
  // Decode text payloads mistakenly labelled as octet-stream instead of rendering blank.
  const canDecodeTextFromBase64 =
    hasBase64 &&
    !body &&
    (rawMime.startsWith('text/') || (generic && !!textExt && !isBinaryBase64(bodyBase64)));
  const resolvedBody = canDecodeTextFromBase64 ? decodeText(bodyBase64, charsetOfMeta(meta)) : body;
  const sniffed =
    hasBase64 && bodyBase64.length > 0 && generic
      ? sniffMime(bodyBase64, mimeFromUrl(page.url) ?? rawMime)
      : rawMime;
  const mime =
    rawMime === '' || rawMime === 'text/plain' || (generic && (!hasBase64 || canDecodeTextFromBase64))
      ? (textExt ?? sniffed)
      : sniffed;
  if (mime === GOPHER_MENU) return parseGopherMenu(resolvedBody, page.url);
  if (mime === 'application/x-nex-directory') {
    return parseGemtext(resolvedBody).map((line) => line.kind === 'link'
      ? { ...line, href: resolveUrl(line.url, page.url), gopher: true }
      : { kind: 'text', text: line.kind === 'text' ? line.text : line.kind === 'heading' || line.kind === 'list' || line.kind === 'quote' ? line.text : line.kind === 'pre' ? line.text : '', gopher: true });
  }
  if (hasBase64 && bodyBase64.length > 0 && isScrolldocMime(mime, page.url)) {
    const parsed = parseScrolldoc(bodyBase64);
    if (parsed.ok) {
      const info = formatScrollMeta(page.res.scrollMeta);
      const docLines = scrolldocLines(parsed.archive, page.url);
      return info ? [{ kind: 'notice', text: info }, ...docLines] : docLines;
    }
    log.info(`scrolldoc fallback to file: ${page.url}: ${parsed.reason}`);
    return [{ kind: 'file', url: page.url, mime: mime || 'application/scrolldoc+zip', base64: bodyBase64 }];
  }
  if (mime.startsWith('text/scrollmenu')) {
    const info = formatScrollMeta(page.res.scrollMeta);
    const parsed = parseScrollmenu(resolvedBody).map((l) =>
      l.kind === 'link' ? { ...l, href: resolveUrl(l.url, page.url) } : l,
    );
    return info ? [{ kind: 'notice', text: info }, ...parsed] : parsed;
  }
  if (mime.startsWith('text/scroll')) {
    const info = formatScrollMeta(page.res.scrollMeta);
    const parsed = parseScrolltext(resolvedBody).map((l) => {
      if (l.kind === 'link') return { ...l, href: resolveUrl(l.url, page.url) };
      if (l.kind === 'image' && !/^[a-z][a-z0-9+.-]*:/i.test(l.uri)) {
        return { kind: 'text' as const, text: `[Image: ${l.alt || l.uri}]` };
      }
      return l;
    });
    return info ? [{ kind: 'notice', text: info }, ...parsed] : parsed;
  }
  if (mime === 'text/markdown' || mime === 'text/x-markdown') {
    return parseMarkdown(resolvedBody).map((l) => (l.kind === 'link' ? { ...l, href: resolveUrl(l.url, page.url) } : l));
  }
  if (mime === '' || mime.startsWith('text/gemini')) {
    const spartan = page.url.startsWith('spartan://');
    return parseGemtext(resolvedBody, { spartanPrompts: spartan }).map((l) =>
      l.kind === 'link' ? { ...l, href: resolveUrl(l.url, page.url) } : l,
    );
  }
  if (mime.startsWith('text/') && (!hasBase64 || canDecodeTextFromBase64 || resolvedBody.length > 0)) {
    return [{ kind: 'pre', text: resolvedBody, alt: '' }];
  }
  if (hasBase64 && bodyBase64.length > 0 && mime.startsWith('image/') && mime !== 'image/jxl') {
    return [{ kind: 'image', uri: dataUri(bodyBase64, mime), url: page.url, mime, base64: bodyBase64 }];
  }
  if (hasBase64 && bodyBase64.length > 0 && mime.startsWith('audio/')) {
    return [{ kind: 'audio', url: page.url, mime, base64: bodyBase64 }];
  }
  if (hasBase64 && bodyBase64.length > 0 && mime.startsWith('video/') && mime !== 'video/webm') {
    return [{ kind: 'video', url: page.url, mime, base64: bodyBase64 }];
  }
  if (hasBase64) {
    return [{ kind: 'file', url: page.url, mime: mime || 'application/octet-stream', base64: bodyBase64 }];
  }
  return [{ kind: 'file', url: page.url, mime: mime || 'application/octet-stream', base64: utf8ToBase64(resolvedBody).base64 }];
}

function Browser({ home }: { home: string }) {
  const t = useTheme();
  const { settings } = useSettings();
  const scrollLanguagesRef = useRef(settings.scrollLanguages);
  scrollLanguagesRef.current = settings.scrollLanguages;
  // New tabs open the empty page (address field ready to type in), or the home
  // capsule with the navigator left closed when "Open home in new tabs" is on.
  const newTabUrl = settings.newTabHome && settings.home ? settings.home : WELCOME_URL;
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { items: visits, visited, add: addVisit, clear: clearVisits } = useHistory();
  const identities = useIdentities();
  const { clientCertFor } = identities;
  const titanTokens = useTitanTokens();
  const [back, setBack] = useState<Entry[]>([]);
  const [forward, setForward] = useState<Entry[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  // The previous page stays on top, untouched, until the new one is drawn in place.
  const [outgoing, setOutgoing] = useState<Page | null>(null);
  const [loadingUrl, setLoadingUrl] = useState<string | null>(home);
  const [refreshing, setRefreshing] = useState(false);
  const [input, setInput] = useState<InputRequest | null>(null);
  const [pinnedInputs, setPinnedInputs] = useState<PinnedInputs>({});
  const [autoReloads, setAutoReloads] = useState<Record<string, ReloadInterval>>({});
  const [pendingReload, setPendingReload] = useState(false);
  const [inputSending, setInputSending] = useState(false);
  const [titanTarget, setTitanTarget] = useState<TitanTarget | null>(null);
  const [titanDraft, setTitanDraft] = useState<TitanDraft | null>(null);
  const [titanSending, setTitanSending] = useState(false);
  const [misfinTarget, setMisfinTarget] = useState<{ recipient: string; message: string } | null>(null);
  const [misfinSending, setMisfinSending] = useState(false);
  const [titanLoadingExisting, setTitanLoadingExisting] = useState(false);
  const [titanPrefetchError, setTitanPrefetchError] = useState<string | null>(null);
  const titanDraftsRef = useRef<Map<string, TitanDraft>>(new Map());
  const titanTargetRef = useRef<TitanTarget | null>(null);
  titanTargetRef.current = titanTarget;
  const titanFetchSeqRef = useRef(0);
  const titanTextEditedRef = useRef(false);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const draftsRef = useRef<Map<string, string>>(new Map());
  const inputFocusedRef = useRef(false);
  const inputRef = useRef<InputRequest | null>(null);
  inputRef.current = input;
  const pinnedInputsRef = useRef<PinnedInputs>({});
  pinnedInputsRef.current = pinnedInputs;
  const loadingUrlRef = useRef<string | null>(null);
  loadingUrlRef.current = loadingUrl;
  const pendingReloadRef = useRef(false);
  pendingReloadRef.current = pendingReload;
  const silentReloadRef = useRef<() => void>(() => {});
  const [certRequest, setCertRequest] = useState<CertRequest | null>(null);
  useEffect(() => {
    AsyncStorage.getItem(AUTO_RELOAD_KEY)
      .then((raw) => raw && setAutoReloads(JSON.parse(raw)))
      .catch(() => {});
  }, []);
  const [media, setMedia] = useState<Record<string, MediaState>>({});
  const mediaRef = useRef(media);
  mediaRef.current = media;
  // Media loaded on this page, kept when a card is put away so reopening it is instant.
  // Cleared when the page changes.
  const mediaCache = useRef<Record<string, MediaState>>({});
  const autoAttempted = useRef<Set<string>>(new Set());
  const autoRetried = useRef<Set<string>>(new Set());
  const autoQueue = useRef<string[]>([]);
  const autoActive = useRef(0);
  const autoGen = useRef(0);
  const drainAutoRef = useRef<() => void>(() => {});
  const [viewer, setViewer] = useState<string | null>(null); // full-screen image
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<Section>('none');
  const navigatorTapBlockedUntil = useRef(0);
  const [toast, setToast] = useState<(Toast & { url: string }) | null>(null);
  const [certWarning, setCertWarning] = useState<CertWarning | null>(null);
  const [menu, setMenu] = useState<LinkTarget | null>(null);
  // Select-text mode: the page source as one selectable text (see SelectView); null = off.
  const [selectAt, setSelectAt] = useState<{ y: number; line?: number; text?: string } | null>(null);
  const [streamOffer, setStreamOffer] = useState<{ id: number; url: string } | null>(null);
  const [findQuery, setFindQuery] = useState('');
  const [findIndex, setFindIndex] = useState(0);
  const [tabs, setTabs] = useState<TabState[]>([
    { id: 1, url: home, title: '', page: null, back: [], forward: [], scrollY: 0 },
  ]);
  const [activeTab, setActiveTab] = useState(1);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const nextTabId = useRef(2);
  const bookmarks = useBookmarks();
  const feedVersion = useFeedVersion();
  // A toast also brings the navigator back if it was tucked away while reading.
  useEffect(() => {
    if (toast) showNavRef.current();
  }, [toast]);
  const reqId = useRef(0);
  const webHistoryStep = useRef(0);
  const expectedWebHash = useRef<string | null>(null);
  const restoringWebHistory = useRef(false);
  const offeredFor = useRef(0); // the request the "keeps streaming" offer is about
  const sideScroll = useRef<{ id: number; y: number } | null>(null); // split: the other pane's scroll
  const splitOnRef = useRef(false); // split view is showing (read by activate, defined before it)
  const openLiveRef = useRef<(url: string) => void>(() => {});
  const streamVersion = useStreamVersion(); // live streams re-render their page as text arrives
  const openRef = useRef(false);
  openRef.current = open;
  const sectionRef = useRef<Section>('none');
  sectionRef.current = section;
  const pageRef = useRef<Page | null>(null);
  pageRef.current = page;
  const closeOnSuccess = useRef(false);
  const reloadPending = useRef(false);
  const list = useRef<FlatList<Line>>(null);

  // Navigator visibility while reading, driven by scroll on the UI thread.
  const hidden = useSharedValue(0);
  const hiddenTarget = useSharedValue(0);
  const atEnd = useSharedValue(0);
  const atEndTarget = useSharedValue(0);
  const pageFits = useRef(false);
  const lastY = useSharedValue(0);
  // Tucking away while reading is only for the collapsed circle: while the navigator
  // is open (find, history, a request…) page scrolls must never hide it.
  const navOpen = useSharedValue(0);

  const showNav = useCallback(() => {
    hiddenTarget.set(0);
    hidden.set(withTiming(0, { duration: 220, easing: EASE_OUT, reduceMotion: ReduceMotion.System }));
  }, [hidden, hiddenTarget]);
  const showNavRef = useRef(showNav);
  showNavRef.current = showNav;
  // Opening the navigator (by tap or programmatically) always brings it fully back.
  useEffect(() => {
    navOpen.set(open ? 1 : 0);
    if (open) showNavRef.current();
  }, [open, navOpen]);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      const y = e.contentOffset.y;
      const dy = y - lastY.get();
      lastY.set(y);
      if (navOpen.get()) return; // e.g. find-in-page scrolling to a match
      const nearEnd = y + e.layoutMeasurement.height >= e.contentSize.height - 48;
      let next = hiddenTarget.get();
      if (y < 48 || nearEnd || dy < -8) next = 0;
      else if (dy > 8) next = 1;
      if (next !== hiddenTarget.get()) {
        hiddenTarget.set(next);
        hidden.set(withTiming(next, { duration: 220, easing: EASE_OUT, reduceMotion: ReduceMotion.System }));
      }
      // At the bottom of a page (or when it fits on one screen), show the capsule's home.
      let end = atEndTarget.get();
      if (nearEnd) end = 1;
      else if (y + e.layoutMeasurement.height < e.contentSize.height - 96) end = 0;
      if (end !== atEndTarget.get()) {
        atEndTarget.set(end);
        atEnd.set(end);
      }
    },
  });

  const openSection = useCallback(
    (s: Section) => {
      showNav();
      setOpen(true);
      setSection(s);
    },
    [showNav],
  );

  /** Show a new page; with 'push', the current one goes on the back stack first. */
  const enterSite = useEnterSite();
  const show = useCallback(
    (next: Page, mode: LoadMode, instant?: boolean) => {
      if (instant) next = { ...next, noFade: true };
      // With site colours on, a different capsule cross-fades into its own palette
      // (unless `instant`: a tab slide is its own transition).
      enterSite(
        next.url,
        () => {
          const current = pageRef.current;
          // Read shared values here, never inside a state updater (those run during render).
          const scrollY = lastY.get();
          if (mode === 'push' && current) {
            setBack((b) => [...b, { url: current.url, page: current, scrollY }]);
            setForward([]); // a new page ends the forward trail, like any browser
          }
          if (current && siteRoot(current.url) !== siteRoot(next.url)) {
            setPendingReload(false);
            pendingReloadRef.current = false;
            const nextPinned = !isInternal(next.url) ? pinnedInputsRef.current[siteRoot(next.url)] : undefined;
            if (nextPinned) {
              setInput(nextPinned);
              setSection('input');
              setOpen(true);
            } else if (inputRef.current && pinnedInputsRef.current[siteRoot(inputRef.current.url)]) {
              setInput(null);
              setSection('none');
              setOpen(false);
            }
          }
          if (mode === 'reload' && next.restoreY === undefined) next = { ...next, restoreY: scrollY }; // stay put
          // Keep the current page on screen until the new one reports it's drawn
          // (tab slides already show the new page beside it, so they skip this).
          setOutgoing(!instant && current && current.id !== next.id ? current : null);
          setPage(next);
          setMedia({});
          mediaCache.current = {}; // a new page: its media start afresh
          autoAttempted.current.clear();
          autoRetried.current.clear();
          autoQueue.current = [];
          autoActive.current = 0;
          autoGen.current++;
          lastY.set(next.restoreY ?? 0);
          pageFits.current = false;
          // Tab restores/focus switches re-show an existing page: keep the at-end state so
          // the small bottom pill doesn't collapse and expand for a frame.
          if (!(mode === 'back' && instant)) {
            atEndTarget.set(0);
            atEnd.set(0);
          }
          showNav();
        },
        instant,
      );
    },
    [lastY, showNav, enterSite],
  );

  const openTitanRef = useRef<(url: string) => void>(() => {});
  const openMisfinRef = useRef<(url: string) => void>(() => {});
  const addToFeedRef = useRef<(url: string) => void>(() => {});
  const load = useCallback(
    async (url: string, mode: LoadMode = 'push', instant?: boolean, from?: string[], restoreY?: number) => {
      if (url.toLowerCase().startsWith('misfin:')) {
        openMisfinRef.current(url);
        return;
      }
      if (isTitanUrl(url)) {
        openTitanRef.current(url);
        return;
      }
      // Firefox Android may skip pushState entries on browser Back. Real fragment
      // navigations are honored and give the SPA a same-document history step.
      if (Platform.OS === 'web' && mode === 'push' && pageRef.current) {
        const hash = `joon-page-${Date.now()}-${++webHistoryStep.current}`;
        expectedWebHash.current = `#${hash}`;
        window.location.hash = hash;
      }
      const id = ++reqId.current;
      if (isHistoryUrl(url) || isBookmarksUrl(url)) {
        if (isHistoryClearUrl(url)) {
          clearVisits();
          setToast({
            id: Date.now(),
            url,
            kind: 'info',
            icon: 'trash-outline',
            title: 'History cleared',
            retry: false,
          });
          setRefreshing(false);
          return;
        }
        loadingUrlRef.current = null;
        setLoadingUrl(null);
        setInput(null);
        setCertRequest(null);
        const res: GeminiResponse = { url, status: 20, meta: 'text/x-joon', body: '' };
        show({ id, url, state: 'done', res, restoreY }, mode, instant);
        setRefreshing(false);
        return;
      }
      if (isFeedUrl(url)) {
        const addTarget = parseFeedAddUrl(url);
        if (addTarget !== null) {
          const normalized = normalizeUrl(addTarget);
          if (normalized) addToFeedRef.current(normalized);
          setRefreshing(false);
          return;
        }
        const renameTarget = parseFeedRenameUrl(url);
        if (renameTarget && renameTarget.value !== undefined) {
          const updated = await renameSource(renameTarget.url, renameTarget.value);
          setToast({
            id: Date.now(),
            url: renameTarget.url,
            kind: 'info',
            icon: updated ? 'checkmark-circle-outline' : 'alert-circle-outline',
            title: updated ? 'Renamed source' : 'Source not found',
            ...(updated ? { detail: updated.title } : {}),
            retry: false,
          });
          setRefreshing(false);
          return;
        }
        const editTarget = parseFeedEditUrl(url);
        if (editTarget && editTarget.value !== undefined) {
          const normalized = normalizeUrl(editTarget.value);
          if (!normalized) {
            setToast({
              id: Date.now(),
              url: editTarget.url,
              kind: 'error',
              title: "Couldn't update feed",
              detail: 'Enter a valid feed address.',
              retry: false,
            });
            setRefreshing(false);
            return;
          }
          const result = await editFeedSourceUrl(editTarget.url, normalized, clientCertFor);
          if (result.ok) {
            setToast({
              id: Date.now(),
              url: result.source.url,
              kind: 'info',
              icon: 'checkmark-circle-outline',
              title: result.unchanged ? 'Feed URL unchanged' : 'Updated feed URL',
              detail: result.source.title,
              retry: false,
            });
          } else {
            setToast({
              id: Date.now(),
              url: normalized,
              title: "Couldn't update feed",
              detail: result.error,
              full: `${normalized}\n${result.error}`,
              retry: false,
            });
          }
          setRefreshing(false);
          return;
        }
        const removeTarget = parseFeedRemoveUrl(url);
        if (removeTarget) {
          const removed = await removeSource(removeTarget);
          setToast({
            id: Date.now(),
            url: removeTarget,
            kind: removed ? 'offer' : 'info',
            icon: removed ? 'trash-outline' : 'alert-circle-outline',
            title: removed ? 'Removed from feed' : 'Source not found',
            ...(removed
              ? {
                  detail: removed.source.title,
                  action: {
                    label: 'Undo',
                    onPress: () => {
                      void restoreSource(removed);
                    },
                  },
                }
              : {}),
            retry: false,
          });
          setRefreshing(false);
          return;
        }
        loadingUrlRef.current = null;
        setLoadingUrl(null);
        setInput(null);
        setCertRequest(null);
        await ensureFeedStoreLoaded();
        const res: GeminiResponse = { url, status: 20, meta: 'text/x-joon-feed', body: '' };
        show({ id, url, state: 'done', res, restoreY }, mode, instant);
        if (mode === 'reload') {
          const { failed } = await refreshFeeds(clientCertFor);
          if (failed > 0) {
            setToast({
              id: Date.now(),
              url,
              kind: 'info',
              title: `${failed} feed${failed === 1 ? '' : 's'} failed to refresh`,
              detail: 'Open Manage sources for details.',
              retry: false,
            });
          }
        } else if (hasStaleFeeds()) {
          void refreshFeeds(clientCertFor, true);
        }
        setRefreshing(false);
        return;
      }
      if (isInternal(url)) {
        // Built-in pages (the welcome page) render locally: no request.
        loadingUrlRef.current = null;
        setLoadingUrl(null);
        setInput(null);
        setCertRequest(null);
        const res: GeminiResponse = { url, status: 20, meta: 'text/x-joon', body: '' };
        show({ id, url, state: 'done', res }, mode, instant);
        setRefreshing(false);
        return;
      }
      loadingUrlRef.current = url;
      setLoadingUrl(url);
      setInput(null);
      setCertRequest(null);
      setStreamOffer(null);
      offeredFor.current = 0;
      // A page still arriving after a few seconds may never end (a chat room's stream).
      // Offer to open it live in its own tab. Natively only once the server has started
      // answering; the dev bridge can't tell, so there it's just slow.
      let received = 0;
      let done = false;
      const offer = url.startsWith('gemini://')
        ? setTimeout(() => {
            if (done || id !== reqId.current || (transport === 'native' && !received)) return;
            offeredFor.current = id;
            setStreamOffer({ id, url });
          }, STREAM_OFFER_MS)
        : null;
      const settled = () => {
        if (done) return;
        done = true;
        if (offer) clearTimeout(offer);
        if (offeredFor.current === id) {
          offeredFor.current = 0;
          setStreamOffer((cur) => (cur?.id === id ? null : cur));
        }
      };
      try {
        const res = await fetchAny(url, clientCertFor, (bytes) => (received = bytes), {
          scrollLanguages: scrollLanguagesRef.current,
        });
        if (id !== reqId.current) {
          if (res.streamId) cancelPromotedStream(res.streamId);
          return;
        }
        settled();
        // Requests keep the current page on screen and ask inside the navigator.
        if (res.status >= 30 && res.status < 40 && isTitanUrl(res.url)) {
          openTitanRef.current(res.url);
        } else if (res.status >= 10 && res.status < 20) {
          const nextInput: InputRequest = { url: res.url, status: res.status, meta: res.meta };
          const site = siteRoot(res.url);
          setInput(nextInput);
          if (res.status === 10 && pinnedInputsRef.current[site]) {
            setPinnedInputs((p) => ({ ...p, [site]: nextInput }));
          } else if (res.status === 11 && pinnedInputsRef.current[site]) {
            setPinnedInputs((p) => {
              const next = { ...p };
              delete next[site];
              return next;
            });
          }
          openSection('input');
        } else if (res.status >= 60 && res.status < 70) {
          setCertRequest({
            url: res.url,
            status: res.status,
            meta: res.meta,
            from: [...(from ?? []), url, ...(res.redirects ?? [])],
          });
          openSection('identities');
        } else if (res.status >= 40 && pageRef.current) {
          // A failure on top of a page: say so in a toast and keep the page.
          setToast({ id, url, ...describeStatus(res.status, res.meta), full: `${res.status} ${res.meta}`.trim() });
        } else if (res.streamId) {
          // Still open at idle timeout after sending a 2x text/* header (e.g. chat.mozz.us/stream):
          // adopt the exact same live connection as a stream in this tab (no reconnect, no lost bytes).
          const stream = adoptStream(res.streamId, res.url, `${res.status} ${res.meta}`, res.body);
          show({ id, url: res.url, stream, state: 'done', res }, mode, instant);
          if (closeOnSuccess.current) {
            closeOnSuccess.current = false;
            Keyboard.dismiss();
            setOpen(false);
            setSection('none');
          }
          const aliases = [...(from ?? []), url, ...(res.redirects ?? [])];
          addVisit(res.url, displayUrl(res.url).host, aliases);
        } else {
          // Even if the stream offer appeared while this was slow to finish, it did
          // finish: settled() above already contracted the offer pill, so show the page.
          const cur = pageRef.current;
          const same =
            mode === 'reload' &&
            cur?.state === 'done' &&
            !cur.cached &&
            !cur.stream &&
            cur.url === res.url &&
            cur.res.status === res.status &&
            cur.res.meta === res.meta &&
            cur.res.body === res.body &&
            (cur.res.bodyBase64 ?? null) === (res.bodyBase64 ?? null);
          if (!same) {
            show({ id, url: res.url, state: 'done', res, restoreY }, mode, instant);
          }
          putCached(res);
          if (res.status >= 20 && res.status < 30) {
            if (closeOnSuccess.current) {
              closeOnSuccess.current = false;
              Keyboard.dismiss();
              setOpen(false);
              setSection('none');
            }
            const aliases = [...(from ?? []), url, ...(res.redirects ?? [])];
            const rawMime = res.meta.split(';')[0].trim().toLowerCase();
            const mime =
              rawMime === '' || rawMime === 'text/plain'
                ? (textMimeFromUrl(res.url) ?? rawMime)
                : rawMime;
            if (
              mime === '' ||
              mime.startsWith('text/gemini') ||
              mime.startsWith('text/scroll') ||
              mime === 'text/markdown' ||
              mime === 'text/x-markdown'
            ) {
              // The first heading names the page (a regex, rather than parsing the body twice).
              const heading = /^#{1,5}[ \t]*(.+)$/m.exec(res.body)?.[1]?.trim();
              addVisit(res.url, heading || displayUrl(res.url).host, aliases);
            } else if (isScrolldocMime(mime, res.url) && typeof res.bodyBase64 === 'string') {
              const doc = parseScrolldoc(res.bodyBase64);
              const heading = doc.ok ? /^#{1,5}[ \t]*(.+)$/m.exec(doc.archive.indexScroll)?.[1]?.trim() : undefined;
              addVisit(res.url, heading || displayUrl(res.url).host, aliases);
            } else if (mime === GOPHER_MENU || mime.startsWith('text/')) {
              addVisit(res.url, displayUrl(res.url).host, aliases); // gopher menus, finger replies, plain text
            }
          }
        }
      } catch (e: any) {
        if (id !== reqId.current) return;
        const wasOffered = offeredFor.current === id;
        settled();
        if (wasOffered || e?.name === 'AbortError') {
          // An offered stream ended/timed out: don't replace the page or show an error.
          loadingUrlRef.current = null;
          setLoadingUrl(null);
          setRefreshing(false);
          return;
        }
        if (e instanceof CertChanged) {
          // TOFU: the capsule's certificate changed unexpectedly. Ask before loading anything.
          const { host, known, fingerprint, expires } = e;
          setCertWarning({ host, known, fingerprint, expires, url });
          openSection('trust');
          loadingUrlRef.current = null;
          setLoadingUrl(null);
          setRefreshing(false);
          return;
        }
        // Expected and handled (toast / offline copy / error page): log quietly. console.error
        // would raise React Native's red error overlay in development.
        log.info(`load failed (handled): ${url}: ${e?.message ?? e}`);
        // Unreachable: fall back to the last saved copy if there is one.
        const saved = await getCached(url);
        if (id !== reqId.current) return;
        if (saved) {
          const res: GeminiResponse = {
            url: saved.url,
            status: saved.status,
            meta: saved.meta,
            body: saved.body,
            ...(saved.scrollMeta ? { scrollMeta: saved.scrollMeta } : {}),
          };
          show({ id, url, state: 'done', res, cached: { at: saved.at, offline: true }, restoreY }, mode, instant);
        } else if (pageRef.current) {
          // keep the page, explain in a toast (the full error is one tap away)
          setToast({ id, url, ...describeError(e, url), full: `${url}\n${String(e?.message ?? e)}` });
        } else {
          show({ id, url, state: 'error', message: String(e?.message ?? e) }, mode, instant); // nothing to keep yet
        }
      }
      if (id === reqId.current) {
        loadingUrlRef.current = null;
        setLoadingUrl(null);
        setRefreshing(false);
      }
    },
    [clientCertFor, show, openSection, addVisit, clearVisits],
  );

  const pageUrl = page?.url ?? home;
  const navUrl = loadingUrl ?? pageUrl;

  const silentReload = useCallback(() => {
    const current = pageRef.current;
    if (!current || isInternal(current.url) || current.stream) return;
    if (loadingUrlRef.current) return;
    pendingReloadRef.current = false;
    setPendingReload(false);
    load(current.url, 'reload');
  }, [load]);
  silentReloadRef.current = silentReload;

  const close = useCallback((flush: boolean = true, keepOpen = false) => {
    Keyboard.dismiss();
    if (inputRef.current?.status === 11) {
      draftsRef.current.delete(inputRef.current.url); // never keep sensitive input after closing
    }
    inputFocusedRef.current = false;
    if (!keepOpen) setOpen(false);
    setSection('none');
    const pageSite = pageRef.current && !isInternal(pageRef.current.url) ? siteRoot(pageRef.current.url) : null;
    if (!pageSite || !pinnedInputsRef.current[pageSite]) setInput(null);
    setCertRequest(null);
    setCertWarning(null);
    if (flush !== false && pendingReloadRef.current) silentReloadRef.current();
  }, []);

  /**
   * Anything that changes the page waits for the navigator to finish folding into
   * its circle first, so layout never shifts under an animation in progress.
   */
  const collapseThen = useCallback(
    (action: () => void) => {
      const wasOpen = openRef.current;
      const hadSection = sectionRef.current !== 'none';
      close(false);
      if (wasOpen) setTimeout(action, hadSection ? PHASE_MS + COLLAPSE_MS : COLLAPSE_MS);
      else action();
    },
    [close],
  );

  const openExternal = useCallback((target: string) => {
    // Redirect to a supporting app/browser when installed; otherwise tell the user why.
    Promise.resolve()
      .then(() => Linking.openURL(target))
      .catch(() => {
        log.info(`unsupported scheme (no handler): ${target}`);
        setToast({
          id: Date.now(),
          url: target,
          icon: 'alert-circle-outline',
          ...unsupportedProtocol(target),
          full: target,
        });
      });
  }, []);

  /** Fetch an image/audio/video link into the current page's media card state. */
  const fetchAndStoreMedia = useCallback(
    async (url: string, auto: boolean): Promise<number | undefined> => {
      const targetPageId = pageRef.current?.id;
      const loaded = (state: MediaState) => {
        if (pageRef.current?.id !== targetPageId) return;
        mediaCache.current[url] = state;
        setMedia((m) => ({ ...m, [url]: state }));
      };
      const clearLoading = () => {
        if (pageRef.current?.id !== targetPageId) return;
        setMedia(({ [url]: _, ...rest }) => rest);
      };
      setMedia((m) => ({ ...m, [url]: { state: 'loading' } }));
      try {
        // Bytes received so far drive the card's progress text (native transport only).
        const onProgress = (bytes: number) => {
          if (pageRef.current?.id !== targetPageId) return;
          setMedia((m) => (m[url]?.state === 'loading' ? { ...m, [url]: { state: 'loading', bytes } } : m));
        };
        const res = await fetchMedia(url, clientCertFor, onProgress, {
          scrollLanguages: scrollLanguagesRef.current,
        });
        if (pageRef.current?.id !== targetPageId) return;
        if (auto && res.status === 44) {
          clearLoading();
          const wait = Number(res.meta);
          return Number.isFinite(wait) && wait > 0 ? Math.min(5000, Math.max(1000, wait * 1000)) : 1500;
        }
        const rawMime = res.meta.split(';')[0].trim().toLowerCase();
        const genericMime =
          !rawMime || rawMime === 'application/octet-stream' || rawMime === 'binary/octet-stream';
        const mime =
          res.bodyBase64 && genericMime
            ? sniffMime(res.bodyBase64, mimeFromUrl(url) ?? rawMime)
            : rawMime;
        if (res.status >= 20 && res.status < 30 && res.bodyBase64 && mime.startsWith('image/') && mime !== 'image/jxl') {
          loaded({ state: 'image', uri: dataUri(res.bodyBase64!, mime) });
        } else if (res.status >= 20 && res.status < 30 && res.bodyBase64 && mime.startsWith('audio/')) {
          loaded({ state: 'audio', base64: res.bodyBase64!, mime, autoPlay: !auto });
        } else if (res.status >= 20 && res.status < 30 && res.bodyBase64 && mime.startsWith('video/') && mime !== 'video/webm') {
          loaded({ state: 'video', base64: res.bodyBase64!, mime, autoPlay: !auto });
        } else if (auto) {
          // Never navigate away or open another app as a side effect of scrolling.
          clearLoading();
        } else if (!isBrowsable(url)) {
          if (res.status >= 40) {
            const problem = describeStatus(res.status, res.meta);
            setMedia((m) => ({
              ...m,
              [url]: { state: 'error', message: problem.detail ? `${problem.title}: ${problem.detail}` : problem.title },
            }));
          } else {
            clearLoading();
            openExternal(url); // e.g. an https://...png link that returned HTML instead
          }
        } else {
          clearLoading();
          // Reuse the fetched response instead of issuing a duplicate request for non-media files.
          if (res.status >= 20 && res.status < 30) {
            show({ id: ++reqId.current, url: res.url, state: 'done', res }, 'push');
          } else {
            load(url); // 1x input, 6x cert, 3x Titan, or error: handle through load()
          }
        }
      } catch (e: any) {
        if (pageRef.current?.id !== targetPageId) return;
        if (e instanceof CertChanged) {
          clearLoading();
          if (auto) return; // don't interrupt reading with a trust prompt from a background scroll load
          const { host, known, fingerprint, expires } = e;
          setCertWarning({ host, known, fingerprint, expires, url });
          openSection('trust');
          return;
        }
        setMedia((m) => ({ ...m, [url]: { state: 'error', message: String(e?.message ?? e) } }));
      }
      return undefined;
    },
    [clientCertFor, load, show, openSection, openExternal],
  );

  // Limit concurrent auto-loads so pages with many images/videos don't trip capsule
  // rate limits (44) or stall connections on Expo Go's dev bridge.
  drainAutoRef.current = () => {
    const gen = autoGen.current;
    while (autoActive.current < 2 && autoQueue.current.length > 0) {
      const nextUrl = autoQueue.current.shift()!;
      if (mediaRef.current[nextUrl] || mediaCache.current[nextUrl]) continue;
      autoActive.current++;
      void fetchAndStoreMedia(nextUrl, true).then((retryDelayMs) => {
        if (autoGen.current !== gen) return;
        autoActive.current = Math.max(0, autoActive.current - 1);
        if (retryDelayMs && !autoRetried.current.has(nextUrl)) {
          autoRetried.current.add(nextUrl);
          setTimeout(() => {
            if (autoGen.current !== gen) return;
            if (!mediaRef.current[nextUrl] && !mediaCache.current[nextUrl]) {
              autoQueue.current.push(nextUrl);
              drainAutoRef.current();
            }
          }, retryDelayMs);
        }
        drainAutoRef.current();
      });
    }
  };

  /** Image and audio links: tap to preview / play in place, tap again to put away (as Lagrange does). */
  const toggleMedia = useCallback(
    async (url: string) => {
      const current = mediaRef.current[url];
      if (current?.state === 'loading') return;
      if (current) {
        setMedia(({ [url]: _, ...rest }) => rest); // put away; the data stays in mediaCache
        return;
      }
      const cached = mediaCache.current[url];
      if (cached) {
        const opened: MediaState =
          cached.state === 'audio' || cached.state === 'video' ? { ...cached, autoPlay: true } : cached;
        return setMedia((m) => ({ ...m, [url]: opened })); // opened before on this page
      }
      autoAttempted.current.add(url);
      await fetchAndStoreMedia(url, false);
    },
    [fetchAndStoreMedia],
  );

  /** Auto-load a media card the first time it scrolls into view on this page. */
  const autoLoadMedia = useCallback((url: string) => {
    if (autoAttempted.current.has(url) || mediaRef.current[url] || mediaCache.current[url]) return;
    autoAttempted.current.add(url);
    autoQueue.current.push(url);
    drainAutoRef.current();
  }, []);

  const navigate = useCallback(
    (href: string) => {
      const target = resolveUrl(href, pageUrl);
      const targetParts = parse(target);
      if (targetParts.fragment) {
        const curNoFrag = format({ ...parse(pageUrl), fragment: null });
        const targetNoFrag = format({ ...targetParts, fragment: null });
        if (curNoFrag === targetNoFrag) {
          const frag = targetParts.fragment.trim().toLowerCase();
          const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
          const idx = linesRef.current.findIndex(
            (l) =>
              l.kind === 'heading' &&
              (l.anchor?.toLowerCase() === frag ||
                l.text.trim().toLowerCase() === frag ||
                slug(l.text) === slug(frag)),
          );
          if (idx >= 0) {
            collapseThen(() => list.current?.scrollToIndex({ index: idx, viewPosition: 0.05, animated: true }));
            return;
          }
        }
      }
      if (isTitanUrl(target)) {
        openTitanRef.current(target);
        return;
      }
      if (target.toLowerCase().startsWith('misfin:')) {
        openMisfinRef.current(target);
        return;
      }
      if (isFeedUrl(target) || isHistoryUrl(target) || isBookmarksUrl(target)) {
        collapseThen(() => load(target));
        return;
      }
      // Gemini media links render inline via MediaCard -> toggleMedia directly. Links
      // reaching navigate (e.g. Gopher menus, history, bookmarks) open as their own page.
      if (!isBrowsable(target)) return openExternal(target);
      collapseThen(() => load(target));
    },
    [pageUrl, load, collapseThen, openExternal],
  );

  const openProtocolInput = useCallback(
    (url: string, prompt: string) => {
      const renameTarget = parseFeedRenameUrl(url);
      if (renameTarget) {
        const key = normalizeFeedKey(renameTarget.url);
        const src = getFeedSources().find((s) => normalizeFeedKey(s.url) === key);
        if (src) draftsRef.current.set(url, src.title);
      }
      const editTarget = parseFeedEditUrl(url);
      if (editTarget) {
        const key = normalizeFeedKey(editTarget.url);
        const src = getFeedSources().find((s) => normalizeFeedKey(s.url) === key);
        if (src) draftsRef.current.set(url, src.url);
      }
      setInput({ url, status: 10, meta: prompt });
      openSection('input');
    },
    [openSection],
  );

  const openMisfin = useCallback((url: string) => {
    try {
      const target = parseMisfinTarget(url);
      setMisfinTarget({ recipient: target.recipient, message: target.message });
      setOpen(true);
      setSection('misfin');
    } catch (e: any) {
      setToast({ id: Date.now(), url, ...describeError(e, url), full: String(e?.message ?? e) });
    }
  }, []);
  openMisfinRef.current = openMisfin;

  const onMisfinSend = useCallback(async (recipient: string, message: string, identityId: string, copyToSelf = false) => {
    setMisfinSending(true);
    try {
      const identityRecord = identities.items.find((item) => item.id === identityId);
      const identity = await identities.clientCertForId(identityId);
      if (!identity) throw new Error('Misfin identity key is unavailable.');
      const res = await sendMisfin(recipient, message, identity);
      if (res.status >= 20 && res.status < 30) {
        if (copyToSelf) {
          if (!identityRecord?.misfinAddress) throw new Error('This identity has no Misfin address for the copy.');
          const copy = await sendMisfin(identityRecord.misfinAddress, message, identity);
          if (copy.status < 20 || copy.status >= 30) {
            throw new Error(`Message sent, but the copy to you failed: ${copy.status} ${copy.meta}`.trim());
          }
        }
        setToast({ id: Date.now(), url: res.url, title: 'Message sent', detail: res.meta || recipient, full: copyToSelf ? `Message sent to ${recipient} and copied to ${identityRecord?.misfinAddress}` : `Message sent to ${recipient}`, retry: false, kind: 'info' });
      } else if (res.status >= 60 && res.status < 70) {
        setCertRequest({ url: res.url, status: res.status, meta: res.meta });
        openSection('identities');
      } else {
        setToast({ id: Date.now(), url: res.url, ...describeStatus(res.status, res.meta), full: `${res.status} ${res.meta}`.trim() });
      }
    } catch (e: any) {
      if (e instanceof CertChanged) {
        setCertWarning({ host: e.host, known: e.known, fingerprint: e.fingerprint, expires: e.expires, url: `misfin://${recipient}` });
        openSection('trust');
      } else {
        setToast({ id: Date.now(), url: `misfin://${recipient}`, ...describeError(e, recipient), full: String(e?.message ?? e) });
      }
    } finally { setMisfinSending(false); }
  }, [identities, openSection]);

  const linkMenu = useCallback(
    (href: string, label: string, at: { x: number; y: number }) => setMenu({ href, label, at }),
    [],
  );
  const pageMenu = useCallback(
    (at: { x: number; y: number }) => setMenu({ href: pageUrl, label: 'Page', at, page: true }),
    [pageUrl],
  );

  // Saved files land in the remembered downloads folder (Settings → Downloads changes it).
  // `quiet`: the caller shows its own confirmation (the image viewer covers the toasts).
  const saveBytes = useCallback(async (name: string, base64: string, mime: string, quiet = false) => {
    try {
      const { file, folder } = await saveDownload(name, base64, mime);
      if (!quiet)
        setToast({
          id: Date.now(),
          url: '',
          kind: 'info',
          icon: 'checkmark-circle-outline',
          title: 'Saved',
          detail: `${file.name} · ${folder}`,
          retry: false,
        });
      return true;
    } catch (e: any) {
      if (/cancel/i.test(String(e?.message))) return false;
      const message = String(e?.message ?? e);
      setToast({
        id: Date.now(),
        url: '',
        icon: 'alert-circle-outline',
        title: "Couldn't save",
        detail: message,
        full: message,
        retry: false,
      });
      return false;
    }
  }, []);
  /** Long-press → Download: save what's already loaded, otherwise fetch it first. */
  const download = useCallback(
    async (href: string) => {
      const loaded = media[href] ?? mediaCache.current[href]; // shown now, or opened earlier
      if (loaded?.state === 'image') {
        const [, mime, base64] = /^data:([^;]+);base64,(.*)$/.exec(loaded.uri) ?? [];
        if (base64) return saveBytes(fileName(href), base64, mime);
      }
      if (loaded?.state === 'audio' || loaded?.state === 'video')
        return saveBytes(fileName(href), loaded.base64, loaded.mime);
      const cur = pageRef.current;
      if (cur?.state === 'done' && cur.url === href && typeof cur.res.bodyBase64 === 'string') {
        return saveBytes(fileName(href), cur.res.bodyBase64, cur.res.meta || 'application/octet-stream');
      }
      try {
        const res = await fetchMedia(href, clientCertFor, undefined, {
          scrollLanguages: scrollLanguagesRef.current,
        });
        if (res.status >= 20 && res.status < 30) {
          const base64 =
            typeof res.bodyBase64 === 'string' ? res.bodyBase64 : utf8ToBase64(res.body).base64;
          const mime = res.meta || (typeof res.bodyBase64 === 'string' ? 'application/octet-stream' : 'text/plain');
          return saveBytes(fileName(res.url || href), base64, mime);
        }
        if (res.status >= 10 && res.status < 20) {
          setInput({ url: res.url, status: res.status, meta: res.meta });
          openSection('input');
          return;
        }
        if (res.status >= 60 && res.status < 70) {
          setCertRequest({ url: res.url, status: res.status, meta: res.meta });
          openSection('identities');
          return;
        }
        if (res.status >= 40) {
          setToast({
            id: Date.now(),
            url: href,
            ...describeStatus(res.status, res.meta),
            full: `${res.status} ${res.meta}`.trim(),
          });
          return;
        }
        setToast({
          id: Date.now(),
          url: href,
          title: "Couldn't download",
          detail: res.meta || 'Unexpected response.',
          retry: false,
        });
      } catch (e: any) {
        if (e instanceof CertChanged) {
          const { host, known, fingerprint, expires } = e;
          setCertWarning({ host, known, fingerprint, expires, url: href });
          openSection('trust');
          return;
        }
        setToast({ id: Date.now(), url: href, ...describeError(e, href), full: `${href}\n${String(e?.message ?? e)}` });
      }
    },
    [media, clientCertFor, saveBytes, openSection],
  );
  const saveFile = useCallback((line: FileLine) => saveBytes(fileName(line.url), line.base64, line.mime), [saveBytes]);
  const saveViewed = useCallback(async () => {
    if (!viewer) return false;
    const [, mime, base64] = /^data:([^;]+);base64,(.*)$/.exec(viewer) ?? [];
    if (!base64) return false;
    const url = Object.keys(media).find((k) => {
      const m = media[k];
      return m.state === 'image' && m.uri === viewer;
    });
    return saveBytes(url ? fileName(url) : `image.${mime.split('/')[1] ?? 'png'}`, base64, mime, true);
  }, [viewer, media, saveBytes]);

  /** Show an entry without touching the stacks: from memory, else the network (cache only if offline). */
  const openEntry = useCallback(
    (entry: Entry, instant?: boolean, keepId?: boolean) => {
      const id = ++reqId.current;
      loadingUrlRef.current = null;
      setLoadingUrl(null);
      // keepId: split view's focus switch. The page is already on screen in its pane; the
      // same id keeps that pane's view mounted (no reload, no flash).
      if (entry.page)
        return show({ ...entry.page, id: keepId ? entry.page.id : id, restoreY: entry.scrollY }, 'back', instant);
      load(entry.url, 'back', instant, undefined, entry.scrollY || undefined);
    },
    [show, load],
  );

  const goBack = useCallback(() => {
    const entry = back[back.length - 1];
    const current = pageRef.current;
    if (!entry) return false;
    reqId.current++; // abandon anything in flight
    loadingUrlRef.current = null;
    setLoadingUrl(null);
    setBack((b) => b.slice(0, -1));
    const scrollY = lastY.get();
    if (current) setForward((f) => [...f, { url: current.url, page: current, scrollY }]);
    openEntry(entry);
    return true;
  }, [back, lastY]); // eslint-disable-line react-hooks/exhaustive-deps

  const goForward = useCallback(() => {
    const entry = forward[forward.length - 1];
    const current = pageRef.current;
    if (!entry) return;
    collapseThen(() => {
      reqId.current++;
      loadingUrlRef.current = null;
      setLoadingUrl(null);
      setForward((f) => f.slice(0, -1));
      const scrollY = lastY.get();
      if (current) setBack((b) => [...b, { url: current.url, page: current, scrollY }]);
      openEntry(entry);
    });
  }, [forward, lastY, collapseThen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the home capsule pinned in memory so offline fallback is instant if connecting fails.
  useEffect(() => {
    if (settings.home) pinCached(settings.home);
  }, [settings.home]);
  const openHome = useCallback(() => load(home), [home, load]);
  const goHome = useCallback(() => collapseThen(openHome), [collapseThen, openHome]);

  /** History loads the latest page, falling back to cache only if connecting fails. */
  const openFromHistory = useCallback((url: string) => navigate(url), [navigate]);

  /** Long-press on page text (or the navigator's Select text): show raw source to select across. */
  const enterSelect = useCallback(
    (lineIndex?: number) => {
      const y = lastY.get(); // read here, not during render
      const line = typeof lineIndex === 'number' ? lineIndex : undefined;
      const text = line !== undefined ? selectNeedle(linesRef.current[line]) : undefined;
      collapseThen(() => setSelectAt({ y, line, text }));
    },
    [lastY, collapseThen],
  );
  const exitSelect = useCallback(() => {
    setSelectAt(null);
  }, []);
  useEffect(() => {
    if (Platform.OS !== 'web' || !selectAt || typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
      exitSelect();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selectAt, exitSelect]);

  /** Stop a slow load: abandon the request and keep the page you're on. */
  const stopLoading = useCallback(() => {
    reqId.current++;
    offeredFor.current = 0;
    setStreamOffer(null);
    loadingUrlRef.current = null;
    setLoadingUrl(null);
    setRefreshing(false);
  }, []);

  const reload = useCallback(async () => {
    const current = pageRef.current;
    if (current?.stream) {
      // A stream reconnects in place: same tab, same page, a fresh connection.
      closeStream(current.stream);
      const stream = openStream(current.url, await clientCertFor(current.url));
      setPage((p) => (p && p.id === current.id ? { ...p, stream } : p));
      return;
    }
    setRefreshing(true);
    load(pageUrl, 'reload');
  }, [load, pageUrl, clientCertFor]);

  // Reopening the app picks up exactly where you left off: every tab with its
  // back/forward history and scroll position, the visible page straight from the
  // page cache (no network wait). First launch loads home.
  useEffect(() => {
    // Opened from a supported capsule link in another app,
    // or from text shared via Android's share sheet (ACTION_SEND).
    const shared = GeminiSocket?.getInitialSharedText?.() ?? null;
    const sharedTarget = shared ? addressTarget(shared, settings.searchEngine).url : null;
    const validShared = sharedTarget && (isBrowsable(sharedTarget) || isTitanUrl(sharedTarget) || sharedTarget.toLowerCase().startsWith('misfin:')) ? sharedTarget : null;
    const unsupportedShared = sharedTarget && !validShared ? sharedTarget : null;
    const webTargetText = Platform.OS === 'web' && typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('url')
      : null;
    const webTarget = webTargetText ? addressTarget(webTargetText, settings.searchEngine).url : null;
    const validWebTarget = webTarget && (isBrowsable(webTarget) || isTitanUrl(webTarget) || webTarget.toLowerCase().startsWith('misfin:')) ? webTarget : null;
    const unsupportedWebTarget = webTarget && !validWebTarget ? webTarget : null;
    const unsupportedTarget = unsupportedWebTarget ?? unsupportedShared;
    const opened = Linking.getInitialURL()
      .then((u) => validWebTarget ?? (u && (isBrowsable(u) || isTitanUrl(u) || u.toLowerCase().startsWith('misfin:')) ? u : validShared))
      .catch(() => validWebTarget ?? validShared);
    Promise.all([AsyncStorage.getItem(SESSION_KEY), opened])
      .then(([raw, link]) => {
        const titanLink = link && isTitanUrl(link) ? link : null;
        const misfinLink = link?.toLowerCase().startsWith('misfin:') ? link : null;
        const pageLink = titanLink || misfinLink ? null : link;
        const saved = raw ? (JSON.parse(raw) as { tabs: SavedTab[]; active: number }) : null;
        if (!saved?.tabs?.length) {
          load(pageLink ?? home);
          if (titanLink) openTitanRef.current(titanLink);
          else if (misfinLink) openMisfinRef.current(misfinLink);
          else if (!pageLink && unsupportedTarget) {
            setToast({
              id: Date.now(),
              url: unsupportedTarget,
              icon: 'alert-circle-outline',
              ...unsupportedProtocol(unsupportedTarget),
              full: unsupportedTarget,
            });
          }
          return;
        }
        const restored: TabState[] = saved.tabs.map((tab) => ({ ...tab, page: null }));
        if (pageLink) {
          const id = Math.max(...restored.map((tab) => tab.id)) + 1;
          restored.push({ id, url: pageLink, title: '', scrollY: 0, back: [], forward: [], page: null });
        }
        const active = pageLink
          ? restored[restored.length - 1]
          : (restored.find((tab) => tab.id === saved.active) ?? restored[0]);
        nextTabId.current = Math.max(...restored.map((tab) => tab.id)) + 1;
        setTabs(restored);
        setActiveTab(active.id);
        setBack(active.back);
        setForward(active.forward);
        openEntry({ url: active.url, scrollY: active.scrollY });
        if (titanLink) openTitanRef.current(titanLink);
        else if (misfinLink) openMisfinRef.current(misfinLink);
        else if (!pageLink && unsupportedTarget) {
          setToast({
            id: Date.now(),
            url: unsupportedTarget,
            icon: 'alert-circle-outline',
            ...unsupportedProtocol(unsupportedTarget),
            full: unsupportedTarget,
          });
        }
      })
      .catch(() => load(home));
    // Only on first mount; changing the home setting shouldn't navigate away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android back, in order: link menu, select mode, image viewer, navigator (back
  // only folds it, never also goes back a page), then the previous page or cancel a load.
  // Registered once and reading live values
  // through refs, so a press right after a state change can't see stale state.
  // A back press arriving right after a touch closed the navigator belongs to that
  // same gesture (edge-swipe back starts as a touch): it's already handled.
  const touchClosedAt = useRef(0);
  const touchClose = useCallback(() => {
    touchClosedAt.current = Date.now();
    close();
  }, [close]);
  const backRef = useRef<() => boolean>(() => false);
  backRef.current = () => {
    if (Date.now() - touchClosedAt.current < 500) return true;
    if (menu) return (setMenu(null), true);
    if (selectAt !== null) return (exitSelect(), true);
    if (viewer) return (setViewer(null), true);
    if (openRef.current || section !== 'none') return (close(), true);
    if (goBack()) return true;
    if (loadingUrlRef.current) return (stopLoading(), true);
    // Empty back stack: like Firefox Mobile, close a child tab back into its parent tab.
    const currentTab = tabs.find((tab) => tab.id === activeTab);
    const parentTab =
      currentTab?.parentId !== undefined ? tabs.find((tab) => tab.id === currentTab.parentId) : undefined;
    if (parentTab) {
      const parentIndex = tabs.findIndex((tab) => tab.id === parentTab.id);
      const info = tabInfos[parentIndex];
      const closeToParent = () => {
        const rest = tabs.filter((tab) => tab.id !== activeTab);
        activate(parentTab, rest);
      };
      slide(parentIndex > tabIndex ? 1 : -1, info, closeToParent);
      return true;
    }
    // Otherwise land on the homepage before allowing Android back to close the app.
    const curUrl = pageRef.current?.url ?? loadingUrlRef.current ?? '';
    const atHome = !curUrl || visitKey(curUrl) === visitKey(home) || (isInternal(home) && isInternal(curUrl));
    if (!atHome) {
      const current = pageRef.current;
      const scrollY = lastY.get();
      if (current) setForward((f) => [...f, { url: current.url, page: current, scrollY }]);
      load(home, 'back');
      return true;
    }
    return false;
  };
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => backRef.current());
    return () => sub.remove();
  }, []);

  // Route fragment-history Back through Joon's page stack. Firefox Android honors
  // actual hash navigations even in cases where its browser Back skips pushState.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onHashChange = () => {
      if (expectedWebHash.current === window.location.hash) {
        expectedWebHash.current = null;
        return;
      }
      if (restoringWebHistory.current) {
        restoringWebHistory.current = false;
        return;
      }
      const dismissingOverlay = !!menu || selectAt !== null || !!viewer || openRef.current || section !== 'none';
      const handled = backRef.current();
      if (handled && dismissingOverlay) {
        restoringWebHistory.current = true;
        window.history.forward();
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [menu, selectAt, viewer, section]);

  const localPages = useMemo<LocalPageData>(
    () => ({ visits, bookmarks: bookmarks.items }),
    [visits, bookmarks.items],
  );
  const pageIsLocal = !!page && (isHistoryUrl(page.url) || isBookmarksUrl(page.url));
  const outgoingIsLocal = !!outgoing && (isHistoryUrl(outgoing.url) || isBookmarksUrl(outgoing.url));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lines = useMemo(
    () => linesFor(page, localPages),
    [page, page?.stream && streamVersion, feedVersion, pageIsLocal && localPages],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pageSource = useMemo(() => sourceFor(page), [page, page?.stream && streamVersion]);
  const linesRef = useRef<Line[]>(lines);
  linesRef.current = lines;
  const feedChip = useMemo(() => {
    if (
      !page ||
      page.state !== 'done' ||
      page.stream ||
      isInternal(page.url) ||
      isFeedUrl(page.url) ||
      isHistoryUrl(page.url) ||
      isBookmarksUrl(page.url)
    )
      return undefined;
    if (page.res.status < 20 || page.res.status >= 30) return undefined;
    if (!isFeedPage(page.url, page.res.meta, page.res.body, page.res.bodyBase64 ?? undefined)) return undefined;
    return { url: page.url, added: hasFeedSource(page.url) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, feedVersion]);
  useEffect(() => setSelectAt(null), [page?.id]); // a new page ends select mode
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const outgoingLines = useMemo(() => linesFor(outgoing, localPages), [outgoing, outgoingIsLocal && localPages]);

  // The empty page opens with the navigator expanded (identity · address · settings),
  // nothing focused, so you can choose what to do: new tabs, first launch, or however
  // you got there.
  useEffect(() => {
    if (!page || !isInternal(page.url)) return;
    const timer = setTimeout(() => {
      showNav();
      setOpen(true);
    }, 120); // after the page settles in
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.id]);

  // First page on screen (restored session, cache, network or the welcome page):
  // let it paint one frame, then fade the native splash away over it.
  const splashDone = useRef(false);
  useEffect(() => {
    if (splashDone.current || !page) return;
    splashDone.current = true;
    requestAnimationFrame(() => SplashScreen.hideAsync().catch(() => {}));
  }, [page]);
  useEffect(() => {
    // Never keep the splash forever (e.g. a slow first network load with nothing cached).
    const fallback = setTimeout(() => {
      if (!splashDone.current) SplashScreen.hideAsync().catch(() => {});
      splashDone.current = true;
    }, 2500);
    return () => clearTimeout(fallback);
  }, []);
  const pageTitle = useMemo(() => {
    if (isInternal(pageUrl)) return 'New tab';
    if (isFeedUrl(pageUrl)) return isFeedManageUrl(pageUrl) ? 'Joonkiri sources' : 'Joonkiri';
    if (isHistoryUrl(pageUrl)) return 'History';
    if (isBookmarksUrl(pageUrl)) return 'Bookmarks';
    const heading = lines.find((l) => l.kind === 'heading');
    return heading?.kind === 'heading' ? heading.text : displayUrl(pageUrl).host;
  }, [lines, pageUrl]);

  // --- Bookmarks
  const bookmarked = bookmarks.urls.has(pageUrl);
  const toggleBookmark = useCallback(() => bookmarks.toggle(pageUrl, pageTitle), [bookmarks, pageUrl, pageTitle]);

  // --- Find in page
  const matches = useMemo(() => {
    const q = findQuery.toLowerCase();
    if (!q) return [] as { line: number; occ: number }[];
    const out: { line: number; occ: number }[] = [];
    lines.forEach((line, i) => {
      const text = findText(line, settings.emojiLinkIcons).toLowerCase();
      for (let at = text.indexOf(q), occ = 0; at !== -1; at = text.indexOf(q, at + q.length), occ++)
        out.push({ line: i, occ });
    });
    return out;
  }, [lines, findQuery, settings.emojiLinkIcons]);
  const activeMatch = matches[Math.min(findIndex, matches.length - 1)];
  const find = useMemo<Find | undefined>(
    () => (findQuery ? { query: findQuery, line: activeMatch?.line ?? -1, occ: activeMatch?.occ ?? -1 } : undefined),
    [findQuery, activeMatch],
  );
  const onFindQuery = useCallback((q: string) => {
    setFindQuery(q);
    setFindIndex(0);
  }, []);
  const onFindStep = useCallback(
    (delta: 1 | -1) => matches.length && setFindIndex((i) => (i + delta + matches.length) % matches.length),
    [matches.length],
  );
  useEffect(() => {
    if (activeMatch) list.current?.scrollToIndex({ index: activeMatch.line, viewPosition: 0.3, animated: true });
  }, [activeMatch]);
  useEffect(() => {
    if (section !== 'find') setFindQuery(''); // leaving find clears the highlights
  }, [section]);

  // --- Tabs
  const tabInfos = useMemo<TabInfo[]>(
    () =>
      tabs.map((tab) =>
        tab.id === activeTab
          ? { id: tab.id, url: navUrl, title: pageTitle }
          : { id: tab.id, url: tab.url, title: tab.title },
      ),
    [tabs, activeTab, navUrl, pageTitle],
  );
  // Save the whole session: on any change, and when the app goes to the background
  // (that's when the scroll position matters most).
  const sessionRef = useRef<() => void>(() => {});
  sessionRef.current = () => {
    const scrollY = lastY.get();
    const saved: SavedTab[] = tabs.map((tab) =>
      tab.id === activeTab
        ? {
            id: tab.id,
            url: page?.url ?? loadingUrl ?? tab.url,
            title: pageTitle,
            scrollY,
            back: saveEntries(back),
            forward: saveEntries(forward),
            ...(tab.parentId !== undefined ? { parentId: tab.parentId } : {}),
          }
        : {
            id: tab.id,
            url: tab.url,
            title: tab.title,
            scrollY: tab.scrollY,
            back: saveEntries(tab.back),
            forward: saveEntries(tab.forward),
            ...(tab.parentId !== undefined ? { parentId: tab.parentId } : {}),
          },
    );
    AsyncStorage.setItem(SESSION_KEY, JSON.stringify({ tabs: saved, active: activeTab })).catch(() => {});
  };
  useEffect(() => {
    sessionRef.current();
  }, [tabs, activeTab, page, back, forward]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      if (state !== 'active') sessionRef.current();
    });
    return () => sub.remove();
  }, []);

  // Per-site auto-reload (paused while backgrounded or on a stream).
  // Never fires while Input is focused or has a non-empty draft: marks pendingReload instead.
  const activePageUrl = page?.url;
  const activeIsStream = !!page?.stream;
  const activeSite = activePageUrl && !isInternal(activePageUrl) ? siteRoot(activePageUrl) : null;
  const reloadInterval: ReloadInterval = activeSite ? (autoReloads[activeSite] ?? 0) : 0;
  useEffect(() => {
    if (!reloadInterval || !appActive || !activePageUrl || isInternal(activePageUrl) || activeIsStream) return;
    const id = setInterval(() => {
      if (loadingUrlRef.current) return;
      const curInput = inputRef.current;
      const hasDraft = curInput ? (draftsRef.current.get(curInput.url) ?? '').length > 0 : false;
      if (inputFocusedRef.current || hasDraft) {
        pendingReloadRef.current = true;
        setPendingReload(true);
        return;
      }
      silentReloadRef.current();
    }, reloadInterval * 1000);
    return () => clearInterval(id);
  }, [reloadInterval, appActive, activePageUrl, activeIsStream]);

  /** The active tab's live state, saved back into the tab list. */
  const snapshotTabs = useCallback((): TabState[] => {
    const scrollY = lastY.get();
    return tabs.map((tab) =>
      tab.id === activeTab
        ? { ...tab, url: page?.url ?? loadingUrl ?? tab.url, title: pageTitle, page, back, forward, scrollY }
        : tab,
    );
  }, [tabs, activeTab, loadingUrl, pageTitle, page, back, forward, lastY]);

  /** Make `target` the visible tab, from a list that no longer needs the old live state. */
  const activate = useCallback(
    (target: TabState, list_: TabState[], keepNavigatorOpen = false) => {
      const targetPinned = !isInternal(target.url) ? pinnedInputsRef.current[siteRoot(target.url)] : undefined;
      if (targetPinned) {
        setInput(targetPinned);
        setOpen(true);
        setSection('input');
        setCertRequest(null);
        setCertWarning(null);
      } else if (keepNavigatorOpen) {
        close(false, true);
        setOpen(true);
      } else {
        close(false);
      }
      reqId.current++; // abandon anything in flight
      loadingUrlRef.current = null;
      setLoadingUrl(null);
      setTabs(list_);
      setActiveTab(target.id);
      setBack(target.back);
      setForward(target.forward);
      setPendingReload(false);
      pendingReloadRef.current = false;
      // Reuse the tab's live page in memory so the hand-off is invisible; unloaded tabs fetch fresh.
      const shown = target.page;
      if (!shown) setPage(null); // never show the old tab's page while the new one loads
      // Focused from the split's other pane: carry on from where that pane was scrolled.
      const handoff = sideScroll.current?.id === target.id ? sideScroll.current.y : null;
      sideScroll.current = null;
      openEntry(
        { url: target.url, scrollY: handoff ?? target.scrollY, page: shown ?? undefined },
        true,
        splitOnRef.current, // split panes stay mounted; normal tab switches need a fresh view identity
      );
    },
    [close, openEntry],
  );

  const commitSelect = useCallback(
    (id: number, keepNavigatorOpen = false) => {
      if (id === activeTab) return close();
      const snap = snapshotTabs();
      const target = snap.find((tab) => tab.id === id);
      if (!target) return;
      // An unused empty tab disappears once you switch from it to a page with content.
      const old = snap.find((tab) => tab.id === activeTab);
      const unused = old && isInternal(old.url) && !old.back.length && !old.forward.length && !isInternal(target.url);
      activate(target, unused ? snap.filter((tab) => tab.id !== activeTab) : snap, keepNavigatorOpen);
    },
    [activeTab, snapshotTabs, activate, close],
  );

  const commitNew = useCallback(
    (url?: string, preloaded?: Page, parentId?: number, keepNavigatorOpen = false) => {
      const fresh: TabState = {
        id: nextTabId.current++,
        url: url ?? home,
        title: '',
        page: preloaded ?? null,
        back: [],
        forward: [],
        scrollY: 0,
        ...(parentId !== undefined ? { parentId } : {}),
      };
      activate(fresh, [...snapshotTabs(), fresh], keepNavigatorOpen);
    },
    [snapshotTabs, activate, home],
  );

  const commitClose = useCallback(
    (id: number) => {
      if (id !== activeTab) return setTabs((list_) => list_.filter((tab) => tab.id !== id));
      const index = tabs.findIndex((tab) => tab.id === id);
      const rest = tabs.filter((tab) => tab.id !== id);
      if (!rest.length) {
        const fresh: TabState = {
          id: nextTabId.current++,
          url: newTabUrl,
          title: '',
          page: null,
          back: [],
          forward: [],
          scrollY: 0,
        };
        return activate(fresh, [fresh]);
      }
      activate(rest[Math.min(index, rest.length - 1)], rest);
    },
    [activeTab, tabs, activate, newTabUrl],
  );

  // --- Tab transitions: the page strip (current page with a neighbour panel on each
  // side) slides like turning a page. A finger drags it directly; picking a tab
  // from the list first folds the navigator into its circle, then slides.
  const { width: screenW } = useWindowDimensions();

  // --- Split view (wide screens): two tabs side by side. The focused pane is the active
  // tab (the navigator drives it); the other shows its tab, and a tap there focuses it.
  // The divider resizes them; dragged almost to an edge, that pane leaves the split.
  const [split, setSplit] = useState<{ left: number; right: number } | null>(null);
  const splitRatio = useSharedValue(0.5); // the left pane's share, live while dragging
  const gutter = useSharedValue(GUTTER); // the divider's width (folds away as a pane closes)
  const [ratio, setRatio] = useState(0.5); // the same, committed (for layout maths in JS)
  const canSplit = screenW >= SPLIT_MIN;
  // Which tab sits in each pane. A tab switched to from outside the split takes the
  // focused pane's place: until the effect below records that, resolve it here from the
  // previously active tab's side, so no frame shows the wrong layout.
  const prevActive = useRef(activeTab);
  let leftId: number | null = null;
  let rightId: number | null = null;
  if (split && canSplit && tabs.some((tab) => tab.id === split.left) && tabs.some((tab) => tab.id === split.right)) {
    leftId = split.left;
    rightId = split.right;
    if (activeTab !== leftId && activeTab !== rightId) {
      if (prevActive.current === leftId) leftId = activeTab;
      else rightId = activeTab;
    }
  }
  const splitOn = leftId !== null && rightId !== null && leftId !== rightId;
  splitOnRef.current = splitOn;
  const otherId = splitOn ? (leftId === activeTab ? rightId : leftId) : null;
  const otherTab = otherId !== null ? tabs.find((tab) => tab.id === otherId) : undefined;

  /** Put tab `id` beside the current one (or swap it in for the tab already there). */
  const openSplit = useCallback(
    (id: number) => {
      if (id === activeTab) return;
      close();
      splitRatio.set(0.5);
      gutter.set(GUTTER);
      setRatio(0.5);
      setSplit({ left: activeTab, right: id });
    },
    [activeTab, close, splitRatio],
  );
  /** The tab list's split button: open beside, or (for the tab already beside) undo. */
  const toggleSplit = useCallback(
    (id: number) => {
      if (id !== otherId) return openSplit(id);
      close();
      setSplit(null);
    },
    [otherId, openSplit, close],
  );
  /** A tap on the other pane focuses it: its tab becomes the active one, in place. */
  const focusOther = useCallback(
    (y: number) => {
      if (otherId === null) return;
      sideScroll.current = { id: otherId, y };
      commitSelect(otherId);
    },
    [otherId, commitSelect],
  );
  /** The divider was dragged to an edge: that pane leaves the split (its tab stays open). */
  const closePane = useCallback(
    (side: 'left' | 'right') => {
      if (!split) return;
      const leaving = side === 'left' ? split.left : split.right;
      const staying = side === 'left' ? split.right : split.left;
      // No reset of splitRatio here: applied a frame before the pane unmounts, it sprang
      // back into view. openSplit resets it next time.
      setSplit(null);
      if (activeTab === leaving) commitSelect(staying); // keeps its page mounted (keepId)
    },
    [split, activeTab, commitSelect],
  );
  // Switching to a tab outside the split (tab list, new tab…) puts it in the focused pane.
  useEffect(() => {
    const prev = prevActive.current;
    prevActive.current = activeTab;
    setSplit((sp) => {
      if (!sp || activeTab === sp.left || activeTab === sp.right) return sp;
      if (prev === sp.left) return { ...sp, left: activeTab };
      if (prev === sp.right) return { ...sp, right: activeTab };
      return null;
    });
  }, [activeTab]);
  // A tab in the split was closed: the split ends.
  useEffect(() => {
    if (split && !(tabs.some((tab) => tab.id === split.left) && tabs.some((tab) => tab.id === split.right)))
      setSplit(null);
  }, [tabs, split]);

  // Content padding for a pane of width `w`: clear of the screen's side insets on its
  // outer edges, in a centred column no wider than READ_MAX.
  const paneContent = useCallback(
    (w: number, left: number, right: number) => {
      const side = 20 + Math.max(0, (w - left - right - 40 - READ_MAX) / 2);
      return {
        paddingTop: insets.top + 12,
        paddingBottom: insets.bottom,
        paddingLeft: left + side,
        paddingRight: right + side,
      };
    },
    [insets.top, insets.bottom],
  );
  const splitAvail = screenW - GUTTER;
  // Pane padding from the committed ratio (text reflows on release, not every frame).
  const fullContent = useMemo(
    () => paneContent(screenW, insets.left, insets.right),
    [paneContent, screenW, insets.left, insets.right],
  );
  const leftContent = useMemo(
    () => paneContent(ratio * splitAvail, insets.left, 0),
    [paneContent, ratio, splitAvail, insets.left],
  );
  const rightContent = useMemo(
    () => paneContent((1 - ratio) * splitAvail, 0, insets.right),
    [paneContent, ratio, splitAvail, insets.right],
  );
  // Live top edge of the navigator peel (from the bottom of the screen, including keyboard
  // lift), so streaming pages end their viewport right above it.
  const navTopSV = useSharedValue(insets.bottom + 12 + COLLAPSED);
  const streamFullContent = useMemo(() => ({ ...fullContent, paddingBottom: STREAM_BOTTOM }), [fullContent]);
  const streamLeftContent = useMemo(() => ({ ...leftContent, paddingBottom: STREAM_BOTTOM }), [leftContent]);
  const streamRightContent = useMemo(() => ({ ...rightContent, paddingBottom: STREAM_BOTTOM }), [rightContent]);
  // Pane widths. The left pane follows the divider live, the right one takes the rest; as
  // a pane closes, the divider folds away too, so the survivor ends at exactly full width.
  // Every pane always carries one of these, each setting its width explicitly: a width
  // written by an animated style stays on the native view after that style is dropped, so
  // a pane going from split to full screen (rotating to portrait) kept its landscape
  // width, wider than the screen, and the page was cut off.
  const leftPaneStyle = useAnimatedStyle(() => ({ width: splitRatio.get() * (screenW - gutter.get()) }));
  const rightPaneStyle = useAnimatedStyle(() => ({ width: (1 - splitRatio.get()) * (screenW - gutter.get()) }));
  const fullPaneStyle = useAnimatedStyle(() => ({ width: '100%' as const }));
  const gutterStyle = useAnimatedStyle(() => ({ width: gutter.get() }));
  // The divider: drags resize, a release near an edge closes that side.
  const dividerStart = useSharedValue(0.5);
  const divider = usePanGesture({
    enabled: splitOn,
    activeOffsetX: [-4, 4],
    hitSlop: { left: 12, right: 12 },
    onBegin: () => {
      'worklet';
      dividerStart.set(splitRatio.get());
    },
    onUpdate: (e) => {
      'worklet';
      splitRatio.set(Math.min(0.97, Math.max(0.03, dividerStart.get() + e.translationX / splitAvail)));
    },
    onDeactivate: (e) => {
      'worklet';
      const landing = splitRatio.get() + (e.velocityX * 0.08) / splitAvail;
      const spring = { duration: 300, dampingRatio: 1, overshootClamping: true };
      if (landing < SPLIT_CLOSE) {
        gutter.set(withSpring(0, spring));
        splitRatio.set(withSpring(0, spring, (done) => done && scheduleOnRN(closePane, 'left')));
      } else if (landing > 1 - SPLIT_CLOSE) {
        gutter.set(withSpring(0, spring));
        splitRatio.set(withSpring(1, spring, (done) => done && scheduleOnRN(closePane, 'right')));
      } else {
        const to = Math.min(0.75, Math.max(0.25, landing));
        splitRatio.set(withSpring(to, spring));
        scheduleOnRN(setRatio, to);
      }
    },
  });
  const pageX = useSharedValue(0);
  const hasPrev = useSharedValue(0);
  const hasNext = useSharedValue(0);
  const [jump, setJump] = useState<{ info: TabInfo; side: 1 | -1 } | null>(null);
  const [tabHandoff, setTabHandoff] = useState(false);
  const sliding = useRef(false);
  const tabIndex = tabs.findIndex((tab) => tab.id === activeTab);
  // Past the last tab there's always a new one waiting (unless this tab is itself
  // an empty new tab): swiping left from the end creates it.
  const currentIsEmpty = !!page && isInternal(page.url) && !back.length && !forward.length;
  const newTabInfo: TabInfo = { id: -2, url: newTabUrl, title: isInternal(newTabUrl) ? 'New tab' : '' };
  const canCreate = tabIndex === tabs.length - 1 && !currentIsEmpty;
  const leftPeek = jump?.side === -1 ? jump.info : tabInfos[tabIndex - 1];
  const rightPeek = jump?.side === 1 ? jump.info : (tabInfos[tabIndex + 1] ?? (canCreate ? newTabInfo : undefined));
  useEffect(() => {
    hasPrev.set(tabIndex > 0 ? 1 : 0);
    hasNext.set(tabIndex < tabs.length - 1 || canCreate ? 1 : 0);
  }, [tabIndex, tabs.length, canCreate, hasPrev, hasNext]);

  // Put the strip back at rest only once the incoming page is on screen at its final
  // scroll position: the panel that slid in and the real page are then identical, so
  // the swap is invisible. (Fallback in case a page never reports ready.)
  const settleStrip = useCallback(() => {
    if (!sliding.current) return;
    sliding.current = false;
    // "Ready" fires right after React commits; give Android two frames to actually
    // draw the page before the strip moves, or one frame would show nothing there.
    // Strip back at rest first, on the UI thread; only then release the pinned panel.
    // Released in the same breath, it could re-render (as the tab after it, often the
    // empty page) a frame before the strip moved, while still on screen: a flash.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        scheduleOnUI(() => {
          'worklet';
          pageX.set(0);
          scheduleOnRN(setJump, null);
          scheduleOnRN(setTabHandoff, false);
        }),
      ),
    );
  }, [pageX]);
  // Page loads use Material's "fade through": the old page fades out quickly, then the
  // new one fades in rising slightly (98% → 100%). They barely overlap, so two pages of
  // text never ghost over each other. The new page stays hidden until it's fully drawn.
  const [revealedId, setRevealedId] = useState<number | null>(null);
  const onMainReady = useCallback(() => {
    // An unloaded tab briefly renders an empty GemView while its page is fetched.
    // Keep the pinned neighbour visible until the real target page reports ready.
    if (tabHandoff && !page) return;
    settleStrip();
    const id = pageRef.current?.id ?? null;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        setRevealedId(id);
        setOutgoing(null);
      }),
    );
  }, [settleStrip, tabHandoff, page]);
  // Short pages never scroll, so GemView reports whether the content fits on screen.
  // Only clear on a true → false transition so restoring to the bottom of a long page keeps the pill.
  const onMainFits = useCallback(
    (fits: boolean) => {
      if (fits) {
        pageFits.current = true;
        if (atEndTarget.get() !== 1) {
          atEndTarget.set(1);
          atEnd.set(1);
        }
        showNav();
      } else if (pageFits.current) {
        pageFits.current = false;
        if (atEndTarget.get() !== 0) {
          atEndTarget.set(0);
          atEnd.set(0);
        }
      }
    },
    [atEnd, atEndTarget, showNav],
  );
  const startSettling = useCallback(() => {
    sliding.current = true;
    const fallback = () => {
      // A first paint from the empty loading page isn't the handoff target. Wait for
      // the request to produce its page before allowing the preview panel to leave.
      if (!pageRef.current) {
        setTimeout(fallback, 900);
        return;
      }
      settleStrip();
    };
    setTimeout(fallback, 900);
  }, [settleStrip]);

  // Prepared pages for panels beside this one (the built-in empty page, or a live stream
  // sliding in). Restored/unloaded tabs show TabPeek until focused and fetched fresh.
  const [neighbourPages, setNeighbourPages] = useState<Record<string, Page>>({});
  // (Also the tab in the other split pane, so it has its page ready.)
  const neighbourUrls = [leftPeek?.url, rightPeek?.url, otherTab?.url].filter(Boolean) as string[];
  useEffect(() => {
    for (const url of neighbourUrls) {
      if (neighbourPages[url]) continue;
      if (isInternal(url)) {
        const res: GeminiResponse = { url, status: 20, meta: 'text/x-joon', body: '' };
        setNeighbourPages((m) => ({ ...m, [url]: { id: -1, url, state: 'done', res } }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neighbourUrls.join('|')]);
  const neighbourScroll = (info: TabInfo) => tabs.find((tab) => tab.id === info.id)?.scrollY ?? 0;
  // Live tab state first (it reflects reloads and navigation), then the loaded copy.
  const neighbourPage = (info: TabInfo) => tabs.find((tab) => tab.id === info.id)?.page ?? neighbourPages[info.url];

  /** Fold the navigator, slide the strip toward `side`, then run `commit` (the actual switch). */
  const slide = useCallback(
    (side: 1 | -1, info: TabInfo | null, commit: () => void) => {
      const wasOpen = openRef.current;
      const hadSection = sectionRef.current !== 'none';
      const targetPinned = info && !isInternal(info.url) ? pinnedInputsRef.current[siteRoot(info.url)] : undefined;
      if (targetPinned) {
        setInput(targetPinned);
        setSection('input');
      } else {
        close(false);
      }
      const wait = hadSection ? PHASE_MS + COLLAPSE_MS : COLLAPSE_MS; // both phases
      if (splitOn) {
        // Split view: no strip to slide (the pane is narrower, with nothing beside it).
        // The switch happens in place, in the focused pane.
        if (wasOpen && !targetPinned) setTimeout(commit, wait);
        else commit();
        return;
      }
      // Don't let another swipe interrupt this panel while it is moving or handing
      // off to the tab page underneath it.
      setTabHandoff(true);
      if (info) setJump({ info, side });
      const go = () => {
        pageX.set(
          withTiming(
            -side * screenW,
            { duration: 340, easing: EASE_PAGE, reduceMotion: ReduceMotion.System },
            (done) => {
              if (done) scheduleOnRN(finishSlide, commit);
            },
          ),
        );
      };
      if (wasOpen && !targetPinned) setTimeout(go, wait);
      else go();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [close, pageX, screenW, splitOn],
  );
  const finishSlide = (commit: () => void) => {
    startSettling();
    commit();
  };

  /** The page a tab will show, ready before any slide starts (live memory or empty page). */
  const preload = useCallback(async (url: string, inMemory?: Page | null): Promise<Page | undefined> => {
    if (inMemory) return inMemory;
    if (isFeedUrl(url)) {
      await ensureFeedStoreLoaded();
      const found: Page = { id: -1, url, state: 'done', res: { url, status: 20, meta: 'text/x-joon-feed', body: '' } };
      setNeighbourPages((m) => (m[url] ? m : { ...m, [url]: found }));
      return found;
    }
    if (isInternal(url) || isHistoryUrl(url) || isBookmarksUrl(url)) {
      const found: Page = { id: -1, url, state: 'done', res: { url, status: 20, meta: 'text/x-joon', body: '' } };
      setNeighbourPages((m) => (m[url] ? m : { ...m, [url]: found }));
      return found;
    }
    return undefined;
  }, []);

  const selectTab = useCallback(
    async (id: number) => {
      const target = tabs.findIndex((tab) => tab.id === id);
      if (id === activeTab || target < 0) return close();
      await preload(tabs[target].url, tabs[target].page);
      slide(target > tabIndex ? 1 : -1, tabInfos[target], () => commitSelect(id));
    },
    [tabs, activeTab, tabIndex, tabInfos, slide, commitSelect, close, preload],
  );
  const newTab = useCallback(
    async (url?: string, parentId?: number) => {
      const target = url ?? newTabUrl;
      const ready = await preload(target);
      const known = visits.find((v) => v.url === target)?.title ?? ''; // its title from history
      slide(1, { id: -1, url: target, title: isInternal(target) ? 'New tab' : known }, () =>
        commitNew(target, ready, parentId),
      );
    },
    [slide, commitNew, newTabUrl, preload, visits],
  );
  // Links from other apps (gemini://, titan://, gopher://, gophers://, finger://) while Joon is running.
  const newTabRef = useRef(newTab);
  newTabRef.current = newTab;
  const searchEngineRef = useRef(settings.searchEngine);
  searchEngineRef.current = settings.searchEngine;
  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => {
      if (url.toLowerCase().startsWith('misfin:')) openMisfinRef.current(url);
      else if (isTitanUrl(url)) openTitanRef.current(url);
      else if (isBrowsable(url)) newTabRef.current(url);
    });
    return () => sub.remove();
  }, []);
  // Text shared to Joon from Android's share sheet while running: open links, search plain text.
  useEffect(() => {
    if (!GeminiSocket) return;
    const sub = GeminiSocket.addListener('onSharedText', ({ text }) => {
      const trimmed = text?.trim();
      if (!trimmed) return;
      const target = addressTarget(trimmed, searchEngineRef.current).url;
      if (target.toLowerCase().startsWith('misfin:')) openMisfinRef.current(target);
      else if (isTitanUrl(target)) openTitanRef.current(target);
      else if (isBrowsable(target)) newTabRef.current(target);
      else
        setToast({
          id: Date.now(),
          url: target,
          icon: 'alert-circle-outline',
          ...unsupportedProtocol(target),
          full: target,
        });
    });
    return () => sub.remove();
  }, []);

  const incomingStream = useRef<string | null>(null);
  /** "Open live in new tab": the stream gets its own tab; this one stays free for posting. */
  const openLive = useCallback(
    async (url: string) => {
      stopLoading(); // the ordinary request would never finish
      const stream = openStream(url, await clientCertFor(url));
      const res: GeminiResponse = { url, status: 20, meta: 'text/plain', body: '' };
      const live: Page = { id: ++reqId.current, url, stream, state: 'done', res };
      if (!pageRef.current) return show(live, 'push'); // nothing here yet: stream in this tab
      if (canSplit) {
        // Wide screen: the stream opens beside this tab, which stays focused for posting.
        const fresh: TabState = {
          id: nextTabId.current++,
          url,
          title: displayUrl(url).host,
          page: live,
          back: [],
          forward: [],
          scrollY: 0,
          parentId: activeTab,
        };
        setTabs((list_) => [...list_, fresh]);
        openSplit(fresh.id);
        return;
      }
      setNeighbourPages((m) => ({ ...m, [url]: live })); // the panel that slides in is the live page
      incomingStream.current = stream; // not in any tab until the slide lands: keep it connected
      slide(1, { id: -1, url, title: displayUrl(url).host }, () => {
        incomingStream.current = null;
        commitNew(url, live, activeTab);
      });
    },
    [stopLoading, clientCertFor, show, slide, commitNew, canSplit, openSplit, activeTab],
  );
  openLiveRef.current = openLive;

  // A stream stays connected while its page is showing in any tab. Left behind in
  // back/forward it disconnects (its text stays readable); once no page refers to it,
  // it's forgotten.
  useEffect(() => {
    const showing = new Set<string>(incomingStream.current ? [incomingStream.current] : []);
    const kept = new Set<string>();
    const others = tabs.filter((tab) => tab.id !== activeTab);
    [page, ...others.map((tab) => tab.page)].forEach((p) => p?.stream && showing.add(p.stream));
    [...back, ...forward, ...others.flatMap((tab) => [...tab.back, ...tab.forward])].forEach(
      (e) => e.page?.stream && kept.add(e.page.stream),
    );
    for (const id of streamIds()) {
      if (showing.has(id)) continue;
      if (kept.has(id)) closeStream(id);
      else dropStream(id);
    }
  }, [page, tabs, activeTab, back, forward]);

  const closeTab = useCallback(
    (id: number) => {
      if (id !== activeTab) return commitClose(id);
      const rest = tabInfos.filter((tab) => tab.id !== id);
      if (!rest.length) return slide(1, { id: -1, url: newTabUrl, title: 'New tab' }, () => commitClose(id));
      const next = rest[Math.min(tabIndex, rest.length - 1)];
      slide(tabIndex < rest.length ? 1 : -1, next, () => commitClose(id));
    },
    [activeTab, tabInfos, tabIndex, slide, commitClose, newTabUrl],
  );

  // Swipe between tabs. Follows the finger; a short or slow drag springs back.
  const switchByRef = useRef<(dir: 1 | -1, fromNavigator?: boolean) => void>(() => {});
  switchByRef.current = (dir, fromNavigator = false) => {
    const target = tabs[tabIndex + dir];
    // Pin the panel that's on screen to the tab it shows. Once the switch commits, that
    // side's "next tab" changes, and without the pin the visible panel would re-render as
    // a different tab until the strip snaps back: the flash. (The tab list already did this.)
    if (target) {
      setJump({ info: tabInfos[tabIndex + dir], side: dir });
      startSettling();
      commitSelect(target.id);
    } else if (dir === 1 && canCreate) {
      setJump({ info: newTabInfo, side: 1 });
      startSettling();
      // A navigator swipe that creates the default empty page leaves its URL row
      // open. Existing tabs and home-in-new-tabs targets keep the normal closed state.
      commitNew(
        newTabUrl,
        isInternal(newTabUrl) ? neighbourPage(newTabInfo) : undefined,
        undefined,
        fromNavigator && isInternal(newTabUrl),
      ); // empty page is ready; real URLs load fresh
    } else {
      pageX.set(0);
    }
  };
  const switchBy = useCallback((dir: 1 | -1, fromNavigator = false) => switchByRef.current(dir, fromNavigator), []);
  // Android's back gesture is a horizontal drag from either screen edge. Drags that
  // start in those edge zones belong to the system, never to tab switching.
  const fromEdge = useSharedValue(0);
  // A long-press then drag is text selection, not a tab swipe: a drag that only starts
  // after the finger held still is left alone.
  const touchedAt = useSharedValue(0);
  const heldFirst = useSharedValue(0);
  const blockNavigatorTap = useCallback(() => {
    navigatorTapBlockedUntil.current = Date.now() + 320;
  }, []);
  const makeTabPanConfig = (enabled: boolean, fromNavigator: boolean) => ({
    enabled,
    activeOffsetX: [-30, 30] as [number, number],
    failOffsetY: [-10, 10] as [number, number],
    onBegin: (e: { absoluteX: number }) => {
      'worklet';
      fromEdge.set(fromNavigator ? 0 : e.absoluteX < BACK_EDGE || e.absoluteX > screenW - BACK_EDGE ? 1 : 0);
      touchedAt.set(Date.now());
    },
    onActivate: () => {
      'worklet';
      heldFirst.set(fromNavigator ? 0 : Date.now() - touchedAt.get() > HOLD_MS ? 1 : 0);
      if (fromNavigator && !fromEdge.get() && !heldFirst.get()) scheduleOnRN(blockNavigatorTap);
    },
    onUpdate: (e: { translationX: number }) => {
      'worklet';
      if (fromEdge.get() || heldFirst.get()) return;
      let x = e.translationX;
      if ((x > 0 && !hasPrev.get()) || (x < 0 && !hasNext.get())) x = rubberband(x, screenW) * 0.5;
      pageX.set(x);
    },
    onDeactivate: (e: { canceled: boolean; velocityX: number }) => {
      'worklet';
      if (fromNavigator && !fromEdge.get() && !heldFirst.get()) scheduleOnRN(blockNavigatorTap);
      if (e.canceled) {
        pageX.set(withSpring(0, { duration: 220, dampingRatio: 1, overshootClamping: true }));
        return;
      }
      if (fromEdge.get() || heldFirst.get()) return;
      const landing = pageX.get() + project(e.velocityX);
      const spring = { duration: 320, dampingRatio: 1, velocity: e.velocityX, overshootClamping: true };
      if (landing < -screenW * 0.35 && hasNext.get()) {
        scheduleOnRN(setTabHandoff, true);
        pageX.set(withSpring(-screenW, spring, (done) => done && scheduleOnRN(switchBy, 1, fromNavigator)));
      } else if (landing > screenW * 0.35 && hasPrev.get()) {
        scheduleOnRN(setTabHandoff, true);
        pageX.set(withSpring(screenW, spring, (done) => done && scheduleOnRN(switchBy, -1, fromNavigator)));
      } else {
        pageX.set(withSpring(0, { duration: 320, dampingRatio: 0.8, velocity: e.velocityX }));
      }
    },
  });
  const gestureAvailable = !viewer && !menu && selectAt === null && !splitOn && !tabHandoff;
  const pan = usePanGesture(makeTabPanConfig(settings.pageSwipes && gestureAvailable, false));
  // Gesture Handler's web pan can claim pointer clicks before nested Pressables
  // receive them. Browser users use the visible tab controls instead.
  const navigatorPan = usePanGesture(makeTabPanConfig(Platform.OS !== 'web' && gestureAvailable && section === 'none', true));
  const stripStyle = useAnimatedStyle(() => ({ transform: [{ translateX: pageX.get() }] }));

  // Stable props for the (memoized) navigator: no re-render unless something it shows changed.
  const newTabHome = useCallback(() => newTab(), [newTab]);
  const findState = useMemo(
    () => ({ query: findQuery, count: matches.length, index: Math.min(findIndex, Math.max(0, matches.length - 1)) }),
    [findQuery, matches.length, findIndex],
  );

  // --- TOFU: the user trusts the new certificate
  const trust = useCallback(async () => {
    if (!certWarning) return;
    const { host, fingerprint, expires, url } = certWarning;
    await trustCert(host, fingerprint, expires);
    if (isTitanUrl(url)) {
      openTitanRef.current(url);
      return;
    }
    collapseThen(() => load(url));
  }, [certWarning, collapseThen, load]);
  const pageHost = useMemo(() => displayUrl(pageUrl).host, [pageUrl]);
  // Lagrange's urlRoot for the capsule-home pill shown at the bottom of a page,
  // including when the current page is already the capsule root.
  const siteHome = useMemo<SiteHome | undefined>(() => {
    if (!page || isInternal(page.url)) return undefined;
    const scheme = parse(page.url).scheme;
    if (!['gemini', 'gopher', 'gopher+', 'gophers', 'spartan', 'nex', 'guppy', 'scroll'].includes(scheme)) return undefined;
    const root = siteRoot(page.url);
    const current = visitKey(page.url) === visitKey(root);
    const rp = parse(root);
    const user = /^\/~([^/?]+)\/?$/.exec(rp.path) ?? /^\/users\/([^/?]+)\/?$/i.exec(rp.path);
    const label = user ? (rp.path.startsWith('/~') ? `~${user[1]}` : `users/${user[1]}`) : (rp.authority ?? root);
    return { url: root, label, current };
  }, [page]);
  const goSiteHome = useCallback((url: string) => {
    if (pageRef.current && visitKey(pageRef.current.url) === visitKey(url)) {
      list.current?.scrollToOffset({ offset: 0, animated: true });
      return;
    }
    collapseThen(() => load(url));
  }, [collapseThen, load]);

  // Which identity this page is shown to (recomputed when identities change).
  const identityName = useMemo(
    () => identities.forUrl(pageUrl)?.identity.name,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [identities.items, pageUrl],
  );
  const titanIdentityName = useMemo(
    () => (titanTarget ? identities.forUrl(titanTarget.url)?.identity.name : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [identities.items, titanTarget],
  );
  const titanSavedToken = useMemo(
    () => (titanTarget ? titanTokens.tokenForUrl(titanTarget.url) : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [titanTokens.tokens, titanTokens.tokenForUrl, titanTarget],
  );

  // An identity was switched on/off: once that has committed, retry the request
  // that asked for it, or reload the page it now applies to.
  const onIdentityChanged = useCallback(() => {
    reloadPending.current = true;
  }, []);
  useEffect(() => {
    if (!reloadPending.current) return;
    reloadPending.current = false;
    if (certRequest) {
      if (isTitanUrl(certRequest.url)) {
        openTitanRef.current(certRequest.url);
        return;
      }
      closeOnSuccess.current = true;
      load(certRequest.url, 'push', undefined, certRequest.from);
    } else {
      load(pageUrl, 'reload');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identities.items]);

  const onInputDraftChange = useCallback((text: string) => {
    const cur = inputRef.current;
    if (!cur || cur.status === 11) return;
    if (text) draftsRef.current.set(cur.url, text);
    else {
      draftsRef.current.delete(cur.url);
      if (!inputFocusedRef.current && pendingReloadRef.current) silentReloadRef.current();
    }
  }, []);

  const onInputFocusChange = useCallback((focused: boolean) => {
    inputFocusedRef.current = focused;
    if (focused) return;
    const cur = inputRef.current;
    const hasDraft = cur ? (draftsRef.current.get(cur.url) ?? '').length > 0 : false;
    if (!hasDraft && pendingReloadRef.current) silentReloadRef.current();
  }, []);

  const cycleReload = useCallback(() => {
    const current = pageRef.current;
    if (!current || isInternal(current.url) || current.stream) return;
    const site = siteRoot(current.url);
    setAutoReloads((prev) => {
      const cur = prev[site] ?? 0;
      const idx = RELOAD_CYCLE.indexOf(cur);
      const next = RELOAD_CYCLE[(idx + 1) % RELOAD_CYCLE.length];
      const updated = { ...prev };
      if (next) updated[site] = next;
      else delete updated[site];
      AsyncStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify(updated)).catch(() => {});
      if (!next) {
        pendingReloadRef.current = false;
        setPendingReload(false);
      }
      return updated;
    });
  }, []);

  const togglePinInput = useCallback(() => {
    const cur = inputRef.current;
    if (!cur || cur.status === 11) return;
    const site = siteRoot(cur.url);
    if (pinnedInputsRef.current[site]) {
      // Unpinning keeps the input open without contracting; the URL bar stays on input.url.
      setPinnedInputs((p) => {
        const next = { ...p };
        delete next[site];
        return next;
      });
      return;
    }
    setPinnedInputs((p) => ({ ...p, [site]: cur }));
  }, []);

  const answer = useCallback(
    async (text: string, isPinned: boolean): Promise<boolean> => {
      const req = inputRef.current;
      if (!req) return false;
      const renameTarget = parseFeedRenameUrl(req.url);
      if (renameTarget) {
        draftsRef.current.delete(req.url);
        collapseThen(() => load(feedRenameUrl(renameTarget.url, text)));
        return true;
      }
      const editTarget = parseFeedEditUrl(req.url);
      if (editTarget) {
        draftsRef.current.delete(req.url);
        collapseThen(() => load(feedEditUrl(editTarget.url, text)));
        return true;
      }
      const url = `${withoutQuery(req.url)}?${encodeURIComponent(text)}`;
      if (!isPinned || req.status === 11 || req.url.startsWith('joon://')) {
        draftsRef.current.delete(req.url);
        pendingReloadRef.current = false;
        setPendingReload(false);
        collapseThen(() => load(url));
        return true;
      }
      const targetTabId = activeTabRef.current;
      const pinnedSite = siteRoot(req.url);
      setInputSending(true);
      try {
        const res = await fetchAny(url, clientCertFor, undefined, {
          scrollLanguages: scrollLanguagesRef.current,
        });
        if (res.status >= 20 && res.status < 30) {
          draftsRef.current.delete(req.url);
          if (targetTabId === activeTabRef.current) {
            pendingReloadRef.current = false;
            setPendingReload(false);
            if (!pageRef.current?.stream) silentReloadRef.current();
          }
          return true;
        }
        if (res.status >= 30 && res.status < 40 && isTitanUrl(res.url)) {
          draftsRef.current.delete(req.url);
          if (targetTabId === activeTabRef.current) openTitanRef.current(res.url);
          return true;
        }
        if (res.status >= 10 && res.status < 20) {
          draftsRef.current.delete(req.url);
          const nextInput: InputRequest = { url: res.url, status: res.status, meta: res.meta };
          setInput(nextInput);
          const nextSite = siteRoot(res.url);
          if (res.status === 10 && pinnedInputsRef.current[pinnedSite] && nextSite === pinnedSite) {
            // Keep pinned on the same site when the server auto-reopens the input (e.g. mozz.chat).
            setPinnedInputs((p) => ({ ...p, [pinnedSite]: nextInput }));
            if (targetTabId === activeTabRef.current) {
              pendingReloadRef.current = false;
              setPendingReload(false);
              if (!pageRef.current?.stream) silentReloadRef.current();
            }
            return true;
          }
          if (res.status === 11) {
            setPinnedInputs((p) => {
              const next = { ...p };
              delete next[pinnedSite];
              return next;
            });
          }
          return true;
        }
        if (res.status >= 60 && res.status < 70) {
          if (targetTabId === activeTabRef.current) {
            setCertRequest({
              url: res.url,
              status: res.status,
              meta: res.meta,
              from: [url, ...(res.redirects ?? [])],
            });
            openSection('identities');
          }
          return false;
        }
        log.info(`pinned input failed (${res.status}): ${url}: ${res.meta}`);
        setToast({
          id: Date.now(),
          url,
          ...describeStatus(res.status, res.meta),
          full: `${res.status} ${res.meta}`.trim(),
        });
        return false;
      } catch (e: any) {
        if (e instanceof CertChanged) {
          const { host, known, fingerprint, expires } = e;
          setCertWarning({ host, known, fingerprint, expires, url });
          openSection('trust');
          return false;
        }
        log.info(`pinned input failed (handled): ${url}: ${e?.message ?? e}`);
        setToast({
          id: Date.now(),
          url,
          ...describeError(e, url),
          full: `${url}\n${String(e?.message ?? e)}`,
        });
        return false;
      } finally {
        setInputSending(false);
      }
    },
    [collapseThen, load, clientCertFor, openSection],
  );
  const prefetchTitanExisting = useCallback(
    async (target: TitanTarget, force = false) => {
      const seq = ++titanFetchSeqRef.current;
      const sourceUrl = companionGeminiUrl(target.url);
      setTitanLoadingExisting(true);
      setTitanPrefetchError(null);
      try {
        const res = await fetchGemini(sourceUrl, clientCertFor);
        if (seq !== titanFetchSeqRef.current || titanTargetRef.current?.url !== target.url) return;
        if (res.status >= 60 && res.status < 70) {
          setCertRequest({ url: res.url, status: res.status, meta: res.meta });
          openSection('identities');
          return;
        }
        if (res.status >= 40) {
          setTitanPrefetchError(`Couldn't load existing (${res.status}).`);
          return;
        }
        const mime = res.meta.toLowerCase();
        if (mime !== '' && !mime.startsWith('text/')) {
          setTitanPrefetchError("Existing page isn't text.");
          return;
        }
        if (!force && titanTextEditedRef.current) return;
        const baseMime = res.meta.split(';')[0].trim();
        const prev = titanDraftsRef.current.get(target.url);
        if (!prev) return;
        const next: TitanDraft = {
          ...prev,
          mode: 'text',
          text: res.body,
          mime: target.mime ?? (baseMime || defaultTitanMime(target.url, 'text')),
        };
        titanDraftsRef.current.set(target.url, next);
        setTitanDraft(next);
      } catch (e: any) {
        if (seq !== titanFetchSeqRef.current || titanTargetRef.current?.url !== target.url) return;
        if (e instanceof CertChanged) {
          const { host, known, fingerprint, expires } = e;
          setCertWarning({ host, known, fingerprint, expires, url: sourceUrl });
          openSection('trust');
          return;
        }
        log.info(`titan edit prefetch failed (handled): ${sourceUrl}: ${e?.message ?? e}`);
        setTitanPrefetchError("Couldn't load existing.");
      } finally {
        if (seq === titanFetchSeqRef.current) setTitanLoadingExisting(false);
      }
    },
    [clientCertFor, openSection],
  );

  const openTitan = useCallback(
    (rawUrl: string) => {
      const target = parseTitanUrl(rawUrl);
      const saved = titanDraftsRef.current.get(target.url);
      const siteToken = titanTokens.tokenForUrl(target.url);
      const urlHasToken = target.token !== undefined;
      const useSiteToken = !urlHasToken && !saved?.token && !!siteToken;
      const draft: TitanDraft = saved
        ? {
            ...saved,
            mime: target.mime ?? saved.mime,
            token: urlHasToken ? target.token! : saved.token || siteToken,
            tokenFromSite: useSiteToken ? true : urlHasToken ? false : saved.tokenFromSite,
            params: target.params.length ? target.params : saved.params,
          }
        : {
            mode: 'text',
            text: '',
            mime: target.mime ?? defaultTitanMime(target.url, 'text'),
            token: urlHasToken ? target.token! : siteToken,
            tokenFromSite: useSiteToken,
            params: target.params,
          };
      titanDraftsRef.current.set(target.url, draft);
      titanTextEditedRef.current = false;
      setTitanTarget(target);
      setTitanDraft(draft);
      setTitanPrefetchError(null);
      setTitanLoadingExisting(false);
      setCertRequest(null);
      setCertWarning(null);
      openSection('titan');

      // If the app is still hydrating SecureStore on cold start, fill token once ready.
      if (!urlHasToken && !draft.token) {
        titanTokens
          .loadTokenForUrl(target.url)
          .then((tok) => {
            if (!tok || titanTargetRef.current?.url !== target.url) return;
            const cur = titanDraftsRef.current.get(target.url);
            if (!cur || cur.token) return;
            const next: TitanDraft = { ...cur, token: tok, tokenFromSite: true };
            titanDraftsRef.current.set(target.url, next);
            setTitanDraft(next);
          })
          .catch(() => {});
      }

      // Titan `;edit` extension: pre-fetch existing content from companion gemini:// URL.
      if (target.edit && !draft.text) {
        prefetchTitanExisting(target, false);
      }
    },
    [openSection, titanTokens, prefetchTitanExisting],
  );
  openTitanRef.current = openTitan;

  const onTitanDraftChange = useCallback((next: TitanDraft) => {
    const cur = titanTargetRef.current;
    if (cur) {
      const prev = titanDraftsRef.current.get(cur.url);
      if (prev && next.text !== prev.text) titanTextEditedRef.current = true;
      titanDraftsRef.current.set(cur.url, next);
    }
    setTitanDraft(next);
  }, []);

  const saveTitanSiteToken = useCallback(
    (token: string) => {
      const cur = titanTargetRef.current;
      if (!cur) return;
      titanTokens.setToken(titanSiteKey(cur.url), token).catch(() => {});
      const prev = titanDraftsRef.current.get(cur.url);
      if (prev) {
        const next: TitanDraft = { ...prev, token: token.trim(), tokenFromSite: true };
        titanDraftsRef.current.set(cur.url, next);
        setTitanDraft(next);
      }
    },
    [titanTokens],
  );

  const uploadTitan = useCallback(
    async (draft: TitanDraft) => {
      const target = titanTargetRef.current;
      if (!target) return;
      const payload =
        draft.mode === 'file' && draft.file
          ? { size: draft.file.size, base64: draft.file.base64 }
          : utf8ToBase64(draft.text);
      setTitanSending(true);
      try {
        const res = await titanUpload(
          target.url,
          {
            payloadBase64: payload.base64,
            size: payload.size,
            mime: draft.mime,
            token: draft.token,
            params: draft.params,
          },
          clientCertFor,
        );
        if (res.status >= 30 && res.status < 40 && isTitanUrl(res.url)) {
          titanDraftsRef.current.delete(target.url);
          openTitanRef.current(res.url);
        } else if (res.status >= 10 && res.status < 20) {
          setInput({ url: res.url, status: res.status, meta: res.meta });
          openSection('input');
        } else if (res.status >= 60 && res.status < 70) {
          setCertRequest({ url: res.url, status: res.status, meta: res.meta });
          openSection('identities');
        } else if (res.status >= 40) {
          setToast({
            id: Date.now(),
            url: res.url,
            ...describeStatus(res.status, res.meta),
            full: `${res.status} ${res.meta}`.trim(),
          });
        } else {
          titanDraftsRef.current.delete(target.url);
          setTitanTarget(null);
          setTitanDraft(null);
          collapseThen(() => {
            show({ id: ++reqId.current, url: res.url, state: 'done', res }, 'push');
            if (res.status >= 20 && res.status < 30 && res.redirects) {
              putCached(res);
              const mime = res.meta.toLowerCase();
              if (mime === '' || mime.startsWith('text/gemini')) {
                const heading = /^#{1,3}[ \t]*(.+)$/m.exec(res.body)?.[1]?.trim();
                addVisit(res.url, heading || displayUrl(res.url).host, res.redirects);
              }
            }
          });
        }
      } catch (e: any) {
        if (e instanceof CertChanged) {
          const { host, known, fingerprint, expires } = e;
          setCertWarning({ host, known, fingerprint, expires, url: target.url });
          openSection('trust');
          return;
        }
        log.info(`titan upload failed (handled): ${target.url}: ${e?.message ?? e}`);
        setToast({
          id: Date.now(),
          url: target.url,
          ...describeError(e, target.url),
          full: `${target.url}\n${String(e?.message ?? e)}`,
        });
      } finally {
        setTitanSending(false);
      }
    },
    [clientCertFor, openSection, collapseThen, show, addVisit],
  );

  const submitAddress = useCallback(
    (text: string) => {
      if (!text.trim()) return;
      const target = addressTarget(text, settings.searchEngine).url;
      if (target.toLowerCase().startsWith('misfin:')) {
        openMisfinRef.current(target);
        return;
      }
      if (isTitanUrl(target)) {
        openTitan(target);
        return;
      }
      collapseThen(() => load(target));
    },
    [collapseThen, load, openTitan, settings.searchEngine],
  );
  const openNav = useCallback(() => {
    // A React Native Pressable may release after the ancestor pan has already
    // completed. Ignore that trailing tap so one touch cannot open after switching.
    if (Date.now() < navigatorTapBlockedUntil.current) return;
    showNav();
    setToast(null);
    const pageSite = pageRef.current && !isInternal(pageRef.current.url) ? siteRoot(pageRef.current.url) : null;
    const pinned = pageSite ? pinnedInputsRef.current[pageSite] : undefined;
    if (pinned) {
      setInput(pinned);
      setSection('input');
    }
    setOpen(true);
  }, [showNav]);
  const retryToast = useCallback(() => {
    if (!toast) return;
    setToast(null);
    collapseThen(() => load(toast.url));
  }, [toast, collapseThen, load]);
  const openFeed = useCallback(() => collapseThen(() => load(FEED_URL, 'push')), [collapseThen, load]);
  const handleAddToFeed = useCallback(
    async (targetUrl: string) => {
      setOpen(false);
      setSection('none');
      Keyboard.dismiss();
      const result = await addToFeed(targetUrl, clientCertFor);
      if (result.ok) {
        const onTimeline = pageRef.current?.url === FEED_URL;
        setToast({
          id: Date.now(),
          url: result.source.url,
          kind: onTimeline ? 'info' : 'offer',
          icon: 'checkmark-circle-outline',
          title: result.alreadyAdded ? 'Updated in Joonkiri' : 'Added to Joonkiri',
          detail: result.source.title,
          ...(onTimeline ? {} : { action: { label: 'Open Joonkiri', onPress: openFeed } }),
          retry: false,
        });
      } else {
        setToast({
          id: Date.now(),
          url: targetUrl,
          title: "Couldn't add feed",
          detail: result.error,
          full: `${targetUrl}\n${result.error}`,
          retry: false,
        });
      }
    },
    [clientCertFor, openFeed],
  );
  addToFeedRef.current = handleAddToFeed;

  const dismissToast = useCallback(() => setToast(null), []);
  const toggleSection = useCallback((s: Section) => {
    if (s !== 'history') Keyboard.dismiss();
    const pageSite = pageRef.current && !isInternal(pageRef.current.url) ? siteRoot(pageRef.current.url) : null;
    const hasPinned = !!pageSite && !!pinnedInputsRef.current[pageSite];
    setSection((cur) => (cur === s ? (hasPinned ? 'input' : 'none') : s));
  }, []);

  // The focused page's padding: the whole screen, or its pane in split view.
  const contentStyle = !splitOn ? fullContent : leftId === activeTab ? leftContent : rightContent;

  // Split view's other pane: its page, its own colours, and where it's scrolled (handed
  // over when a tap focuses it).
  const themeForUrl = useThemeFor();
  const idlePage = otherTab ? (otherTab.page ?? neighbourPages[otherTab.url]) : undefined;
  const idleTheme = useMemo(() => (otherTab ? themeForUrl(otherTab.url) : t), [otherTab, themeForUrl, t]);
  const idleIsLocal = !!idlePage && (isHistoryUrl(idlePage.url) || isBookmarksUrl(idlePage.url));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const idleLines = useMemo(
    () => linesFor(idlePage ?? null, localPages),
    [idlePage, idlePage?.stream && streamVersion, idleIsLocal && localPages],
  );
  const idleY = useSharedValue(0);
  useEffect(() => {
    if (otherTab) idleY.set(otherTab.scrollY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otherId]);
  const idleScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      idleY.set(e.contentOffset.y);
    },
  });

  /**
   * One pane: a tab's page. Every pane has the same structure and is keyed by its tab, so
   * focusing one only changes props: nothing remounts, reloads or flashes. The focused
   * pane is the live page (navigator, links, media, tab swipes when not split); the other
   * is a quiet view of its tab where a tap focuses it.
   */
  const pane = (tabId: number, where: 'full' | 'left' | 'right') => {
    const live = tabId === activeTab;
    const shown = live ? page : idlePage;
    const pt = live ? t : idleTheme;
    const tab = live ? undefined : otherTab;
    const paneContentStyle = shown?.stream
      ? where === 'full'
        ? streamFullContent
        : where === 'left'
          ? streamLeftContent
          : streamRightContent
      : where === 'full'
        ? fullContent
        : where === 'left'
          ? leftContent
          : rightContent;
    return (
      <Animated.View
        key={`pane-${tabId}`}
        // No flex here: flex: 1 would override the explicit width.
        style={[
          where === 'left' ? leftPaneStyle : where === 'right' ? rightPaneStyle : fullPaneStyle,
          styles.clip,
          { backgroundColor: pt.bg },
        ]}
        // Split: touching the other pane focuses it straight away (on touch, not on lift),
        // so the same tap can already follow a link there, and a scroll just focuses it.
        // onTouchStart only listens: it never takes the touch from the page.
        onTouchStart={live ? undefined : () => focusOther(idleY.get())}
      >
        <View style={styles.root}>
          <Animated.View style={[styles.root, live && stripStyle]}>
            {/* The page stays exactly as it is while the next one loads (the spinner in the
                  navigator says it's loading); then the new page fades through. */}
            <View style={styles.root}>
              <Animated.View
                key={shown?.id ?? 0}
                style={[styles.root, live && fadeThrough(!outgoing || page?.id === revealedId, reduced)]}
              >
                {live || shown ? (
                  <GemView
                    ref={live ? list : undefined}
                    lines={live ? lines : idleLines}
                    t={pt}
                    pageHost={live ? pageHost : displayUrl(tab?.url ?? '').host}
                    pageScheme={live && page ? parse(page.url).scheme : parse(tab?.url ?? '').scheme}
                    tabSwipeGesture={live ? pan : undefined}
                    visited={visited}
                    media={live ? media : NO_MEDIA}
                    onMedia={live ? toggleMedia : noop}
                    onAutoMedia={live && settings.autoLoadMedia ? autoLoadMedia : undefined}
                    inlineMedia={settings.inlineMedia}
                    onView={live ? setViewer : noop}
                    onLink={live ? navigate : noop}
                    onInputRequest={live ? openProtocolInput : undefined}
                    onLinkMenu={live ? linkMenu : noop}
                    onPageMenu={live ? pageMenu : undefined}
                    onSaveFile={live ? saveFile : noop}
                    onAddToFeed={live ? handleAddToFeed : undefined}
                    feedChip={live ? feedChip : undefined}
                    onScroll={live ? onScroll : idleScroll}
                    scrollY={live ? lastY : undefined}
                    contentStyle={paneContentStyle}
                    refreshing={live && refreshing}
                    onRefresh={live ? reload : noop}
                    restoreY={live ? page?.restoreY : tab?.scrollY || undefined}
                    canRefresh={live && !!page && !isInternal(page.url)}
                    find={live ? find : undefined}
                    onReady={live ? onMainReady : undefined}
                    onFits={live ? onMainFits : undefined}
                    onSelectText={live ? enterSelect : undefined}
                    follow={!!shown?.stream}
                    navTop={live ? navTopSV : undefined}
                    reserveNavigatorSpace={live}
                  />
                ) : (
                  // Not loaded yet (a restored tab with no saved copy): focusing loads it.
                  <View style={styles.sideEmpty}>
                    <Text numberOfLines={1} style={[styles.peekHost, { color: pt.muted }]}>
                      {displayUrl(tab?.url ?? '').host || 'New tab'}
                    </Text>
                  </View>
                )}
              </Animated.View>
              {live && outgoing && (
                <Animated.View
                  key={outgoing.id}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                  exiting={reduced || page?.noFade ? undefined : FadeOut.duration(120)} // tab handoffs have their own transition
                >
                  <GemView
                    lines={outgoingLines}
                    t={t}
                    pageHost={displayUrl(outgoing.url).host}
                    pageScheme={parse(outgoing.url).scheme}
                    visited={visited}
                    media={NO_MEDIA}
                    onMedia={noop}
                    onView={noop}
                    onLink={noop}
                    onLinkMenu={noop}
                    onSaveFile={noop}
                    refreshing={false}
                    onRefresh={noop}
                    canRefresh={false}
                    restoreY={outgoing.restoreY}
                    contentStyle={contentStyle}
                  />
                </Animated.View>
              )}
            </View>
          </Animated.View>
          {live && leftPeek && !splitOn && (
            <Neighbour
              key={`${leftPeek.id}:${leftPeek.url}`} // a panel never turns into another tab while visible
              info={leftPeek}
              page={neighbourPage(leftPeek)}
              scrollY={neighbourScroll(leftPeek)}
              side={-1}
              x={pageX}
              width={screenW}
              transitionBg={t.bg}
              visited={visited}
              localPages={localPages}
              contentStyle={contentStyle}
            />
          )}
          {live && rightPeek && !splitOn && (
            <Neighbour
              key={`${rightPeek.id}:${rightPeek.url}`} // a panel never turns into another tab while visible
              info={rightPeek}
              page={neighbourPage(rightPeek)}
              scrollY={neighbourScroll(rightPeek)}
              side={1}
              x={pageX}
              width={screenW}
              transitionBg={t.bg}
              visited={visited}
              localPages={localPages}
              contentStyle={contentStyle}
            />
          )}
        </View>

        {live && selectAt !== null && page && (
          <Animated.View
            style={StyleSheet.absoluteFill}
            entering={reduced ? undefined : FadeIn.duration(180)}
            exiting={reduced ? undefined : FadeOut.duration(140)}
          >
            <SelectView
              lines={lines}
              source={pageSource}
              t={t}
              initialY={selectAt.y}
              initialLine={selectAt.line}
              initialText={selectAt.text}
              contentStyle={contentStyle}
              onPageMenu={pageMenu}
              onDone={exitSelect}
            />
          </Animated.View>
        )}
        {/* Split view: each pane paints the system bars above and below it in its own
            colours (the shared bars are transparent then), so focus changes nothing. */}
        {splitOn && (
          <>
            <View
              pointerEvents="none"
              style={[styles.paneBar, { top: 0, height: insets.top, backgroundColor: pt.bg }]}
            />
            <View
              pointerEvents="none"
              style={[styles.paneBar, { bottom: 0, height: insets.bottom, backgroundColor: pt.bg }]}
            />
          </>
        )}
      </Animated.View>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: t.bg }]}>
      <GestureDetector gesture={pan}>
        <View style={[styles.root, styles.row]}>
          {/* Keyed arrays in both cases (never a fragment vs. a single child), so the pane
            that stays when a split opens or closes is the same element: no remount. */}
          {splitOn
            ? [
                pane(leftId!, 'left'),
                <GestureDetector key="divider" gesture={divider}>
                  <Animated.View
                    style={[styles.divider, gutterStyle]} // just the pill: the pages' own colours meet behind it
                    accessibilityRole="adjustable"
                    accessibilityLabel="Split divider. Drag to resize; drag to an edge to close a side"
                  >
                    <View style={[styles.dividerHandle, { backgroundColor: t.outline }]} />
                  </Animated.View>
                </GestureDetector>,
                pane(rightId!, 'right'),
                <SplitBars key="bars" dark={t.dark} />,
              ]
            : [pane(activeTab, 'full')]}
        </View>
      </GestureDetector>

      <Navigator
        tabSwipeGesture={navigatorPan}
        t={t}
        open={open}
        section={section}
        url={section === 'input' && input ? input.url : section === 'titan' && titanTarget ? titanTarget.url : section === 'misfin' && misfinTarget ? `misfin://${misfinTarget.recipient}` : navUrl}
        loading={!!loadingUrl && !refreshing}
        bottom={insets.bottom + 12}
        navTop={navTopSV}
        hidden={hidden}
        atEnd={atEnd}
        siteHome={siteHome}
        onSiteHome={goSiteHome}
        onSiteHomeMenu={linkMenu}
        history={visits}
        input={input ?? undefined}
        inputDraft={input ? (draftsRef.current.get(input.url) ?? '') : ''}
        onInputDraftChange={onInputDraftChange}
        onAnswer={answer}
        pinnedInput={!!activeSite && !!input && siteRoot(input.url) === activeSite && !!pinnedInputs[activeSite]}
        onTogglePinInput={togglePinInput}
        isStream={activeIsStream}
        reloadInterval={reloadInterval}
        onCycleReload={cycleReload}
        onInputFocusChange={onInputFocusChange}
        inputSending={inputSending}
        titanTarget={titanTarget ?? undefined}
        titanDraft={titanDraft ?? undefined}
        titanIdentity={titanIdentityName}
        titanSavedToken={titanSavedToken}
        titanLoadingExisting={titanLoadingExisting}
        titanPrefetchError={titanPrefetchError}
        onTitanDraftChange={onTitanDraftChange}
        onTitanSaveSiteToken={saveTitanSiteToken}
        onTitanUpload={uploadTitan}
        titanSending={titanSending}
        misfinTarget={misfinTarget ?? undefined}
        misfinIdentities={identities.items}
        misfinSending={misfinSending}
        onMisfinSend={onMisfinSend}
        onMisfinIdentities={() => openSection('identities')}
        onOpen={openNav}
        onClose={close}
        onTouchClose={touchClose}
        onSection={toggleSection}
        onSubmit={submitAddress}
        onNavigate={openFromHistory}
        onClearHistory={clearVisits}
        identity={identityName}
        certRequest={certRequest ?? undefined}
        onIdentityChanged={onIdentityChanged}
        searchEngine={settings.searchEngine}
        canForward={forward.length > 0}
        onForward={goForward}
        canBack={back.length > 0}
        onBack={() => {
          if (Platform.OS === 'web' && window.location.hash.startsWith('#joon-page-'))
            collapseThen(() => window.history.back());
          else goBack();
        }}
        atHome={pageUrl === home}
        onHome={goHome}
        toast={toast ?? undefined}
        onToastRetry={retryToast}
        onToastDismiss={dismissToast}
        streamOffer={
          streamOffer && loadingUrl === streamOffer.url
            ? {
                label: canSplit ? 'Open live beside' : 'Open live in new tab',
                onPress: () => openLiveRef.current(streamOffer.url),
              }
            : undefined
        }
        onStop={stopLoading}
        selecting={selectAt !== null}
        onAddToFeed={() => handleAddToFeed(pageUrl)}
        onOpenFeed={openFeed}
        bookmarks={bookmarks.items}
        bookmarked={bookmarked}
        onToggleBookmark={toggleBookmark}
        onRemoveBookmark={bookmarks.remove}
        tabs={tabInfos}
        activeTab={activeTab}
        onSelectTab={selectTab}
        onCloseTab={closeTab}
        canSplit={canSplit}
        splitId={otherId}
        onSplitTab={toggleSplit}
        onNewTab={newTabHome}
        find={findState}
        onFindQuery={onFindQuery}
        onFindStep={onFindStep}
        certWarning={certWarning ?? undefined}
        onTrust={trust}
      />

      {menu && (
        <LinkMenu
          t={t}
          target={menu}
          bookmarked={bookmarks.urls.has(menu.href)}
          onNewTab={!menu.page && isBrowsable(menu.href) ? () => newTab(menu.href, activeTab) : undefined}
          onBookmark={
            menu.page || isBrowsable(menu.href) || isTitanUrl(menu.href) ? () => bookmarks.toggle(menu.href, menu.label) : undefined
          }
          onAddToFeed={
            isBrowsable(menu.href) || /^https?:/i.test(menu.href) ? () => handleAddToFeed(menu.href) : undefined
          }
          onDownload={isDownloadable(menu.href) ? () => download(menu.href) : undefined}
          onCopy={() => Clipboard.setStringAsync(menu.href)}
          onCopyEncoded={() => {
            void Clipboard.setStringAsync(webShareUrl(menu.href)).then(() => {
              setToast({ id: Date.now(), url: menu.href, kind: 'info', icon: 'link-outline', title: 'Joon link copied', retry: false });
            });
          }}
          onSourceCode={menu.page ? () => enterSelect() : undefined}
          onClose={() => setMenu(null)}
        />
      )}

      {viewer && <ImageViewer uri={viewer} onClose={() => setViewer(null)} onSave={saveViewed} />}
    </View>
  );
}

const noop = () => {};
const NO_MEDIA = {};

/** Split view: the shared system bars go transparent; each pane paints its own. */
function SplitBars({ dark }: { dark: boolean }) {
  useBarOverride('transparent', dark);
  return null;
}

/**
 * The real neighbouring tab, rendered just off-screen beside the page at its own
 * scroll position. Its text uses the destination palette while the outer background
 * stays with the current tab until the slide lands.
 * Falls back to a placeholder only for tabs with nothing in memory or the cache.
 */
const Neighbour = memo(function Neighbour({
  info,
  page,
  scrollY,
  side,
  x,
  width,
  transitionBg,
  visited,
  localPages,
  contentStyle,
}: {
  info: TabInfo;
  page?: Page;
  scrollY: number;
  side: 1 | -1;
  x: SharedValue<number>;
  width: number;
  transitionBg: Color;
  visited: Set<string>;
  localPages: LocalPageData;
  contentStyle: object;
}) {
  const themeFor = useThemeFor();
  const nt = useMemo(() => themeFor(info.url), [themeFor, info.url]); // stable: no needless re-renders
  const streamVersion = useStreamVersion();
  const isLocal = !!page && (isHistoryUrl(page.url) || isBookmarksUrl(page.url));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lines = useMemo(
    () => linesFor(page ?? null, localPages),
    [page, page?.stream && streamVersion, isLocal && localPages],
  );
  // Shown only while the strip moves. At rest it waits off-screen anyway, but on rotation
  // the screen widens before `width` updates, and for a moment it sat in view: a flash.
  const style = useAnimatedStyle(() => ({
    opacity: x.get() === 0 ? 0 : 1,
    transform: [{ translateX: x.get() + side * width }],
  }));
  if (!page) return <TabPeek info={info} side={side} x={x} width={width} transitionBg={transitionBg} />;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: transitionBg }, style]}>
      <GemView
        key={page.id}
        lines={lines}
        t={nt}
        pageHost={displayUrl(info.url).host}
        pageScheme={parse(info.url).scheme}
        visited={visited}
        media={NO_MEDIA}
        onMedia={noop}
        onView={noop}
        onLink={noop}
        onLinkMenu={noop}
        onSaveFile={noop}
        refreshing={false}
        onRefresh={noop}
        canRefresh={false}
        restoreY={scrollY || undefined}
        showWhileRestoring
        contentStyle={contentStyle}
      />
    </Animated.View>
  );
});

/**
 * The neighbouring tab, waiting just off-screen beside the page. Its preview text uses
 * the destination palette; the app background and system bars change when it lands.
 */
function TabPeek({ info, side, x, width, transitionBg }: { info: TabInfo; side: 1 | -1; x: SharedValue<number>; width: number; transitionBg: Color }) {
  const preview = usePreviewColors();
  const c = preview(info.url);
  const empty = info.url.startsWith('about:');
  const { host, path } = empty ? { host: 'Empty page', path: '' } : displayUrl(info.url);
  // Shown only while the strip moves. At rest it waits off-screen anyway, but on rotation
  // the screen widens before `width` updates, and for a moment it sat in view: a flash.
  const style = useAnimatedStyle(() => ({
    opacity: x.get() === 0 ? 0 : 1,
    transform: [{ translateX: x.get() + side * width }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.peek, { backgroundColor: transitionBg }, style]}
    >
      {/* Just the name and the address while the page itself is on its way. */}
      <Text numberOfLines={2} style={[styles.peekTitle, { color: c.fg }]}>
        {info.title || host}
      </Text>
      <Text numberOfLines={1} style={[styles.peekHost, { color: c.muted }]}>
        {host}
        {path}
      </Text>
    </Animated.View>
  );
}

/** …then the new page fades in, rising very slightly. Applied only to pages that replace one. */
function fadeThrough(revealed: boolean, reduced: boolean) {
  return {
    opacity: revealed ? 1 : 0,
    transform: [{ scale: revealed ? 1 : 0.98 }],
    transitionProperty: ['opacity', 'transform'],
    transitionDuration: reduced ? 0 : 220,
    transitionDelay: reduced ? 0 : 70, // lets the old page mostly fade before this one shows
    transitionTimingFunction: cubicBezier(0.23, 1, 0.32, 1),
  } as const;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  clip: { overflow: 'hidden' },
  row: { flexDirection: 'row' },
  paneBar: { position: 'absolute', left: 0, right: 0 },
  // Split view
  divider: { width: GUTTER, alignItems: 'center', justifyContent: 'center' },
  dividerHandle: { width: 4, height: 48, borderRadius: 2 },
  sideEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  peek: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 10 },
  peekTitle: { fontSize: 20, fontWeight: '500', textAlign: 'center' },
  peekHost: { fontSize: 14 },
});
