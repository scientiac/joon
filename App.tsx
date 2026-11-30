import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { Directory } from 'expo-file-system';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  BackHandler,
  Keyboard,
  Linking,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type FlatList,
} from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import Animated, {
  cubicBezier,
  Easing,
  FadeIn,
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
import { GemView, type FileLine, type Find } from './src/components/GemView';
import { LinkMenu, type LinkTarget } from './src/components/LinkMenu';
import { ImageViewer, type MediaState } from './src/components/media';
import { COLLAPSED, Navigator, type Section, type Toast } from './src/components/Navigator';
import { describeError, describeStatus } from './src/errors';
import type { InputRequest } from './src/components/sections/InputSection';
import type { TabInfo } from './src/components/sections/TabsSection';
import type { CertWarning } from './src/components/sections/TrustSection';
import { hasAnsi } from './src/ansi';
import { useBookmarks } from './src/bookmarks';
import { CertChanged, trustCert } from './src/tofu';
import { fontAssets } from './src/fonts';
import { addressTarget, fetchGemini, resolveUrl, type GeminiResponse } from './src/gemini';
import { parseGemtext, type Line } from './src/gemtext';
import { useHistory } from './src/history';
import { IdentitiesProvider, useIdentities } from './src/identities';
import { log } from './src/log';
import { SettingsProvider, useSettings } from './src/settings';
import { ThemeProvider, useEnterSite, usePreviewColors, useTheme } from './src/theme';
import { dataUri, mediaKindOf } from './src/media';
import { ago, getCached, putCached } from './src/pageCache';
import { displayUrl, fileName, isInternal, WELCOME_URL, withoutQuery } from './src/url';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_PAGE = Easing.bezier(0.32, 0.72, 0, 1); // page-turn: quick start, long gentle settle
const COLLAPSE_MS = 260; // let the navigator fold into the circle before the page moves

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
type Page = { id: number; url: string; restoreY?: number; cached?: { at: number; offline: boolean } } & (
  { state: 'error'; message: string } | { state: 'done'; res: GeminiResponse }
);
/**
 * Back/forward entries. In memory they keep the whole page (instant, no refetch);
 * restored from a saved session they're just URL + scroll, and their page comes
 * back from the page cache.
 */
type Entry = { url: string; scrollY: number; page?: Page };
type CertRequest = { url: string; status: number; meta: string };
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
};
const SESSION_KEY = 'joon.session.v2';
type SavedEntry = { url: string; scrollY: number };
type SavedTab = { id: number; url: string; title: string; scrollY: number; back: SavedEntry[]; forward: SavedEntry[] };
const saveEntries = (entries: Entry[]): SavedEntry[] =>
  entries.slice(-30).map(({ url, scrollY }) => ({ url, scrollY }));

