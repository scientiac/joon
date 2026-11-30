import * as Clipboard from 'expo-clipboard';
import { Directory } from 'expo-file-system';
import { useFonts } from 'expo-font';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, Keyboard, Linking, Share, StyleSheet, View, type FlatList } from 'react-native';
import Animated, {
  cubicBezier,
  Easing,
  FadeIn,
  ReduceMotion,
  useAnimatedScrollHandler,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { GemView, type FileLine } from './src/components/GemView';
import { ImageViewer, type MediaState } from './src/components/media';
import { COLLAPSED, Navigator, type Section, type Toast } from './src/components/Navigator';
import { describeError, describeStatus } from './src/errors';
import type { InputRequest } from './src/components/sections/InputSection';
import { fontAssets } from './src/fonts';
import { addressTarget, fetchGemini, resolveUrl, type GeminiResponse } from './src/gemini';
import { parseGemtext, type Line } from './src/gemtext';
import { useHistory } from './src/history';
import { IdentitiesProvider, useIdentities } from './src/identities';
import { log } from './src/log';
import { SettingsProvider, useSettings } from './src/settings';
import { ThemeProvider, useEnterSite, useTheme } from './src/theme';
import { dataUri, mediaKindOf } from './src/media';
import { ago, getCached, putCached } from './src/pageCache';
import { displayUrl, fileName, withoutQuery } from './src/url';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

/** The page on screen. Requests (1x input, 6x identity) never replace it. */
type Page = { id: number; url: string; restoreY?: number; cached?: { at: number; offline: boolean } } & (
  { state: 'error'; message: string } | { state: 'done'; res: GeminiResponse }
);
/** Back stack entries keep the whole page, so going back is instant and lands where you were. */
type Entry = { page: Page; scrollY: number };
type CertRequest = { url: string; status: number; meta: string };
type LoadMode = 'push' | 'reload' | 'back';

export default function App() {
  return (
    <SafeAreaProvider>
      <SettingsProvider>
        <ThemeProvider>
          <IdentitiesProvider>
            <Gate />
          </IdentitiesProvider>
        </ThemeProvider>
      </SettingsProvider>
    </SafeAreaProvider>
  );
}

// Wait for saved settings and the mono font so the first paint is the real one.
function Gate() {
  const { loaded, settings } = useSettings();
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  const t = useTheme();
  if (!loaded || (!fontsLoaded && !fontError)) return <View style={{ flex: 1, backgroundColor: t.bg }} />;
  return <Browser home={settings.home} />;
}

function linesFor(page: Page | null): Line[] {
  if (!page) return [];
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

  const showNav = useCallback(() => {
    hiddenTarget.set(0);
    hidden.set(withTiming(0, { duration: 220, easing: EASE_OUT, reduceMotion: ReduceMotion.System }));
  }, [hidden, hiddenTarget]);
  const showNavRef = useRef(showNav);
  showNavRef.current = showNav;

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      const y = e.contentOffset.y;
      const dy = y - lastY.get();
      lastY.set(y);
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
    (next: Page, mode: LoadMode) => {
      // With site colours on, a different capsule cross-fades into its own palette.
      enterSite(next.url, () => {
        const current = pageRef.current;
        // Read shared values here, never inside a state updater (those run during render).
        const scrollY = lastY.get();
        if (mode === 'push' && current) {
          setBack((b) => [...b, { page: current, scrollY }]);
          setForward([]); // a new page ends the forward trail, like any browser
        }
        if (mode === 'reload' && next.restoreY === undefined) next = { ...next, restoreY: scrollY }; // stay put
        setPage(next);
        setMedia({});
        lastY.set(next.restoreY ?? 0);
        showNav();
      });
    },
    [lastY, showNav, enterSite],
  );

  const load = useCallback(
    async (url: string, mode: LoadMode = 'push') => {
      const id = ++reqId.current;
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
          show({ id, url: res.url, state: 'done', res }, mode);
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
        // Expected and handled (toast / offline copy / error page): log quietly. console.error
        // would raise React Native's red error overlay in development.
        log.info(`load failed (handled): ${url}: ${e?.message ?? e}`);
        // Unreachable: fall back to the last saved copy if there is one.
        const saved = await getCached(url);
        if (id !== reqId.current) return;
        if (saved) {
          const res: GeminiResponse = { url: saved.url, status: saved.status, meta: saved.meta, body: saved.body };
          show({ id, url, state: 'done', res, cached: { at: saved.at, offline: true } }, mode);
        } else if (pageRef.current) {
          setToast({ id, url, ...describeError(e, url) }); // keep the page, explain in a toast
        } else {
          show({ id, url, state: 'error', message: String(e?.message ?? e) }, mode); // nothing to keep yet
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
        setMedia((m) => ({ ...m, [url]: { state: 'error', message: String(e?.message ?? e) } }));
      }
    },
    [media, clientCertFor, load],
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

  const linkMenu = useCallback((href: string, label: string) => {
    Alert.alert(label, href, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Share', onPress: () => Share.share({ message: href }) },
      { text: 'Copy link', onPress: () => Clipboard.setStringAsync(href) },
    ]);
  }, []);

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

  const goBack = useCallback(() => {
    const entry = back[back.length - 1];
    const current = pageRef.current;
    if (!entry) return false;
    reqId.current++; // abandon anything in flight
    setLoadingUrl(null);
    setBack((b) => b.slice(0, -1));
    const scrollY = lastY.get();
    if (current) setForward((f) => [...f, { page: current, scrollY }]);
    show({ ...entry.page, id: reqId.current, restoreY: entry.scrollY }, 'back');
    return true;
  }, [back, show, lastY]);

  const goForward = useCallback(() => {
    const entry = forward[forward.length - 1];
    const current = pageRef.current;
    if (!entry) return;
    close();
    reqId.current++;
    setLoadingUrl(null);
    setForward((f) => f.slice(0, -1));
    const scrollY = lastY.get();
    if (current) setBack((b) => [...b, { page: current, scrollY }]);
    show({ ...entry.page, id: reqId.current, restoreY: entry.scrollY }, 'back');
  }, [forward, show, lastY, close]);

  const goHome = useCallback(() => {
    close();
    load(settings.home);
  }, [close, load, settings.home]);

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

  useEffect(() => {
    load(home);
    // Only on first mount; changing the home setting shouldn't navigate away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android back: close the open section, then the navigator, then go back a page.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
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
  }, [viewer, section, open, close, goBack]);

  const lines = useMemo(() => linesFor(page), [page]);
  const visited = useMemo(() => new Set(visits.map((v) => v.url)), [visits]);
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
      {/* Old page dims while the next loads; the new one fades in. */}
      <Animated.View style={[styles.root, { opacity: dimmed ? 0.45 : 1, ...dimTransition(reduced) }]}>
        <Animated.View key={page?.id ?? 0} entering={reduced ? undefined : FadeIn.duration(220)} style={styles.root}>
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
          />
        </Animated.View>
      </Animated.View>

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
        atHome={pageUrl === settings.home}
        onHome={goHome}
        toast={toast ?? undefined}
        onToastRetry={retryToast}
        onToastDismiss={dismissToast}
      />

      {viewer && <ImageViewer uri={viewer} onClose={() => setViewer(null)} onSave={saveViewed} />}
    </View>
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
});
