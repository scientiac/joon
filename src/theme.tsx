import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import { Appearance, Dimensions, Platform, PlatformColor, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  cancelAnimation,
  cubicBezier,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { captureScreen } from 'react-native-view-shot';
import { scheduleOnRN } from 'react-native-worklets';
import { log } from './log';
import { useSettings, type Settings } from './settings';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setSeedOverrides, siteHues, siteRoles } from './siteColors';

/** A concrete colour or an Android system (Material You) colour. */
export type Color = string | ReturnType<typeof PlatformColor>;

/**
 * Material 3 colour roles. On Android 12+ these come straight from the system's
 * Material You palette (derived from the wallpaper) via PlatformColor; elsewhere
 * from the M3 baseline scheme.
 */
export type Theme = {
  dark: boolean;
  dynamic: boolean; // true when colours come from Material You
  site: boolean; // true when colours come from the current capsule (site colours)
  scale: number; // text size multiplier
  monochromeEmoji: boolean; // render page emojis with Noto Emoji (outline)
  emojiLinkIcons: boolean; // promote a link's leading emoji into its icon slot
  bg: Color; // surface
  fg: Color; // onSurface
  muted: Color; // onSurfaceVariant
  chrome: Color; // surfaceContainer (the navigator)
  surface: Color; // surfaceContainerHighest (fields, code blocks)
  border: Color; // outlineVariant
  outline: Color; // outline
  accent: Color; // primary
  onAccent: Color; // onPrimary
  accentSoft: Color; // secondaryContainer (selected / active state)
  onAccentSoft: Color; // onSecondaryContainer
  primaryContainer: Color;
  onPrimaryContainer: Color;
  error: Color;
  ripple: string; // state layer for touch ripples
};

type Roles = Omit<Theme, 'dark' | 'dynamic' | 'site' | 'scale' | 'monochromeEmoji' | 'emojiLinkIcons'>;

const sys = (name: string) => PlatformColor(`@android:color/system_${name}`);

// Material You → M3 roles, using the system tonal palettes (accent1 = primary,
// accent2 = secondary, neutral1/2 = surfaces).
const dynamicLight = (): Roles => ({
  bg: sys('neutral1_10'),
  fg: sys('neutral1_900'),
  muted: sys('neutral2_700'),
  chrome: sys('neutral2_50'),
  surface: sys('neutral2_100'),
  border: sys('neutral2_200'),
  outline: sys('neutral2_500'),
  accent: sys('accent1_600'),
  onAccent: sys('accent1_0'),
  accentSoft: sys('accent2_100'),
  onAccentSoft: sys('accent2_900'),
  primaryContainer: sys('accent1_100'),
  onPrimaryContainer: sys('accent1_900'),
  error: '#B3261E',
  ripple: 'rgba(0,0,0,0.10)',
});

const dynamicDark = (): Roles => ({
  bg: sys('neutral1_900'),
  fg: sys('neutral1_100'),
  muted: sys('neutral2_200'),
  chrome: sys('neutral2_800'),
  surface: sys('neutral2_700'),
  border: sys('neutral2_700'),
  outline: sys('neutral2_400'),
  accent: sys('accent1_200'),
  onAccent: sys('accent1_800'),
  accentSoft: sys('accent2_700'),
  onAccentSoft: sys('accent2_100'),
  primaryContainer: sys('accent1_700'),
  onPrimaryContainer: sys('accent1_100'),
  error: '#F2B8B5',
  ripple: 'rgba(255,255,255,0.12)',
});

// Material 3 baseline scheme, for Android < 12, iOS, or dynamic colour turned off.
const baselineLight: Roles = {
  bg: '#FEF7FF',
  fg: '#1D1B20',
  muted: '#49454F',
  chrome: '#F3EDF7',
  surface: '#E6E0E9',
  border: '#CAC4D0',
  outline: '#79747E',
  accent: '#6750A4',
  onAccent: '#FFFFFF',
  accentSoft: '#E8DEF8',
  onAccentSoft: '#1D192B',
  primaryContainer: '#EADDFF',
  onPrimaryContainer: '#21005D',
  error: '#B3261E',
  ripple: 'rgba(0,0,0,0.10)',
};