/** Text a line contributes to find-in-page (coloured ANSI art is skipped). */
function findText(line: Line): string {
  switch (line.kind) {
    case 'text':
    case 'heading':
    case 'list':
    case 'quote':
      return line.text;
    case 'pre':
      return hasAnsi(line.text) ? '' : line.text;
    case 'link':
      return line.label;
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
              <Gate />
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

function linesFor(page: Page | null): Line[] {
  if (!page) return [];
  if (isInternal(page.url)) return [{ kind: 'welcome' }];
  if (page.cached) {
    const { cached, ...rest } = page;
    const note = `${cached.offline ? 'Offline copy' : 'Saved copy'} · ${ago(cached.at)} · pull to refresh`;
    return [{ kind: 'notice', text: note }, ...linesFor(rest)];
  }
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
  const mime = meta.toLowerCase();
  if (mime === '' || mime.startsWith('text/gemini')) {
    return parseGemtext(body).map((l) => (l.kind === 'link' ? { ...l, href: resolveUrl(l.url, page.url) } : l));
  }
  if (mime.startsWith('text/')) return [{ kind: 'pre', text: body, alt: '' }];
  if (bodyBase64 && mime.startsWith('image/')) return [{ kind: 'image', uri: dataUri(bodyBase64, meta) }];
  if (bodyBase64 && mime.startsWith('audio/'))
    return [{ kind: 'audio', url: page.url, mime: meta, base64: bodyBase64 }];
  if (bodyBase64) return [{ kind: 'file', url: page.url, mime: meta, base64: bodyBase64 }];
  return [{ kind: 'text', text: `Can't display ${meta}.` }];
}

function Browser({ home }: { home: string }) {
  const t = useTheme();
  const { settings } = useSettings();
  // New tabs open the empty page (address field ready to type in), or the home
  // capsule with the navigator left closed when "Open home in new tabs" is on.
  const newTabUrl = settings.newTabHome && settings.home ? settings.home : WELCOME_URL;
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { items: visits, add: addVisit, clear: clearVisits } = useHistory();
  const identities = useIdentities();
  const { clientCertFor } = identities;
  const [back, setBack] = useState<Entry[]>([]);
  const [forward, setForward] = useState<Entry[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  const [loadingUrl, setLoadingUrl] = useState<string | null>(home);
  const [refreshing, setRefreshing] = useState(false);
  const [input, setInput] = useState<InputRequest | null>(null);
  const [certRequest, setCertRequest] = useState<CertRequest | null>(null);
  const [media, setMedia] = useState<Record<string, MediaState>>({});
  const [viewer, setViewer] = useState<string | null>(null); // full-screen image
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<Section>('none');
  const [toast, setToast] = useState<(Toast & { url: string }) | null>(null);
  const [certWarning, setCertWarning] = useState<CertWarning | null>(null);
  const [menu, setMenu] = useState<LinkTarget | null>(null);
  const [findQuery, setFindQuery] = useState('');
  const [findIndex, setFindIndex] = useState(0);
  const [tabs, setTabs] = useState<TabState[]>([
    { id: 1, url: home, title: '', page: null, back: [], forward: [], scrollY: 0 },
  ]);
  const [activeTab, setActiveTab] = useState(1);
  const nextTabId = useRef(2);
  const bookmarks = useBookmarks();
  // A toast also brings the navigator back if it was tucked away while reading.
  useEffect(() => {
    if (toast) showNavRef.current();
  }, [toast]);
  const reqId = useRef(0);
  const openRef = useRef(false);
  openRef.current = open;
  const pageRef = useRef<Page | null>(null);
  pageRef.current = page;
  const closeOnSuccess = useRef(false);
  const reloadPending = useRef(false);
  const list = useRef<FlatList<Line>>(null);

  // Navigator visibility while reading, driven by scroll on the UI thread.
  const hidden = useSharedValue(0);
  const hiddenTarget = useSharedValue(0);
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
          if (mode === 'reload' && next.restoreY === undefined) next = { ...next, restoreY: scrollY }; // stay put
          setPage(next);
          setMedia({});
          lastY.set(next.restoreY ?? 0);
          showNav();
        },
        instant,
      );
    },
    [lastY, showNav, enterSite],
  );

  const load = useCallback(
    async (url: string, mode: LoadMode = 'push', instant?: boolean) => {
      const id = ++reqId.current;
      if (isInternal(url)) {
        // Built-in pages (the welcome page) render locally: no request.
        setLoadingUrl(null);
        setInput(null);
        setCertRequest(null);
        const res: GeminiResponse = { url, status: 20, meta: 'text/x-joon', body: '' };
        show({ id, url, state: 'done', res }, mode, instant);
        return;
      }
      setLoadingUrl(url);
      setInput(null);
      setCertRequest(null);
      try {
        const res = await fetchGemini(url, clientCertFor);
        if (id !== reqId.current) return;
        // Requests keep the current page on screen and ask inside the navigator.
        if (res.status >= 10 && res.status < 20) {
          setInput({ url: res.url, status: res.status, meta: res.meta });
          openSection('input');
        } else if (res.status >= 60 && res.status < 70) {
          setCertRequest({ url: res.url, status: res.status, meta: res.meta });
          openSection('identities');
        } else if (res.status >= 40 && pageRef.current) {
          // A failure on top of a page: say so in a toast and keep the page.
          setToast({ id, url, ...describeStatus(res.status, res.meta) });
        } else {
          show({ id, url: res.url, state: 'done', res }, mode, instant);
          putCached(res);
          if (res.status >= 20 && res.status < 30) {
            if (closeOnSuccess.current) {
              closeOnSuccess.current = false;
              Keyboard.dismiss();
              setOpen(false);
              setSection('none');
            }
            if (res.meta === '' || res.meta.startsWith('text/gemini')) {
              const heading = parseGemtext(res.body).find((l) => l.kind === 'heading');
              addVisit(res.url, heading?.kind === 'heading' ? heading.text : displayUrl(res.url).host);
            }
          }
        }
      } catch (e: any) {
        if (id !== reqId.current) return;
        if (e instanceof CertChanged) {
          // TOFU: the capsule's certificate changed unexpectedly. Ask before loading anything.
          const { host, known, fingerprint, expires } = e;
          setCertWarning({ host, known, fingerprint, expires, url });
          openSection('trust');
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
          const res: GeminiResponse = { url: saved.url, status: saved.status, meta: saved.meta, body: saved.body };
          show({ id, url, state: 'done', res, cached: { at: saved.at, offline: true } }, mode, instant);
        } else if (pageRef.current) {
          setToast({ id, url, ...describeError(e, url) }); // keep the page, explain in a toast
        } else {
          show({ id, url, state: 'error', message: String(e?.message ?? e) }, mode, instant); // nothing to keep yet
        }
      }
      if (id === reqId.current) {
        setLoadingUrl(null);
        setRefreshing(false);
      }
    },
    [clientCertFor, show, openSection, addVisit],
  );

  const pageUrl = page?.url ?? home;
  const navUrl = loadingUrl ?? pageUrl;

  const close = useCallback(() => {
    Keyboard.dismiss();
    setOpen(false);
    setSection('none');
    setInput(null); // dismissing a request means "never mind"
    setCertRequest(null);
    setCertWarning(null);
  }, []);

  /** Image and audio links: tap to preview / play in place, tap again to put away (as Lagrange does). */
  const toggleMedia = useCallback(
    async (url: string) => {
      const current = media[url];
      if (current?.state === 'loading') return;
      if (current) {
        setMedia(({ [url]: _, ...rest }) => rest);
        return;
      }
      setMedia((m) => ({ ...m, [url]: { state: 'loading' } }));
      try {
        const res = await fetchGemini(url, clientCertFor);
        const mime = res.meta.toLowerCase();
        if (res.status >= 20 && res.status < 30 && res.bodyBase64 && mime.startsWith('image/')) {
          setMedia((m) => ({ ...m, [url]: { state: 'image', uri: dataUri(res.bodyBase64!, res.meta) } }));
        } else if (res.status >= 20 && res.status < 30 && res.bodyBase64 && mime.startsWith('audio/')) {
          setMedia((m) => ({ ...m, [url]: { state: 'audio', base64: res.bodyBase64!, mime: res.meta } }));
        } else {
          setMedia(({ [url]: _, ...rest }) => rest);
          load(url); // not media after all (or a request): handle it like any link
        }
      } catch (e: any) {
        if (e instanceof CertChanged) {
          setMedia(({ [url]: _, ...rest }) => rest);
          const { host, known, fingerprint, expires } = e;
          setCertWarning({ host, known, fingerprint, expires, url });
          openSection('trust');
          return;
        }
        setMedia((m) => ({ ...m, [url]: { state: 'error', message: String(e?.message ?? e) } }));
      }
    },
    [media, clientCertFor, load, openSection],
  );

  const navigate = useCallback(
    (href: string) => {
      const target = resolveUrl(href, pageUrl);
      if (!target.startsWith('gemini://')) {
        Linking.openURL(target).catch(() => {});
        return;
      }
      // Read `open` from a ref: depending on it would re-render the whole page
      // every time the navigator opens, delaying the animation.
      if (mediaKindOf(target) && !openRef.current) return void toggleMedia(target);
      close();
      load(target);
    },
    [pageUrl, load, close, toggleMedia],
  );

  const linkMenu = useCallback((href: string, label: string) => setMenu({ href, label }), []);

  const saveBytes = useCallback(async (name: string, base64: string, mime: string) => {
    try {
      const dir = await Directory.pickDirectoryAsync();
      const file = dir.createFile(name, mime.split(';')[0] || 'application/octet-stream');
      await file.write(base64, { encoding: 'base64' });
      Alert.alert('Saved', file.name);
    } catch (e: any) {
      if (!/cancel/i.test(String(e?.message))) Alert.alert("Couldn't save", String(e?.message ?? e));
    }
  }, []);
  const saveFile = useCallback((line: FileLine) => saveBytes(fileName(line.url), line.base64, line.mime), [saveBytes]);
  const saveViewed = useCallback(() => {
    if (!viewer) return;
    const [, mime, base64] = /^data:([^;]+);base64,(.*)$/.exec(viewer) ?? [];
    if (!base64) return;
    const url = Object.keys(media).find((k) => {
      const m = media[k];
      return m.state === 'image' && m.uri === viewer;
    });
    saveBytes(url ? fileName(url) : `image.${mime.split('/')[1] ?? 'png'}`, base64, mime);
  }, [viewer, media, saveBytes]);

  /** Show an entry without touching the stacks: from memory, else the page cache, else the network. */
  const openEntry = useCallback(
    async (entry: Entry, instant?: boolean) => {
      const id = ++reqId.current;
      setLoadingUrl(null);
      if (entry.page) return show({ ...entry.page, id, restoreY: entry.scrollY }, 'back', instant);
      const saved = await getCached(entry.url);
      if (id !== reqId.current) return;
      if (saved) {
        const res: GeminiResponse = { url: saved.url, status: saved.status, meta: saved.meta, body: saved.body };
        return show({ id, url: saved.url, state: 'done', res, restoreY: entry.scrollY }, 'back', instant);
      }
      load(entry.url, 'back', instant);
    },
    [show, load],
  );

  const goBack = useCallback(() => {
    const entry = back[back.length - 1];
    const current = pageRef.current;
    if (!entry) return false;
    reqId.current++; // abandon anything in flight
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
    close();
    reqId.current++;
    setLoadingUrl(null);
    setForward((f) => f.slice(0, -1));
    const scrollY = lastY.get();
    if (current) setBack((b) => [...b, { url: current.url, page: current, scrollY }]);
    openEntry(entry);
  }, [forward, lastY, close]); // eslint-disable-line react-hooks/exhaustive-deps

  const goHome = useCallback(() => {
    close();
    load(home);
  }, [close, load, home]);

  /** History opens the saved copy instantly when there is one (pull to refresh for a fresh one). */
  const openFromHistory = useCallback(
    async (url: string) => {
      const saved = await getCached(url);
      if (!saved) return navigate(url);
      close();
      const res: GeminiResponse = { url: saved.url, status: saved.status, meta: saved.meta, body: saved.body };
      show(
        { id: ++reqId.current, url: saved.url, state: 'done', res, cached: { at: saved.at, offline: false } },
        'push',
      );
    },
    [navigate, close, show],
  );

  const reload = useCallback(() => {
    setRefreshing(true);
    load(pageUrl, 'reload');
  }, [load, pageUrl]);

  // Reopening the app picks up exactly where you left off: every tab with its
  // back/forward history and scroll position, the visible page straight from the
  // page cache (no network wait). First launch loads home.
  useEffect(() => {
    AsyncStorage.getItem(SESSION_KEY)
      .then((raw) => {
        const saved = raw ? (JSON.parse(raw) as { tabs: SavedTab[]; active: number }) : null;
        if (!saved?.tabs?.length) return load(home);
        const restored: TabState[] = saved.tabs.map((tab) => ({ ...tab, page: null }));
        const active = restored.find((tab) => tab.id === saved.active) ?? restored[0];
        nextTabId.current = Math.max(...restored.map((tab) => tab.id)) + 1;
        setTabs(restored);
        setActiveTab(active.id);
        setBack(active.back);
        setForward(active.forward);
        openEntry({ url: active.url, scrollY: active.scrollY });
      })
      .catch(() => load(home));
    // Only on first mount; changing the home setting shouldn't navigate away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android back: close the open section, then the navigator, then go back a page.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (menu) {
        setMenu(null);
        return true;
      }
      if (viewer) {
        setViewer(null);
        return true;
      }
      if (section !== 'none' || open) {
        close();
        return true;
      }
      return goBack();
    });
    return () => sub.remove();
  }, [menu, viewer, section, open, close, goBack]);

  const lines = useMemo(() => linesFor(page), [page]);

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
  const visited = useMemo(() => new Set(visits.map((v) => v.url)), [visits]);
  const pageTitle = useMemo(() => {
    if (isInternal(pageUrl)) return 'New tab';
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
      const text = findText(line).toLowerCase();
      for (let at = text.indexOf(q), occ = 0; at !== -1; at = text.indexOf(q, at + q.length), occ++)
        out.push({ line: i, occ });
    });
    return out;
  }, [lines, findQuery]);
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
          }
        : {
            id: tab.id,
            url: tab.url,
            title: tab.title,
            scrollY: tab.scrollY,
            back: saveEntries(tab.back),
            forward: saveEntries(tab.forward),
          },
    );
    AsyncStorage.setItem(SESSION_KEY, JSON.stringify({ tabs: saved, active: activeTab })).catch(() => {});
  };
  useEffect(() => {
    sessionRef.current();
  }, [tabs, activeTab, page, back, forward]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => state !== 'active' && sessionRef.current());
    return () => sub.remove();
  }, []);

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
    (target: TabState, list_: TabState[]) => {
      close();
      reqId.current++; // abandon anything in flight
      setLoadingUrl(null);
      setTabs(list_);
      setActiveTab(target.id);
      setBack(target.back);
      setForward(target.forward);
      if (!target.page) setPage(null); // never show the old tab's page while the new one loads
      openEntry({ url: target.url, scrollY: target.scrollY, page: target.page ?? undefined }, true);
    },
    [close, openEntry],
  );

  const commitSelect = useCallback(
    (id: number) => {
      if (id === activeTab) return close();
      const list_ = snapshotTabs();
      const target = list_.find((tab) => tab.id === id);
      if (target) activate(target, list_);
    },
    [activeTab, snapshotTabs, activate, close],
  );

  const commitNew = useCallback(
    (url?: string) => {
      const fresh: TabState = {
        id: nextTabId.current++,
        url: url ?? home,
        title: '',
        page: null,
        back: [],
        forward: [],
        scrollY: 0,
      };
      activate(fresh, [...snapshotTabs(), fresh]);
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
  const pageX = useSharedValue(0);
  const hasPrev = useSharedValue(0);
  const hasNext = useSharedValue(0);
  const [jump, setJump] = useState<{ info: TabInfo; side: 1 | -1 } | null>(null);
  const sliding = useRef(false);
  const tabIndex = tabs.findIndex((tab) => tab.id === activeTab);
  const leftPeek = jump?.side === -1 ? jump.info : tabInfos[tabIndex - 1];
  const rightPeek = jump?.side === 1 ? jump.info : tabInfos[tabIndex + 1];
  useEffect(() => {
    hasPrev.set(tabIndex > 0 ? 1 : 0);
    hasNext.set(tabIndex < tabs.length - 1 ? 1 : 0);
  }, [tabIndex, tabs.length, hasPrev, hasNext]);

  // Once the new tab's page (or its blank loading state) is in, put the strip back at rest.
  useEffect(() => {
    if (!sliding.current) return;
    sliding.current = false;
    pageX.set(0);
    setJump(null);
  }, [activeTab, page?.id, pageX]);

  /** Fold the navigator, slide the strip toward `side`, then run `commit` (the actual switch). */
  const slide = useCallback(
    (side: 1 | -1, info: TabInfo | null, commit: () => void) => {
      const wasOpen = openRef.current;
      close();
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
      if (wasOpen) setTimeout(go, COLLAPSE_MS);
      else go();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [close, pageX, screenW],
  );
  const finishSlide = (commit: () => void) => {
    sliding.current = true;
    commit();
  };

  const selectTab = useCallback(
    (id: number) => {
      const target = tabs.findIndex((tab) => tab.id === id);
      if (id === activeTab || target < 0) return close();
      slide(target > tabIndex ? 1 : -1, tabInfos[target], () => commitSelect(id));
    },
    [tabs, activeTab, tabIndex, tabInfos, slide, commitSelect, close],
  );
  const newTab = useCallback(
    (url?: string) => {
      const target = url ?? newTabUrl;
      slide(1, { id: -1, url: target, title: isInternal(target) ? 'New tab' : '' }, () => {
        commitNew(target);
        if (isInternal(target)) setTimeout(() => openSection('history'), 120); // after the page settles
      });
    },
    [slide, commitNew, newTabUrl, openSection],
  );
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
  const switchByRef = useRef<(dir: 1 | -1) => void>(() => {});
  switchByRef.current = (dir) => {
    const target = tabs[tabIndex + dir];
    sliding.current = true;
    if (target) commitSelect(target.id);
    else pageX.set(0);
  };
  const switchBy = useCallback((dir: 1 | -1) => switchByRef.current(dir), []);
  const pan = usePanGesture({
    enabled: !open && !viewer && !menu,
    activeOffsetX: [-24, 24], // horizontal intent…
    failOffsetY: [-14, 14], // …while vertical movement stays page scrolling
    onUpdate: (e) => {
      'worklet';
      let x = e.translationX;
      if ((x > 0 && !hasPrev.get()) || (x < 0 && !hasNext.get())) x = rubberband(x, screenW) * 0.5; // nothing there
      pageX.set(x);
    },
    onDeactivate: (e) => {
      'worklet';
      const landing = pageX.get() + project(e.velocityX);
      const spring = { duration: 320, dampingRatio: 1, velocity: e.velocityX, overshootClamping: true };
      if (landing < -screenW * 0.35 && hasNext.get()) {
        pageX.set(withSpring(-screenW, spring, (done) => done && scheduleOnRN(switchBy, 1)));
      } else if (landing > screenW * 0.35 && hasPrev.get()) {
        pageX.set(withSpring(screenW, spring, (done) => done && scheduleOnRN(switchBy, -1)));
      } else {
        pageX.set(withSpring(0, { duration: 320, dampingRatio: 0.8, velocity: e.velocityX }));
      }
    },
  });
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
    close();
    load(url);
  }, [certWarning, close, load]);
  const pageHost = useMemo(() => displayUrl(pageUrl).host, [pageUrl]);

  // Which identity this page is shown to (recomputed when identities change).
  const identityName = useMemo(
    () => identities.forUrl(pageUrl)?.identity.name,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [identities.items, pageUrl],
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
      closeOnSuccess.current = true;
      load(certRequest.url, 'push');
    } else {
      load(pageUrl, 'reload');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identities.items]);

  const answer = useCallback(
    (text: string) => {
      if (!input) return;
      const url = `${withoutQuery(input.url)}?${encodeURIComponent(text)}`;
      close();
      load(url);
    },
    [input, close, load],
  );
  const submitAddress = useCallback(
    (text: string) => {
      if (!text.trim()) return;
      close();
      load(addressTarget(text, settings.searchEngine).url);
    },
    [close, load, settings.searchEngine],
  );
  const openNav = useCallback(() => {
    showNav();
    setToast(null);
    setOpen(true);
  }, [showNav]);
  const retryToast = useCallback(() => {
    if (!toast) return;
    setToast(null);
    load(toast.url);
  }, [toast, load]);
  const dismissToast = useCallback(() => setToast(null), []);
  const toggleSection = useCallback((s: Section) => {
    if (s !== 'history') Keyboard.dismiss();
    setSection((cur) => (cur === s ? 'none' : s));
  }, []);

  const contentStyle = useMemo(
    () => ({ paddingTop: insets.top + 12, paddingBottom: insets.bottom + COLLAPSED + 40 }),
    [insets.top, insets.bottom],
  );

  // Only a real page change dims the page; reloads use the pull-to-refresh spinner.
  const dimmed = !!loadingUrl && !!page && !refreshing;

  return (
    <View style={[styles.root, { backgroundColor: t.bg }]}>
      <GestureDetector gesture={pan}>
        <View style={styles.root}>
          <Animated.View style={[styles.root, stripStyle]}>
            {/* Old page dims while the next loads; the new one fades in. */}
            <Animated.View style={[styles.root, { opacity: dimmed ? 0.45 : 1, ...dimTransition(reduced) }]}>
              <Animated.View
                key={page?.id ?? 0}
                entering={reduced ? undefined : FadeIn.duration(220)}
                style={styles.root}
              >
                <GemView
                  ref={list}
                  lines={lines}
                  t={t}
                  pageHost={pageHost}
                  visited={visited}
                  media={media}
                  onMedia={toggleMedia}
                  onView={setViewer}
                  onLink={navigate}
                  onLinkMenu={linkMenu}
                  onSaveFile={saveFile}
                  onScroll={onScroll}
                  contentStyle={contentStyle}
                  refreshing={refreshing}
                  onRefresh={reload}
                  restoreY={page?.restoreY}
                  find={find}
                />
              </Animated.View>
            </Animated.View>
          </Animated.View>
          {leftPeek && <TabPeek info={leftPeek} side={-1} x={pageX} width={screenW} />}
          {rightPeek && <TabPeek info={rightPeek} side={1} x={pageX} width={screenW} />}
        </View>
      </GestureDetector>

      <Navigator
        t={t}
        open={open}
        section={section}
        url={navUrl}
        loading={!!loadingUrl && !refreshing}
        bottom={insets.bottom + 12}
        hidden={hidden}
        history={visits}
        input={input ?? undefined}
        onAnswer={answer}
        onOpen={openNav}
        onClose={close}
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
        atHome={pageUrl === home}
        onHome={goHome}
        toast={toast ?? undefined}
        onToastRetry={retryToast}
        onToastDismiss={dismissToast}
        bookmarks={bookmarks.items}
        bookmarked={bookmarked}
        onToggleBookmark={toggleBookmark}
        onRemoveBookmark={bookmarks.remove}
        tabs={tabInfos}
        activeTab={activeTab}
        onSelectTab={selectTab}
        onCloseTab={closeTab}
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
          bottom={insets.bottom + COLLAPSED + 24}
          bookmarked={bookmarks.urls.has(menu.href)}
          onNewTab={menu.href.startsWith('gemini://') ? () => newTab(menu.href) : undefined}
          onBookmark={menu.href.startsWith('gemini://') ? () => bookmarks.toggle(menu.href, menu.label) : undefined}
          onCopy={() => Clipboard.setStringAsync(menu.href)}
          onShare={() => Share.share({ message: menu.href })}
          onClose={() => setMenu(null)}
        />
      )}

      {viewer && <ImageViewer uri={viewer} onClose={() => setViewer(null)} onSave={saveViewed} />}
    </View>
  );
}

