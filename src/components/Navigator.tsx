import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { GestureDetector, type PanGesture } from 'react-native-gesture-handler';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  cubicBezier,
  Extrapolation,
  FadeIn,
  FadeOut,
  interpolate,
  ReduceMotion,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  type CSSTransitionProperties,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Visit } from '../history';
import type { Color, Theme } from '../theme';
import { siteRoot } from '../siteColors';
import { displayUrl, parse } from '../url';
import { RETAIN, SchemeIcon } from './m3';
import { TOAST_H, ToastCard, toastDuration, type Toast } from './Toast';
import { HistorySection, type ReloadInterval } from './sections/HistorySection';
import { IdentitiesSection } from './sections/IdentitiesSection';
import type { Bookmark } from '../bookmarks';
import { FindSection } from './sections/FindSection';
import { InputSection, type InputRequest } from './sections/InputSection';
import { TabsSection, type TabInfo } from './sections/TabsSection';
import { TrustSection, type CertWarning } from './sections/TrustSection';
import { SettingsSection } from './sections/SettingsSection';
import { TitanSection } from './sections/TitanSection';
import type { TitanDraft, TitanTarget } from '../titan';
import type { Identity } from '../identities';
import { MisfinSection } from './sections/MisfinSection';

export type Section = 'none' | 'history' | 'settings' | 'identities' | 'input' | 'titan' | 'misfin' | 'tabs' | 'find' | 'trust';

export const COLLAPSED = 56; // the navigator circle
const ROW = 56; // control row height when open (same as the circle, so the icon never shifts)
const BTN = 44; // round buttons inside the row
const PAD = 6;
const MARGIN = 12;
const MAX_W = 560; // landscape and tablets: a pill, not a bar across the whole screen
const RADIUS = 28;

// One spring for the peel's every dimension, so it moves as a single object
// and can be interrupted mid-flight.
const SPRING = { duration: 380, dampingRatio: 0.86, reduceMotion: ReduceMotion.System };
// Two-phase motion: horizontal (circle ↔ pill) and vertical (pill ↔ section) happen one
// after the other, in mirror order. Opening: grow the pill, then the section.
// Closing: fold the section into the pill, then the pill into the circle.
const PHASE = { duration: 300, dampingRatio: 1.1, reduceMotion: ReduceMotion.System };
export const PHASE_MS = 210; // when the second phase starts (slight overlap keeps it fluid)
// Material You colours are native resources Reanimated can't blend, so state
// changes fade a pre-coloured layer's opacity instead of animating colour.
const FADE: CSSTransitionProperties = {
  transitionProperty: ['opacity', 'transform'],
  transitionDuration: 160,
  transitionTimingFunction: cubicBezier(0.23, 1, 0.32, 1),
};

export type SiteHome = { url: string; label: string; current?: boolean };

export type NavigatorProps = {
  tabSwipeGesture: PanGesture;
  t: Theme;
  open: boolean;
  section: Section;
  url: string;
  loading: boolean;
  bottom: number;
  navTop?: SharedValue<number>; // peel top edge from screen bottom, live on the UI thread (for streams)
  hidden: SharedValue<number>; // 0 = shown, 1 = tucked away while reading
  atEnd: SharedValue<number>; // 1 when scrolled to the bottom of a scrollable page
  siteHome?: SiteHome; // Lagrange's capsule root when away from it
  onSiteHome: (url: string) => void;
  onSiteHomeMenu: (href: string, label: string, at: { x: number; y: number }) => void;
  history: Visit[];
  input?: InputRequest; // capsule asked a question (status 1x); the page stays as it is
  inputDraft: string;
  onInputDraftChange: (text: string) => void;
  onAnswer: (text: string, pinned: boolean) => Promise<boolean> | void;
  pinnedInput: boolean;
  onTogglePinInput: () => void;
  isStream: boolean;
  reloadInterval: ReloadInterval;
  onCycleReload: () => void;
  onInputFocusChange: (focused: boolean) => void;
  inputSending: boolean;
  titanTarget?: TitanTarget; // titan:// upload target opened in the navigator
  titanDraft?: TitanDraft;
  titanIdentity?: string;
  titanSavedToken?: string;
  titanLoadingExisting?: boolean;
  titanPrefetchError?: string | null;
  onTitanDraftChange: (draft: TitanDraft) => void;
  onTitanSaveSiteToken: (token: string) => void;
  onTitanUpload: (draft: TitanDraft) => void;
  titanSending: boolean;
  misfinTarget?: { recipient: string; message: string };
  misfinIdentities: Identity[];
  misfinSending: boolean;
  onMisfinSend: (recipient: string, message: string, identityId: string, copyToSelf?: boolean) => void;
  onMisfinIdentities: () => void;
  onOpen: () => void;
  onClose: () => void;
  onTouchClose: () => void; // closed by tapping outside (back right after this is swallowed)
  onSection: (s: Section) => void; // toggles
  onSubmit: (text: string) => void;
  onCopyEncodedLink: () => void;
  onNavigate: (url: string) => void;
  onClearHistory: () => void;
  identity?: string; // name of the identity presented on this page, if any
  certRequest?: { status: number; meta: string; url: string }; // capsule answered 60/61/62
  onIdentityChanged: () => void; // retry the page with the new identity
  searchEngine: string;
  canForward: boolean;
  onForward: () => void;
  canBack: boolean;
  onBack: () => void;
  atHome: boolean;
  onHome: () => void;
  toast?: Toast;
  onToastRetry: () => void;
  onToastDismiss: () => void;
  streamOffer?: { label: string; onPress: () => void };
  onStop: () => void; // abandon a slow load
  selecting: boolean; // select-text mode: hides the capsule-home pill
  onAddToFeed: () => void;
  onOpenFeed: () => void;
  bookmarks: Bookmark[];
  bookmarked: boolean;
  onToggleBookmark: () => void;
  onRemoveBookmark: (url: string) => void;
  tabs: TabInfo[];
  activeTab: number;
  onSelectTab: (id: number) => void;
  onCloseTab: (id: number) => void;
  canSplit: boolean;
  splitId: number | null;
  onSplitTab: (id: number) => void;
  onNewTab: () => void;
  find: { query: string; count: number; index: number };
  onFindQuery: (q: string) => void;
  onFindStep: (delta: 1 | -1) => void;
  certWarning?: CertWarning;
  onTrust: () => void;
};