const baselineDark: Roles = {
  bg: '#141218',
  fg: '#E6E0E9',
  muted: '#CAC4D0',
  chrome: '#211F26',
  surface: '#36343B',
  border: '#49454F',
  outline: '#938F99',
  accent: '#D0BCFF',
  onAccent: '#381E72',
  accentSoft: '#4A4458',
  onAccentSoft: '#E8DEF8',
  primaryContainer: '#4F378B',
  onPrimaryContainer: '#EADDFF',
  error: '#F2B8B5',
  ripple: 'rgba(255,255,255,0.12)',
};

/** Material You needs Android 12 (API 31). */
export const supportsDynamicColor = Platform.OS === 'android' && Number(Platform.Version) >= 31;

const SCALE = { small: 0.875, default: 1, large: 1.15 } as const;

function buildTheme(dark: boolean, settings: Settings, siteUrl: string | null): Theme {
  const scale = SCALE[settings.textSize];
  const monochromeEmoji = settings.monochromeEmoji;
  const emojiLinkIcons = settings.emojiLinkIcons;
  if (settings.siteColors && siteUrl && !siteUrl.startsWith('about:')) {
    const ripple = dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.10)';
    return {
      ...siteRoles(siteHues(siteUrl), dark),
      ripple,
      dark,
      dynamic: false,
      site: true,
      scale,
      monochromeEmoji,
      emojiLinkIcons,
    };
  }
  const dynamic = supportsDynamicColor && settings.dynamicColor;
  const roles = dynamic ? (dark ? dynamicDark() : dynamicLight()) : dark ? baselineDark : baselineLight;
  return { ...roles, dark, dynamic, site: false, scale, monochromeEmoji, emojiLinkIcons };
}

type Ctx = {
  theme: Theme;
  /** Apply a settings change that affects colours, cross-fading instead of repainting in place. */
  changeAppearance: (patch: Partial<Pick<Settings, 'theme' | 'dynamicColor' | 'siteColors'>>) => void;
  /**
   * Show the page at `url`: runs `apply`, cross-fading when site colours change the
   * palette. `instant` skips the crossfade (tab slides carry their own transition).
   */
  enterSite: (url: string, apply: () => void, instant?: boolean) => void;
  /** Saved per-site palette seeds, by site root (Lagrange's "palette seed"). */
  siteSeeds: Record<string, string>;
  /** Save (or clear, with null) the palette seed for a site root; recolours with a crossfade. */
  setSiteSeed: (root: string, seed: string | null) => void;
  /** The full theme a page at `url` gets (its site colours, or the current theme). */
  themeFor: (url: string) => Theme;
  /** The colours a page at `url` will get (site colours, or the current theme). */
  previewColors: (
    url: string,
  ) => Pick<Theme, 'bg' | 'fg' | 'muted' | 'accent' | 'onAccent' | 'primaryContainer' | 'onPrimaryContainer'>;
  /**
   * Temporarily paint the system bars another colour (e.g. black behind the image viewer).
   * Overrides stack: the newest wins, and removing it (the returned function) restores
   * the one beneath (split view's, under the viewer's).
   */
  pushBarOverride: (bars: BarOverride) => () => void;
};

const ThemeContext = createContext<Ctx | null>(null);
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