/**
 * The neighbouring tab, waiting just off-screen beside the page. It moves with the
 * page strip and is painted in the colours that tab will have, so the hand-off is seamless.
 */
function TabPeek({ info, side, x, width }: { info: TabInfo; side: 1 | -1; x: SharedValue<number>; width: number }) {
  const preview = usePreviewColors();
  const c = preview(info.url);
  const { host } = displayUrl(info.url);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() + side * width }] }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.peek, { backgroundColor: c.bg }, style]}
    >
      <View style={[styles.peekTile, { backgroundColor: c.primaryContainer }]}>
        <Text style={[styles.peekInitial, { color: c.onPrimaryContainer }]}>{host.charAt(0).toUpperCase() || '+'}</Text>
      </View>
      <Text numberOfLines={2} style={[styles.peekTitle, { color: c.fg }]}>
        {info.title || host}
      </Text>
      <Text numberOfLines={1} style={[styles.peekHost, { color: c.muted }]}>
        {host}
      </Text>
    </Animated.View>
  );
}

function dimTransition(reduced: boolean) {
  return {
    transitionProperty: 'opacity',
    transitionDuration: reduced ? 0 : 200,
    transitionTimingFunction: cubicBezier(0.23, 1, 0.32, 1),
  } as const;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  peek: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40, gap: 10 },
  peekTile: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  peekInitial: { fontSize: 26, fontWeight: '600' },
  peekTitle: { fontSize: 20, fontWeight: '500', textAlign: 'center' },
  peekHost: { fontSize: 14 },
});
