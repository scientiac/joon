import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
export type TextSize = 'small' | 'default' | 'large';

export type Settings = {
  home: string;
  theme: ThemePref;
  textSize: TextSize;
  dynamicColor: boolean; // Material You (Android 12+)
  siteColors: boolean; // colour each capsule by its first letter
  monochromeEmoji: boolean; // render emojis on pages with Google's monochrome Noto Emoji
  emojiLinkIcons: boolean; // use a leading emoji as the link icon instead of repeating it
  newTabHome: boolean; // new tabs open the home capsule instead of the empty page
  autoLoadMedia: boolean; // load image, audio and video cards automatically as they come into view
  inlineMedia: boolean; // render media inline like part of the page, no card header
  pageSwipes: boolean; // allow page swipes to switch tabs; navigator swipes always work
  scrollLanguages: string; // comma-separated BCP-47 tags for Scroll (empty = device locale)
  searchEngines: string[]; // gemini:// URLs that take the query after "?"
  searchEngine: string; // the one in use
  engineDefaults: number; // which default search engines this install has been given (see migrate)
};

const KENNEDY = 'gemini://kennedy.gemi.dev/search';
const MYSH = 'gemini://gemini-search.mysh.dev/search';

export const DEFAULTS: Settings = {
  home: '', // none until the user sets one: new tabs show the welcome page
  theme: 'system',
  textSize: 'default',
  dynamicColor: true,
  siteColors: true,
  monochromeEmoji: true,
  emojiLinkIcons: true,
  newTabHome: false,
  autoLoadMedia: false,
  inlineMedia: false,
  pageSwipes: true,
  scrollLanguages: '',
  searchEngines: [KENNEDY, MYSH],
  searchEngine: KENNEDY,
  engineDefaults: 2,
};

/**
 * Saved settings from older versions. Kennedy became the default search engine in
 * defaults version 2: existing installs get it added and selected once (unless they'd
 * already picked an engine of their own); after that, their choice stands.
 */
function migrate(saved: Partial<Settings>): Partial<Settings> {
  if ((saved.engineDefaults ?? 1) >= 2) return saved;
  const engines = saved.searchEngines ?? [MYSH];
  return {
    ...saved,
    searchEngines: engines.includes(KENNEDY) ? engines : [KENNEDY, ...engines],
    searchEngine: !saved.searchEngine || saved.searchEngine === MYSH ? KENNEDY : saved.searchEngine,
    engineDefaults: 2,
  };
}

const KEY = 'joon.settings.v1';

type Ctx = { settings: Settings; loaded: boolean; update: (patch: Partial<Settings>) => void };
const SettingsContext = createContext<Ctx | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => raw && setSettings({ ...DEFAULTS, ...migrate(JSON.parse(raw)) }))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const update = useCallback(
    (patch: Partial<Settings>) =>
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
        return next;
      }),
    [],
  );

  const value = useMemo(() => ({ settings, loaded, update }), [settings, loaded, update]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings outside SettingsProvider');
  return ctx;
}