/**
 * Owns the colour scheme and switches it without flicker: snapshot the screen,
 * lay the snapshot on top, swap every colour underneath in one go, then fade
 * the snapshot away. Works for the in-app toggle and for system dark-mode changes.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { settings, update } = useSettings();
  const [system, setSystem] = useState(Appearance.getColorScheme());
  const [siteUrl, setSiteUrl] = useState<string | null>(null);
  const [barStack, setBarStack] = useState<{ id: number; bars: BarOverride }[]>([]);
  const barSeq = useRef(0);
  const pushBarOverride = useCallback((bars: BarOverride) => {
    const id = ++barSeq.current;
    setBarStack((stack) => [...stack, { id, bars }]);
    return () => setBarStack((stack) => stack.filter((entry) => entry.id !== id));
  }, []);
  const barOverride = barStack.length ? barStack[barStack.length - 1].bars : null;
  const [siteSeeds, setSiteSeeds] = useState<Record<string, string>>({});
  useEffect(() => {
    AsyncStorage.getItem(SEEDS_KEY)
      .then((raw) => {
        const map = raw ? JSON.parse(raw) : {};
        setSeedOverrides(map);
        setSiteSeeds(map);
      })
      .catch(() => {});
  }, []);
  const insets = useSafeAreaInsets();
  const siteRef = useRef<string | null>(null);
  const siteColorsRef = useRef(settings.siteColors);
  siteColorsRef.current = settings.siteColors;
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const fadeAfterCommit = useRef(false);
  const busy = useRef(false);
  const snapshotTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const cover = useSharedValue(0);
  const prefRef = useRef(settings.theme);
  prefRef.current = settings.theme;
  const systemRef = useRef(system);
  systemRef.current = system;
  // Bumped with every swap underneath, so the snapshot fades away after every change,
  // even one that leaves the theme as it was (it used to wait for the theme to change,
  // and a no-op left the frozen snapshot on screen for good).
  const [swaps, setSwaps] = useState(0);
  const shotSize = useRef<{ width: number; height: number } | null>(null);
  const sameSize = () => {
    const now = Dimensions.get('window');
    return !!shotSize.current && shotSize.current.width === now.width && shotSize.current.height === now.height;
  };

  // Swap the colours underneath. Runs exactly once per change: when the snapshot
  // is on screen, or (if the snapshot fails or is slow) without the crossfade.
  const reveal = useCallback(
    (covered: boolean) => {
      const apply = pending.current;
      if (!apply) return;
      pending.current = null;
      // A snapshot taken at another size (the screen rotated meanwhile) would show
      // stretched: switch without it.
      if (covered && sameSize()) cover.set(1);
      requestAnimationFrame(() => {
        fadeAfterCommit.current = true;
        apply();
        setSwaps((n) => n + 1);
      });
    },
    [cover],
  );

  const crossfade = useCallback(
    async (apply: () => void) => {
      // view-shot's browser adapter has no html2canvas backend; apply the theme
      // directly on web instead of attempting a capture that can never succeed.
      if (Platform.OS === 'web') {
        apply();
        setSwaps((n) => n + 1);
        return;
      }
      if (busy.current) {
        // A change is already mid-flight: chain this one onto it.
        const previous = pending.current;
        if (previous) pending.current = () => (previous(), apply());
        else apply();
        return;
      }
      busy.current = true;
      pending.current = apply;
      const fallback = setTimeout(() => {
        log.info('theme snapshot slow, switching without crossfade');
        reveal(false);
      }, 400);
      try {
        shotSize.current = Dimensions.get('window');
        const uri = await captureScreen({ format: 'jpg', quality: 0.92, result: 'tmpfile' });
        if (!pending.current) return clearTimeout(fallback); // fallback already applied it
        if (!sameSize()) {
          clearTimeout(fallback);
          return reveal(false); // rotated while capturing: that picture no longer fits
        }
        snapshotTimer.current = fallback;
        setSnapshot(uri.startsWith('file://') ? uri : `file://${uri}`); // reveal(true) on load
      } catch (e) {
        clearTimeout(fallback);
        log.info('theme snapshot failed, switching without crossfade', String(e));
        reveal(false);
      }
    },
    [reveal],
  );

  const onSnapshotLoaded = useCallback(() => {
    clearTimeout(snapshotTimer.current);
    reveal(true);
  }, [reveal]);

  const onSnapshotError = useCallback(() => {
    clearTimeout(snapshotTimer.current);
    log.info('theme snapshot could not be displayed, switching without crossfade');
    reveal(false);
  }, [reveal]);

  const finish = useCallback(() => {
    setSnapshot(null);
    busy.current = false;
  }, []);

  useEffect(() => {
    const sub = Appearance.addChangeListener(({ colorScheme }) => {
      // Android also sends this on other configuration changes (rotation) with the same
      // scheme. Only a real change is a reason to snapshot and crossfade.
      if (colorScheme === systemRef.current) return;
      if (prefRef.current === 'system') crossfade(() => setSystem(colorScheme));
      else setSystem(colorScheme);
    });
    return () => sub.remove();
  }, [crossfade]);

  // Rotation: a snapshot on screen is the old size, stretched. Drop it at once (and
  // apply any change it was covering), never leave it over the new layout.
  useEffect(() => {
    const sub = Dimensions.addEventListener('change', () => {
      if (!busy.current) return;
      clearTimeout(snapshotTimer.current);
      if (pending.current) reveal(false);
      cancelAnimation(cover);
      cover.set(0);
      fadeAfterCommit.current = false;
      finish();
    });
    return () => sub.remove();
  }, [reveal, cover, finish]);

  const dark = settings.theme === 'system' ? system === 'dark' : settings.theme === 'dark';
  // Pages that hash to the same hues share one theme object (no re-render between them).
  const siteKey = siteUrl ? siteHues(siteUrl).key : null; // reflects saved seeds too (siteSeeds state)
  const theme = useMemo(
    () => buildTheme(dark, settings, siteUrl),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dark, settings, siteKey],
  );

  useEffect(() => {
    log.info(
      `theme dark=${theme.dark} materialYou=${theme.dynamic} (setting=${settings.dynamicColor}, ` +
        `supported=${supportsDynamicColor}, android api=${Platform.OS === 'android' ? Platform.Version : 'n/a'})`,
    );
  }, [theme.dark, theme.dynamic, settings.dynamicColor]);

  // The new colours have been committed underneath: reveal them.
  useEffect(() => {
    if (!fadeAfterCommit.current) return;
    fadeAfterCommit.current = false;
    requestAnimationFrame(() => {
      cover.set(
        // Finished or interrupted, the snapshot goes: it must never outlive its fade.
        withTiming(0, { duration: 320, easing: EASE_OUT }, () => scheduleOnRN(finish)),
      );
    });
  }, [swaps, cover, finish]);

  const changeAppearance = useCallback(
    (patch: Partial<Pick<Settings, 'theme' | 'dynamicColor' | 'siteColors'>>) => crossfade(() => update(patch)),
    [crossfade, update],
  );

  const enterSite = useCallback(
    (url: string, apply: () => void, instant?: boolean) => {
      const previous = siteRef.current;
      siteRef.current = url;
      const commit = () => {
        apply();
        setSiteUrl(url);
      };
      // Same hues (or site colours off): nothing to blend, show it straight away.
      const recolour =
        !instant && siteColorsRef.current && previous !== null && siteHues(previous).key !== siteHues(url).key;
      if (recolour) crossfade(commit);
      else commit();
    },
    [crossfade],
  );

  const coverStyle = useAnimatedStyle(() => ({ opacity: cover.get() }));
  const previewColors = useCallback(
    (url: string) => (settings.siteColors && !url.startsWith('about:') ? siteRoles(siteHues(url), theme.dark) : theme),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.siteColors, theme, siteSeeds], // seeds change the result: new identity
  );

  const themeFor = useCallback(
    (url: string): Theme =>
      settings.siteColors && !url.startsWith('about:')
        ? { ...theme, ...siteRoles(siteHues(url), theme.dark), dynamic: false, site: true }
        : theme,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.siteColors, theme, siteSeeds],
  );

  const setSiteSeed = useCallback(
    (root: string, seed: string | null) => {
      const next = { ...siteSeeds };
      if (seed) next[root] = seed;
      else delete next[root];
      AsyncStorage.setItem(SEEDS_KEY, JSON.stringify(next)).catch(() => {});
      const apply = () => {
        setSeedOverrides(next);
        setSiteSeeds(next);
      };
      if (settings.siteColors)
        crossfade(apply); // the page recolours: blend it
      else apply();
    },
    [siteSeeds, settings.siteColors, crossfade],
  );

  const value = useMemo(
    () => ({ theme, changeAppearance, enterSite, pushBarOverride, previewColors, themeFor, siteSeeds, setSiteSeed }),
    [theme, changeAppearance, enterSite, pushBarOverride, previewColors, themeFor, siteSeeds, setSiteSeed],
  );

  // System bars: solid strips in the page colour, drawn above the crossfade snapshot
  // so they're never blank. Site colours are plain hex, so the strips can fade along
  // with the crossfade; Material You colours are native resources and just switch.
  const barColor = barOverride?.color ?? theme.bg;
  const prevBar = useRef(barColor);
  const fadeable = typeof barColor === 'string' && typeof prevBar.current === 'string';
  useEffect(() => {
    prevBar.current = barColor;
  }, [barColor]);
  const barFade =
    !barOverride && fadeable
      ? ({
          transitionProperty: 'backgroundColor',
          transitionDuration: 320,
          transitionTimingFunction: BAR_EASE,
        } as const)
      : null;

  return (
    <ThemeContext.Provider value={value}>
      {/* System bars follow the app's theme, not the phone's. */}
      <StatusBar style={(barOverride?.dark ?? theme.dark) ? 'light' : 'dark'} />
      <NavigationBar style={(barOverride?.dark ?? theme.dark) ? 'light' : 'dark'} />
      {children}
      {snapshot && (
        <Animated.Image
          source={{ uri: snapshot }}
          onLoad={onSnapshotLoaded}
          onError={onSnapshotError}
          fadeDuration={0}
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, coverStyle]}
        />
      )}
      <Animated.View
        pointerEvents="none"
        style={[styles.bar, { top: 0, height: insets.top, backgroundColor: barColor }, barFade]}
      />
      <Animated.View
        pointerEvents="none"
        style={[styles.bar, { bottom: 0, height: insets.bottom, backgroundColor: barColor }, barFade]}
      />
      {/* Landscape: the navigation bar (or a camera cutout) can sit on either side. */}
      {insets.left > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[styles.side, { left: 0, width: insets.left, backgroundColor: barColor }, barFade]}
        />
      )}
      {insets.right > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[styles.side, { right: 0, width: insets.right, backgroundColor: barColor }, barFade]}
        />
      )}
    </ThemeContext.Provider>
  );
}