export type { Toast } from './Toast';

type Props = NavigatorProps;

/**
 * The navigator: the single place every control lives.
 *
 * Collapsed it's a circle. Opening stretches that same circle left into a peel,
 * revealing the control row: identities · address · settings. Each control opens
 * its section inside the peel, which grows upward to make room. The row moves up
 * with it, never disappears, and highlights which section you're in.
 */
export const Navigator = memo(function Navigator(p: Props) {
  const { t, open, section } = p;
  const { width, height: screenH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  // Joon draws edge-to-edge behind both system bars. Without these flags Reanimated
  // assumes it doesn't: while the keyboard is up it pushes the whole app out from
  // under the bars, exposing the white window background where the status bar is.
  const keyboard = useAnimatedKeyboard({
    isStatusBarTranslucentAndroid: true,
    isNavigationBarTranslucentAndroid: true,
  });
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const preserveAddressOnEdit = useRef(false);
  const [text, setText] = useState(p.url);
  const [kbHeight, setKbHeight] = useState(0);
  // The open section's height, tagged with the section it belongs to: a height left
  // over from another section must never be animated to (that was the jump).
  const [measured, setMeasured] = useState<{ section: Section; height: number } | null>(null);

  const openV = useSharedValue(0);
  const siteV = useSharedValue(0); // 0 = circle, 1 = expanded with a small pill
  const homeW = useSharedValue(0);
  const siteHomeActive = !!p.siteHome && !p.selecting;
  const streamActive = !!p.streamOffer && !p.selecting;
  const hasSiteHome = useSharedValue(siteHomeActive ? 1 : 0);
  const hasStream = useSharedValue(streamActive ? 1 : 0);
  const [pillShown, setPillShown] = useState(false);
  const toastV = useSharedValue(0);
  const [shownToast, setShownToast] = useState<Toast | undefined>(p.toast); // kept while it shrinks away
  const [toastExpanded, setToastExpanded] = useState(false);
  const toastH = useSharedValue(TOAST_H); // follows the measured content (collapsed or expanded)
  const sectionV = useSharedValue(0); // pixel height of the section area

  // Side insets: landscape puts the camera cutout or the 3-button bar on a side.
  const W = Math.min(MAX_W, width - insets.left - insets.right - MARGIN * 2);
  const editing = open && section === 'history';
  const active = open && section !== 'none';

  // Room left above the row, so a section never runs off the top of the screen.
  const restBottom = kbHeight ? Math.max(p.bottom, kbHeight + 12) : p.bottom;
  const maxSection = Math.max(120, screenH - insets.top - 16 - restBottom - ROW);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => setKbHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKbHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Section height: grows only once the pill is (nearly) out; shrinks first on close.
  useEffect(() => {
    if (active && measured?.section !== section) return; // wait for this section's own size
    const target = active ? Math.min(measured!.height, maxSection) : 0;
    if (active && openV.get() < 0.9) {
      sectionV.set(withDelay(PHASE_MS, withSpring(target, PHASE))); // pill first
    } else {
      sectionV.set(withSpring(target, active ? SPRING : PHASE));
    }
  }, [active, section, measured, maxSection, sectionV, openV]);
  // Closed: forget the size, so reopening (maybe with more tabs or history) measures afresh.
  useEffect(() => {
    if (!active) setMeasured(null);
  }, [active]);

  // Publish the peel's live top edge (from the bottom of the screen, including the
  // keyboard lift) on the UI thread so streaming pages can end their viewport right
  // above it and keep their latest line unobstructed.
  const { bottom: navBottom, navTop, atEnd, hidden } = p;
  useAnimatedReaction(
    () => {
      const v = openV.get();
      const s = sectionV.get();
      const lift = Math.max(0, keyboard.height.get() + 12 - navBottom);
      return navBottom + lift + COLLAPSED + v * (ROW - COLLAPSED) + s;
    },
    (top) => {
      if (navTop) navTop.set(top);
    },
  );

  // A small pill beside the circle: the live-stream offer, or the capsule-home hint at
  // the bottom of a page (or when it fits on screen). Never the full navigator row.
  useEffect(() => {
    hasSiteHome.set(siteHomeActive ? 1 : 0);
  }, [siteHomeActive, hasSiteHome]);
  useEffect(() => {
    hasStream.set(streamActive ? 1 : 0);
  }, [streamActive, hasStream]);
  useAnimatedReaction(
    () => {
      // Keep the closed pill's width stable during the open spring. Otherwise a
      // page swap can hide the pill at the same time the row opens, making it fold
      // to a circle and then grow back out.
      if (open) return -1;
      if (homeW.get() <= 0) return 0;
      if (hasStream.get()) return 1;
      return hasSiteHome.get() ? atEnd.get() : 0;
    },
    (val, prev) => {
      if (val >= 0 && val !== prev) {
        siteV.set(withSpring(val, PHASE));
        scheduleOnRN(setPillShown, val > 0.5);
      }
    },
  );

  // Pill ↔ circle: on close, waits for an open section to fold away first.
  useEffect(() => {
    if (open) openV.set(withSpring(1, PHASE));
    else if (sectionV.get() > 1) openV.set(withDelay(PHASE_MS, withSpring(0, PHASE)));
    else openV.set(withSpring(0, PHASE));
  }, [open, openV, sectionV]);

  // Toast: grows out of the circle. Tapping an error expands it to the full text.
  useEffect(() => {
    if (!p.toast) {
      toastV.set(withSpring(0, SPRING));
      return;
    }
    setShownToast(p.toast);
    setToastExpanded(false);
    toastV.set(withSpring(1, SPRING));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.toast?.id]);
  // Every toast fades on its own (errors get longer to be read). An expanded toast is
  // being read: it stays until it's folded again or dismissed, then gets a fresh wait.
  useEffect(() => {
    if (!p.toast || toastExpanded) return;
    const timer = setTimeout(p.onToastDismiss, toastDuration(p.toast));
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.toast?.id, toastExpanded]);

  // Entering the address = editing it. The field is mounted fresh each time
  // (autoFocus), which also avoids Android not repainting a field that was hidden.
  const internal = p.url.startsWith('about:'); // the welcome / new-tab page
  useEffect(() => {
    if (!editing) return;
    if (preserveAddressOnEdit.current) {
      preserveAddressOnEdit.current = false;
      return;
    }
    setText(internal ? '' : p.url);
  }, [editing, p.url, internal]);

  // Opening waits for a completed tap. Starting the spring on touch-down made a
  // horizontal tab swipe briefly peel the navigator open before the pan won.
  const swipeCancelledTap = useRef(false);
  const pressStartX = useRef<number | null>(null);
  const previewClose = () => {
    if (sectionV.get() > 1) {
      sectionV.set(withSpring(0, PHASE));
      openV.set(withDelay(PHASE_MS, withSpring(0, PHASE)));
    } else {
      openV.set(withSpring(0, PHASE));
    }
  };
  const commitOpen = () => {
    if (swipeCancelledTap.current) return;
    p.onOpen();
  };
  const commitClose = () => {
    previewClose();
    p.onTouchClose();
  };

  // The full-screen press catcher prevents web pages from receiving scroll
  // gestures. Observe outside clicks and scroll intent at the document instead.
  useEffect(() => {
    if (Platform.OS !== 'web' || !open || section === 'input' || typeof document === 'undefined') return;
    const insideNavigator = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('#joon-navigator')) return true;
      // Some RN Web text/icon nodes are not descendants of the nativeID wrapper in
      // the composed event path. Treat the visible pill itself as inside by bounds.
      const peel = document.getElementById('joon-navigator-peel');
      if (!peel) return false;
      const rect = peel.getBoundingClientRect();
      const point = event as MouseEvent;
      return point.clientX >= rect.left && point.clientX <= rect.right && point.clientY >= rect.top && point.clientY <= rect.bottom;
    };
    const onOutsideClick = (event: MouseEvent) => {
      if (insideNavigator(event)) return;
      event.preventDefault();
      event.stopPropagation();
      p.onClose();
    };
    const onOutsideScroll = (event: Event) => {
      if (!insideNavigator(event)) p.onClose();
    };
    document.addEventListener('click', onOutsideClick, true);
    document.addEventListener('wheel', onOutsideScroll, { capture: true, passive: true });
    document.addEventListener('touchmove', onOutsideScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('click', onOutsideClick, true);
      document.removeEventListener('wheel', onOutsideScroll, true);
      document.removeEventListener('touchmove', onOutsideScroll, true);
    };
  }, [open, section, p.onClose]);

  // Whole navigator: tucks away on scroll; rides the keyboard frame by frame.
  const liftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.max(0, keyboard.height.get() + 12 - navBottom) }],
  }));
  const anchorStyle = useAnimatedStyle(() => {
    const lift = Math.max(0, keyboard.height.get() + 12 - navBottom);
    const tuck = hidden.get() * (COLLAPSED + navBottom);
    return { opacity: 1 - hidden.get(), transform: [{ translateY: tuck - lift }] };
  });

  // The peel itself: circle → capsule-home pill (at page end) or bar → bar + section.
  const peelStyle = useAnimatedStyle(() => {
    const v = openV.get();
    const closedExtra = siteV.get() * Math.min(W - COLLAPSED, homeW.get() > 0 ? homeW.get() + PAD : 0);
    return {
      // Interpolate between the closed target (circle or capsule-home pill) and the
      // open row. Taking max() of the two independent widths made the edge reverse
      // direction mid-close as the pill width began growing while the row shrank.
      width: COLLAPSED + closedExtra + v * (W - COLLAPSED - closedExtra),
      height: COLLAPSED + v * (ROW - COLLAPSED) + sectionV.get(),
      borderRadius: RADIUS,
    };
  });
  const siteHomeStyle = useAnimatedStyle(() => ({
    opacity:
      interpolate(siteV.get(), [0.25, 0.9], [0, 1], Extrapolation.CLAMP) *
      interpolate(openV.get(), [0, 0.34], [1, 0], Extrapolation.CLAMP),
  }));

  const toastStyle = useAnimatedStyle(() => {
    const v = toastV.get();
    const h = toastH.get();
    return {
      width: COLLAPSED + v * (W - COLLAPSED),
      height: h,
      borderRadius: interpolate(h, [TOAST_H, TOAST_H + 48], [TOAST_H / 2, 24], Extrapolation.CLAMP),
      opacity: interpolate(v, [0, 0.25], [0, 1], Extrapolation.CLAMP),
      transform: [{ translateY: (1 - v) * (TOAST_H + 10) }, { scale: interpolate(v, [0, 1], [0.85, 1]) }],
    };
  });
  const toastContentStyle = useAnimatedStyle(() => ({
    opacity: interpolate(toastV.get(), [0.55, 1], [0, 1], Extrapolation.CLAMP),
  }));

  // Row contents soften in as the peel uncovers them.
  const revealStyle = useAnimatedStyle(() => ({
    opacity: interpolate(openV.get(), [0.25, 0.9], [0, 1], Extrapolation.CLAMP),
  }));
  const compassStyle = useAnimatedStyle(() => {
    const v = openV.get();
    return {
      opacity: interpolate(v, [0, 0.5], [1, 0], Extrapolation.CLAMP),
      transform: [{ rotate: `${v * 90}deg` }],
    };
  });
  const gearStyle = useAnimatedStyle(() => {
    const v = openV.get();
    return {
      opacity: interpolate(v, [0.5, 1], [0, 1], Extrapolation.CLAMP),
      transform: [{ rotate: `${(v - 1) * 90}deg` }],
    };
  });

  const { host, path } = displayUrl(p.url);
  const scheme = parse(p.url).scheme;

  return (
    <>
      {/* Invisible tap-catcher: tapping the page closes the navigator. No dimming — the
          peel's shadow separates it from the page. Commit only on a completed tap so an
          edge-swipe back gesture that's cancelled mid-way never contracts it. */}
      <Animated.View
        // While answering, let the page receive drags so the user can scroll for context.
        // Page links still close the navigator through their normal navigation action.
        pointerEvents={open && section !== 'input' && Platform.OS !== 'web' ? 'auto' : 'none'}
        style={StyleSheet.absoluteFill}
      >
        <Pressable
          pressRetentionOffset={RETAIN}
          style={StyleSheet.absoluteFill}
          onPress={commitClose}
          accessibilityLabel="Close navigator"
        />
      </Animated.View>

      <Animated.View
        nativeID="joon-navigator"
        style={[styles.anchor, { bottom: p.bottom, left: insets.left, right: insets.right }, anchorStyle]}
        pointerEvents="box-none"
      >
        <GestureDetector gesture={p.tabSwipeGesture}>
        <Animated.View nativeID="joon-navigator-peel" style={[styles.peel, { backgroundColor: t.chrome }, peelStyle]}>
          {/* Control row: laid out at full width, anchored right, uncovered as the peel grows. */}
          <View style={[styles.row, { width: W }]}>
            <Animated.View
              pointerEvents={open ? 'auto' : 'none'}
              style={[styles.slot, { right: W - PAD - BTN }, revealStyle]}
            >
              <RoundButton
                t={t}
                label="Identities"
                active={open && section === 'identities'}
                disabled={!open}
                onPress={() => p.onSection('identities')}
              >
                <Ionicons
                  name={p.identity ? 'person' : 'person-outline'}
                  size={20}
                  color={open && section === 'identities' ? t.onAccentSoft : p.identity ? t.accent : t.fg}
                />
              </RoundButton>
            </Animated.View>

            {/* Outer view: UI-thread reveal. Inner: CSS focus ring. Kept apart on purpose. */}
            <Animated.View
              pointerEvents={open ? 'auto' : 'none'}
              style={[styles.address, { width: W - (PAD + BTN + PAD) * 2 }, revealStyle]}
            >
              <View style={[styles.addressInner, { backgroundColor: t.surface }]}>
                <Animated.View
                  pointerEvents="none"
                  style={[styles.focusRing, { borderColor: t.accent, opacity: editing ? 1 : 0 }, FADE]}
                />
                {editing && (
                  <TextInput
                    disableFullscreenUI
                    ref={input}
                    autoFocus
                    style={[styles.input, { color: t.fg }]}
                    value={text}
                    onChangeText={setText}
                    onSubmitEditing={() => p.onSubmit(text)}
                    placeholder="gemini://"
                    placeholderTextColor={t.muted}
                    selectTextOnFocus
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    returnKeyType="go"
                    numberOfLines={1}
                  />
                )}
                {!editing && (
                  <View style={styles.displayRow}>
                    <Pressable
                      pressRetentionOffset={RETAIN}
                      style={styles.display}
                      disabled={!open}
                      onPress={() => {
                        preserveAddressOnEdit.current = true;
                        setText(internal ? '' : p.url);
                        p.onSection('history');
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Address ${p.url}. Edit`}
                    >
                      <Text numberOfLines={1} style={styles.displayText}>
                        {internal ? (
                          <Text style={{ color: t.muted }}>Search or enter address</Text>
                        ) : (
                          <>
                            <Text style={{ color: t.muted }}>{scheme}://</Text>
                            <Text style={{ color: t.fg, fontWeight: '500' }}>{host}</Text>
                            <Text style={{ color: t.muted }}>{path}</Text>
                          </>
                        )}
                      </Text>
                      {p.loading && <ActivityIndicator size="small" color={t.accent} />}
                    </Pressable>
                    {p.loading && (
                      <PillButton t={t} icon="close" label="Stop loading" disabled={!open} onPress={p.onStop} />
                    )}
                    {/* Only when they'd do something: forward after going back, home when away from it. */}
                    {p.canForward && (
                      <PillButton t={t} icon="arrow-forward" label="Forward" disabled={!open} onPress={p.onForward} />
                    )}
                    <TabCount t={t} count={p.tabs.length} disabled={!open} onPress={() => p.onSection('tabs')} />
                    {!p.atHome && (
                      <PillButton t={t} icon="home-outline" label="Home" disabled={!open} onPress={p.onHome} />
                    )}
                  </View>
                )}
              </View>
            </Animated.View>

            {(streamActive ? !!p.streamOffer : siteHomeActive && !!p.siteHome) && (
              <Animated.View
                pointerEvents={!open && pillShown ? 'auto' : 'none'}
                style={[styles.siteHome, { maxWidth: W - COLLAPSED - PAD }, siteHomeStyle]}
              >
                <View
                  onLayout={(e) => homeW.set(e.nativeEvent.layout.width)}
                  style={[styles.siteHomeClip, { backgroundColor: t.surface }]}
                >
                  {streamActive && p.streamOffer ? (
                    <Pressable
                      pressRetentionOffset={RETAIN}
                      disabled={open || !pillShown}
                      onPress={p.streamOffer.onPress}
                      android_ripple={{ color: t.ripple }}
                      accessibilityRole="button"
                      accessibilityLabel={p.streamOffer.label}
                      style={styles.siteHomeButton}
                    >
                      <Ionicons name="radio-outline" size={16} color={t.accent} />
                      <Text numberOfLines={1} style={[styles.siteHomeText, { color: t.fg }]}>
                        {p.streamOffer.label}
                      </Text>
                    </Pressable>
                  ) : (
                    p.siteHome && (
                      <Pressable
                        pressRetentionOffset={RETAIN}
                        disabled={open || !pillShown}
                        onPress={() => p.onSiteHome(p.siteHome!.url)}
                        onLongPress={(e) =>
                          p.onSiteHomeMenu(p.siteHome!.url, p.siteHome!.label, {
                            x: e.nativeEvent.pageX,
                            y: e.nativeEvent.pageY,
                          })
                        }
                        android_ripple={{ color: t.ripple }}
                        accessibilityRole="button"
                        accessibilityLabel={p.siteHome.current ? `Scroll to top of ${p.siteHome.label}` : `Go to ${p.siteHome.label} home`}
                        accessibilityHint={p.siteHome.current ? undefined : 'Long-press for link options'}
                        style={styles.siteHomeButton}
                      >
                        <SchemeIcon url={p.siteHome.url} size={16} color={t.accent} />
                        <Text numberOfLines={1} style={[styles.siteHomeText, { color: t.fg }]}>
                          {p.siteHome.label}
                        </Text>
                      </Pressable>
                    )
                  )}
                </View>
              </Animated.View>
            )}

            <View style={[styles.slot, { right: PAD }]}>
              <RoundButton
                t={t}
                label={open ? 'Settings' : 'Open navigator'}
                active={open && section === 'settings'}
                onPress={open ? () => p.onSection('settings') : p.onOpen}
              >
                <Animated.View pointerEvents="none" style={[styles.icon, compassStyle]}>
                  {p.loading ? (
                    <ActivityIndicator color={t.accent} />
                  ) : (
                    <Ionicons name="compass-outline" size={24} color={t.accent} />
                  )}
                </Animated.View>
                <Animated.View pointerEvents="none" style={[styles.icon, gearStyle]}>
                  <Ionicons
                    name="settings-outline"
                    size={20}
                    color={open && section === 'settings' ? t.onAccentSoft : t.fg}
                  />
                </Animated.View>
              </RoundButton>
            </View>
          </View>

          {/* Section area: below the row; the peel's height reveals it. */}
          <View style={[styles.sectionArea, { width: W }]}>
            {active && (
              <Animated.View
                key={section}
                entering={reduced ? undefined : FadeIn.duration(180).delay(60)}
                exiting={reduced ? undefined : FadeOut.duration(100)}
                onLayout={(e) => setMeasured({ section, height: e.nativeEvent.layout.height })}
                style={{ maxHeight: maxSection }}
              >
                {section === 'history' && (
                  <HistorySection
                    t={t}
                    items={p.history}
                    query={text}
                    current={p.url}
                    maxHeight={maxSection}
                    onPick={p.onNavigate}
                    engine={p.searchEngine}
                    onGo={p.onSubmit}
                    bookmarks={p.bookmarks}
                    bookmarked={p.bookmarked}
                    onToggleBookmark={p.onToggleBookmark}
                    onRemoveBookmark={p.onRemoveBookmark}
                    onFind={() => p.onSection('find')}
                    onAddToFeed={p.onAddToFeed}
                    onNewTab={p.onNewTab}
                    onClear={p.onClearHistory}
                    isStream={p.isStream}
                    reloadInterval={p.reloadInterval}
                    onCycleReload={p.onCycleReload}
                  />
                )}
                {section === 'settings' && <SettingsSection t={t} maxHeight={maxSection} onOpenFeed={p.onOpenFeed} />}
                {section === 'tabs' && (
                  <TabsSection
                    t={t}
                    tabs={p.tabs}
                    activeId={p.activeTab}
                    maxHeight={maxSection}
                    onSelect={p.onSelectTab}
                    onClose={p.onCloseTab}
                    canSplit={p.canSplit}
                    splitId={p.splitId}
                    onSplit={p.onSplitTab}
                    onNew={p.onNewTab}
                  />
                )}
                {section === 'find' && (
                  <FindSection
                    t={t}
                    query={p.find.query}
                    onQuery={p.onFindQuery}
                    count={p.find.count}
                    index={p.find.index}
                    onPrev={() => p.onFindStep(-1)}
                    onNext={() => p.onFindStep(1)}
                  />
                )}
                {section === 'trust' && p.certWarning && (
                  <TrustSection
                    t={t}
                    warning={p.certWarning}
                    maxHeight={maxSection}
                    onTrust={p.onTrust}
                    onCancel={p.onClose}
                  />
                )}
                {section === 'input' && p.input && (
                  <InputSection
                    key={siteRoot(p.input.url)}
                    t={t}
                    request={p.input}
                    maxHeight={maxSection}
                    draft={p.inputDraft}
                    onDraftChange={p.onInputDraftChange}
                    onSubmit={p.onAnswer}
                    pinned={p.pinnedInput}
                    onTogglePin={p.onTogglePinInput}
                    onFocusChange={p.onInputFocusChange}
                    sending={p.inputSending}
                  />
                )}
                {section === 'titan' && p.titanTarget && p.titanDraft && (
                  <TitanSection
                    key={p.titanTarget.url}
                    t={t}
                    target={p.titanTarget}
                    draft={p.titanDraft}
                    identity={p.titanIdentity}
                    savedToken={p.titanSavedToken}
                    loadingExisting={p.titanLoadingExisting}
                    prefetchError={p.titanPrefetchError}
                    sending={p.titanSending}
                    maxHeight={maxSection}
                    onDraftChange={p.onTitanDraftChange}
                    onSaveSiteToken={p.onTitanSaveSiteToken}
                    onUpload={p.onTitanUpload}
                    onCancel={p.onClose}
                  />
                )}
                {section === 'misfin' && p.misfinTarget && (
                  <MisfinSection t={t} recipient={p.misfinTarget.recipient} message={p.misfinTarget.message} identities={p.misfinIdentities} sending={p.misfinSending} maxHeight={maxSection} onSend={p.onMisfinSend} onOpenIdentities={p.onMisfinIdentities} />
                )}
                {section === 'identities' && (
                  <IdentitiesSection
                    t={t}
                    url={p.certRequest?.url ?? p.url}
                    request={p.certRequest}
                    maxHeight={maxSection}
                    onChanged={p.onIdentityChanged}
                  />
                )}
              </Animated.View>
            )}
          </View>

          {/* Collapsed, the right-hand circle opens the navigator (leaving room for the capsule-home pill). */}
          {!open && (
            <Pressable
              pressRetentionOffset={RETAIN}
              style={styles.collapsedHit}
              onTouchStart={(e) => {
                pressStartX.current = e.nativeEvent.pageX;
              }}
              onTouchMove={(e) => {
                if (pressStartX.current === null || Math.abs(e.nativeEvent.pageX - pressStartX.current) < 24) return;
                swipeCancelledTap.current = true;
              }}
              onTouchEnd={() => {
                pressStartX.current = null;
                setTimeout(() => {
                  swipeCancelledTap.current = false;
                }, 140);
              }}
              onTouchCancel={() => {
                pressStartX.current = null;
                setTimeout(() => {
                  swipeCancelledTap.current = false;
                }, 140);
              }}
              onPress={commitOpen}
              accessibilityRole="button"
              accessibilityLabel="Open navigator"
            />
          )}
        </Animated.View>
        </GestureDetector>
      </Animated.View>

      {/* Toast layer: separate from the navigator so it stays visible even when the
          navigator is tucked away while reading. Only the keyboard moves it. */}
      <Animated.View
        style={[styles.anchor, { bottom: p.bottom, left: insets.left, right: insets.right }, liftStyle]}
        pointerEvents="box-none"
      >
        {/* Toast: rises out of the circle and stretches left; tap to expand the full error. */}
        <Animated.View
          pointerEvents={p.toast ? 'auto' : 'none'}
          style={[styles.toast, { backgroundColor: t.chrome }, toastStyle]}
        >
          {/* Bottom-anchored, so expanding grows upward like a navigator section. */}
          <Animated.View style={[styles.toastContent, toastContentStyle]}>
            {shownToast && (
              <ToastCard
                t={t}
                toast={shownToast}
                width={W}
                expanded={toastExpanded}
                onToggle={() => setToastExpanded((e) => !e)}
                onRetry={p.onToastRetry}
                onDismiss={p.onToastDismiss}
                onHeight={(h) => toastH.set(withSpring(h, PHASE))}
              />
            )}
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </>
  );
});

function webClickAction(onPress: () => void, disabled?: boolean): object {
  if (Platform.OS !== 'web') return {};
  return {
    onClick: (event: any) => {
      if (disabled) return;
      event.stopPropagation?.();
      onPress();
    },
  };
}

function RoundButton({
  t,
  label,
  active,
  disabled,
  onPress,
  children,
}: {
  t: Theme;
  label: string;
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      {...webClickAction(onPress, disabled)}
      style={Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : undefined}
      pressRetentionOffset={RETAIN}
      onPress={Platform.OS === 'web' ? undefined : onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      hitSlop={4}
      android_ripple={{ color: t.ripple, borderless: true, radius: BTN / 2 }}
    >
      <Animated.View style={[styles.button, { transform: [{ scale: pressed ? 0.92 : 1 }] }, FADE]}>
        <Highlight color={t.accentSoft} on={active} />
        {children}
      </Animated.View>
    </Pressable>
  );
}

/** Tab counter: the rounded square with a number that mobile browsers use. */
function TabCount({
  t,
  count,
  disabled,
  onPress,
}: {
  t: Theme;
  count: number;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      {...webClickAction(onPress, disabled)}
      pressRetentionOffset={RETAIN}
      onPress={Platform.OS === 'web' ? undefined : onPress}
      disabled={disabled}
      hitSlop={4}
      android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
      accessibilityRole="button"
      accessibilityLabel={`${count} ${count === 1 ? 'tab' : 'tabs'}`}
      style={[styles.pillButton, Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : undefined]}
    >
      <Ionicons
        {...webClickAction(onPress, disabled)}
        name="copy-outline"
        size={18}
        color={t.muted}
        style={Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : undefined}
      />
    </Pressable>
  );
}

/** Small icon button inside the address pill. */
function PillButton({
  t,
  icon,
  label,
  disabled,
  onPress,
}: {
  t: Theme;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      {...webClickAction(onPress, disabled)}
      pressRetentionOffset={RETAIN}
      onPress={Platform.OS === 'web' ? undefined : onPress}
      disabled={disabled}
      hitSlop={4}
      android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.pillButton, Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : undefined]}
    >
      <Ionicons
        {...webClickAction(onPress, disabled)}
        name={icon}
        size={19}
        color={t.muted}
        style={Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : undefined}
      />
    </Pressable>
  );
}

/** Pre-coloured layer that fades in to mark the active control. */
function Highlight({ color, on }: { color: Color; on: boolean }) {
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.highlight, { backgroundColor: color, opacity: on ? 1 : 0 }, FADE]}
    />
  );
}

const styles = StyleSheet.create({
  // Real bounds matter: Android only dispatches touches to native views (switches,
  // scroll views, text fields) inside their parents' bounds. A 0×0 anchor made the
  // navigator's native controls dead while JS Pressables still worked. box-none
  // lets touches outside the peel fall through to the page.
  // Keep the floating controls above page panels on web, where elevation does not
  // create a stacking layer and a transformed page can otherwise eat their clicks.
  anchor: { position: 'absolute', left: 0, right: 0, top: 0, zIndex: 100000 },
  peel: {
    position: 'absolute',
    right: MARGIN,
    bottom: 0,
    zIndex: 100000,
    overflow: 'hidden',
    elevation: 10, // floats clearly above the page (no scrim behind it)
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  row: { position: 'absolute', top: 0, right: 0, height: ROW },
  slot: { position: 'absolute', top: PAD },
  button: {
    width: BTN,
    height: BTN,
    borderRadius: BTN / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  address: { position: 'absolute', top: PAD, right: PAD + BTN + PAD, height: BTN },
  addressInner: { flex: 1, borderRadius: BTN / 2, overflow: 'hidden' },
  focusRing: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: BTN / 2, borderWidth: 2 },
  highlight: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: BTN / 2 },
  input: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, paddingHorizontal: 18, fontSize: 15 },
  streamSection: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, gap: 8 },
  streamTitle: { fontSize: 16, fontWeight: '500' },
  streamDetail: { fontSize: 14, lineHeight: 20 },
  streamAction: {
    marginTop: 6,
    minHeight: 44,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    alignSelf: 'flex-start',
  },
  streamActionLabel: { fontSize: 14, fontWeight: '500' },
  displayRow: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 4 },
  display: {
    flex: 1,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 18,
    paddingRight: 8,
    gap: 8,
  },
  toast: {
    position: 'absolute',
    right: MARGIN,
    bottom: COLLAPSED + 10,
    overflow: 'hidden',
    elevation: 10,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  toastContent: { position: 'absolute', right: 0, bottom: 0 },
  flex: { flex: 1 },
  pillButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  displayText: { flex: 1, fontSize: 15 },
  collapsedHit: { position: 'absolute', right: 0, top: 0, bottom: 0, width: COLLAPSED },
  siteHome: { position: 'absolute', top: PAD, right: PAD + BTN + PAD, height: BTN },
  siteHomeClip: { height: BTN, borderRadius: BTN / 2, overflow: 'hidden' },
  siteHomeButton: {
    height: BTN,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 14,
    paddingRight: 16,
  },
  siteHomeText: { fontSize: 14, fontWeight: '500', flexShrink: 1 },
  sectionArea: { position: 'absolute', top: ROW, right: 0 },
});
