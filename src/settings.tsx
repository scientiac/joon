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
  newTabHome: boolean; // new tabs open the home capsule instead of the empty page
  selectHint: boolean; // show the "Text selection" toast when entering select mode
  searchEngines: string[]; // gemini:// URLs that take the query after "?"
  searchEngine: string; // the one in use
};

export const DEFAULTS: Settings = {
  home: '', // none until the user sets one: new tabs show the welcome page
  theme: 'system',
  textSize: 'default',
  dynamicColor: true,
  siteColors: false,
  newTabHome: false,
  selectHint: true,
  searchEngines: ['gemini://gemini-search.mysh.dev/search'],
  searchEngine: 'gemini://gemini-search.mysh.dev/search',
};

const KEY = 'joon.settings.v1';

type Ctx = { settings: Settings; loaded: boolean; update: (patch: Partial<Settings>) => void };
const SettingsContext = createContext<Ctx | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => raw && setSettings({ ...DEFAULTS, ...JSON.parse(raw) }))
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