const BAR_EASE = cubicBezier(0.23, 1, 0.32, 1);
const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0 },
  side: { position: 'absolute', top: 0, bottom: 0 },
});

/** Paint the system bars `color` while the calling component is mounted. */
/** Paint the system bars another colour; `dark` says whether that colour is dark (light icons). */
export type BarOverride = { color: Color; dark: boolean };

export function useBarOverride(color: Color, dark: boolean) {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useBarOverride outside ThemeProvider');
  const { pushBarOverride } = ctx;
  useEffect(() => pushBarOverride({ color, dark }), [color, dark, pushBarOverride]);
}

export function useTheme(): Theme {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme outside ThemeProvider');
  return ctx.theme;
}

export function useThemeFor() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useThemeFor outside ThemeProvider');
  return ctx.themeFor;
}

const SEEDS_KEY = 'joon.site-seeds.v1';

export function useSiteSeeds() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useSiteSeeds outside ThemeProvider');
  return { siteSeeds: ctx.siteSeeds, setSiteSeed: ctx.setSiteSeed };
}

export function usePreviewColors() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('usePreviewColors outside ThemeProvider');
  return ctx.previewColors;
}

export function useEnterSite() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useEnterSite outside ThemeProvider');
  return ctx.enterSite;
}

export function useChangeAppearance() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useChangeAppearance outside ThemeProvider');
  return ctx.changeAppearance;
}
