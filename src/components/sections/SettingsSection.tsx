import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { chooseDownloadFolder, downloadFolderName } from '../../downloads';
import { normalizeUrl } from '../../gemini';
import { defaultScrollLanguages } from '../../protocols/scroll';
import { useSettings, type TextSize, type ThemePref } from '../../settings';
import { displayUrl } from '../../url';
import { supportsDynamicColor, useChangeAppearance, type Theme } from '../../theme';
import type { UpdateInfo } from '../../updates';
import { Segmented, SwitchRow } from '../m3';
import { SectionHeader } from './SectionHeader';
import { FireflyIcon } from '../../feed/FireflyIcon';
import { RETAIN } from '../m3';

/** How Joon looks and where it starts. */
export function SettingsSection({
  t,
  maxHeight,
  onOpenFeed,
  onOpenAbout,
  availableUpdate,
}: {
  t: Theme;
  maxHeight: number;
  onOpenFeed?: () => void;
  onOpenAbout?: () => void;
  availableUpdate?: UpdateInfo | null;
}) {
  const { settings, update } = useSettings();
  const changeAppearance = useChangeAppearance();
  const [home, setHome] = useState(settings.home);
  const [scrollLangs, setScrollLangs] = useState(settings.scrollLanguages);
  const version = Constants.expoConfig?.version;
  const commitHome = () => {
    update({ home: normalizeUrl(home) }); // empty = no home: new tabs show the welcome page
  };
  const commitScrollLangs = () => {
    update({ scrollLanguages: scrollLangs.trim() });
  };

  return (
    <View style={{ maxHeight }}>
      <SectionHeader t={t} title="Settings" />
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.shrink} contentContainerStyle={styles.root}>
        {onOpenFeed && (
          <View style={styles.group}>
            <View style={[styles.feedClip, { backgroundColor: t.surface }]}>
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={onOpenFeed}
                android_ripple={{ color: t.ripple }}
                accessibilityRole="button"
                accessibilityLabel="Open Joonkiri feed"
                style={styles.feedButton}
              >
                <FireflyIcon size={20} color={t.accent} />
                <Text style={[styles.feedTitle, { color: t.fg }]}>Joonkiri</Text>
                <Ionicons name="chevron-forward" size={18} color={t.muted} />
              </Pressable>
            </View>
          </View>
        )}
        <Group t={t} label="Theme">
          <Segmented<ThemePref>
            t={t}
            value={settings.theme}
            onChange={(theme) => changeAppearance({ theme })}
            options={[
              ['system', 'Auto'],
              ['light', 'Light'],
              ['dark', 'Dark'],
            ]}
          />
        </Group>

        <SwitchRow
          t={t}
          label="Site colours"
          detail="Each capsule gets its own colours"
          value={settings.siteColors}
          onChange={(siteColors) => changeAppearance({ siteColors })}
        />

        <SwitchRow
          t={t}
          label="Material You"
          detail={
            !supportsDynamicColor
              ? 'Needs Android 12 or newer'
              : settings.siteColors
                ? 'Off while site colours are on'
                : 'Colours from your wallpaper'
          }
          value={supportsDynamicColor && settings.dynamicColor}
          disabled={!supportsDynamicColor || settings.siteColors}
          onChange={(dynamicColor) => changeAppearance({ dynamicColor })}
        />

        <Group t={t} label="Text size">
          <Segmented<TextSize>
            t={t}
            value={settings.textSize}
            onChange={(textSize) => update({ textSize })}
            options={[
              ['small', 'Small'],
              ['default', 'Default'],
              ['large', 'Large'],
            ]}
          />
        </Group>

        <SwitchRow
          t={t}
          label="Monochrome emoji"
          detail="Use outlined emojis"
          value={settings.monochromeEmoji}
          onChange={(monochromeEmoji) => update({ monochromeEmoji })}
        />

        <SwitchRow
          t={t}
          label="Emoji link icons"
          detail="Use a leading emoji as the link icon"
          value={settings.emojiLinkIcons}
          onChange={(emojiLinkIcons) => update({ emojiLinkIcons })}
        />

        <Group t={t} label="Search engine">
          <SearchEngines t={t} />
        </Group>

        <Group t={t} label="Home capsule">
          <TextInput
            disableFullscreenUI
            style={[styles.field, { color: t.fg, backgroundColor: t.surface }]}
            value={home}
            onChangeText={setHome}
            onEndEditing={commitHome}
            onSubmitEditing={commitHome}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
            placeholder="Not set"
            placeholderTextColor={t.muted}
          />
        </Group>

        <SwitchRow
          t={t}
          label="Open home in new tabs"
          detail={settings.home ? 'Instead of the empty page' : 'Set a home capsule first'}
          value={!!settings.home && settings.newTabHome}
          disabled={!settings.home}
          onChange={(newTabHome) => update({ newTabHome })}
        />

        <SwitchRow
          t={t}
          label="Auto-load media"
          detail="Load images, audio and video in view"
          value={settings.autoLoadMedia}
          onChange={(autoLoadMedia) => update({ autoLoadMedia })}
        />

        <SwitchRow
          t={t}
          label="Inline media"
          detail="Render media as part of the page, no card header"
          value={settings.inlineMedia}
          disabled={!settings.autoLoadMedia}
          onChange={(inlineMedia) => update({ inlineMedia })}
        />

        <SwitchRow
          t={t}
          label="Swipe page to switch tabs"
          detail="Swipe the navigator to switch tabs anytime"
          value={settings.pageSwipes}
          onChange={(pageSwipes) => update({ pageSwipes })}
        />

        <Group t={t} label="Scroll languages">
          <TextInput
            disableFullscreenUI
            style={[styles.field, { color: t.fg, backgroundColor: t.surface }]}
            value={scrollLangs}
            onChangeText={setScrollLangs}
            onEndEditing={commitScrollLangs}
            onSubmitEditing={commitScrollLangs}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            placeholder={defaultScrollLanguages()}
            placeholderTextColor={t.muted}
          />
        </Group>

        <Group t={t} label="Downloads">
          <DownloadFolder t={t} />
        </Group>

        {onOpenAbout && (
          <View style={[styles.group, styles.aboutGroup]}>
            <View style={[styles.feedClip, { backgroundColor: t.surface }]}>
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={onOpenAbout}
                android_ripple={{ color: t.ripple }}
                accessibilityRole="button"
                accessibilityLabel={availableUpdate ? `About Joon, update ${availableUpdate.version} available` : 'About Joon'}
                style={styles.feedButton}
              >
                <Ionicons name="information-circle-outline" size={20} color={t.accent} />
                <View style={styles.aboutLabelRow}>
                  <Text style={[styles.aboutTitle, { color: t.fg }]}>About</Text>
                  {availableUpdate && <View style={[styles.updateDot, { backgroundColor: t.accent }]} />}
                </View>
                {version && <Text style={[styles.aboutVersion, { color: t.muted }]}>{version}</Text>}
                <Ionicons name="chevron-forward" size={18} color={t.muted} />
              </Pressable>
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

/** Where downloads are saved: picked on the first download, changeable here. */
function DownloadFolder({ t }: { t: Theme }) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    downloadFolderName().then(setName);
  }, []);
  const change = async () => {
    const picked = await chooseDownloadFolder();
    if (picked) setName(picked);
  };
  return (
    <View style={[styles.engines, { borderColor: t.border }]}>
      <Pressable
        pressRetentionOffset={RETAIN}
        onPress={change}
        android_ripple={{ color: t.ripple }}
        accessibilityRole="button"
        accessibilityLabel={`Downloads folder: ${name ?? 'not chosen'}. Change`}
        style={[styles.engine, styles.engineMain, { paddingRight: 16 }]}
      >
        <Ionicons name="folder-outline" size={20} color={t.muted} />
        <Text numberOfLines={1} style={[styles.flex, { color: name ? t.fg : t.muted, fontSize: 15 }]}>
          {name ?? 'Asked on first download'}
        </Text>
        <Text style={{ color: t.accent, fontSize: 14, fontWeight: '500' }}>Change</Text>
      </Pressable>
    </View>
  );
}

/** Pick the engine the address bar searches with; add or remove engines. */
function SearchEngines({ t }: { t: Theme }) {
  const { settings, update } = useSettings();
  const [draft, setDraft] = useState('');
  const engines = settings.searchEngines;

  const add = () => {
    const url = normalizeUrl(draft);
    if (!url.startsWith('gemini://')) return;
    if (!engines.includes(url)) update({ searchEngines: [...engines, url] });
    setDraft('');
  };
  const remove = (url: string) => {
    const rest = engines.filter((e) => e !== url);
    update({ searchEngines: rest, searchEngine: settings.searchEngine === url ? rest[0] : settings.searchEngine });
  };

  return (
    <View style={[styles.engines, { borderColor: t.border }]}>
      {engines.map((url, i) => {
        const selected = url === settings.searchEngine;
        const { host, path } = displayUrl(url);
        return (
          <View
            key={url}
            style={[styles.engine, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}
          >
            <Pressable
              pressRetentionOffset={RETAIN}
              onPress={() => update({ searchEngine: url })}
              android_ripple={{ color: t.ripple }}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={styles.engineMain}
            >
              <View style={[styles.radio, { borderColor: selected ? t.accent : t.outline }]}>
                {selected && <View style={[styles.radioDot, { backgroundColor: t.accent }]} />}
              </View>
              <Text numberOfLines={1} style={[styles.flex, { color: t.fg, fontSize: 15 }]}>
                <Text style={{ fontWeight: '500' }}>{host}</Text>
                <Text style={{ color: t.muted }}>{path}</Text>
              </Text>
            </Pressable>
            {engines.length > 1 && (
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={() => remove(url)}
                hitSlop={8}
                android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
                accessibilityLabel={`Remove ${host}`}
                style={styles.engineRemove}
              >
                <Ionicons name="close" size={18} color={t.muted} />
              </Pressable>
            )}
          </View>
        );
      })}
      <View style={[styles.engine, styles.addRow, { borderTopColor: t.border }]}>
        <TextInput
          disableFullscreenUI
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={add}
          placeholder="Add: gemini://…/search"
          placeholderTextColor={t.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="done"
          style={[styles.flex, styles.addField, { color: t.fg }]}
        />
        <Pressable
          pressRetentionOffset={RETAIN}
          onPress={add}
          disabled={!draft.trim()}
          hitSlop={8}
          android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
          accessibilityLabel="Add search engine"
          style={[styles.engineRemove, !draft.trim() && { opacity: 0.38 }]}
        >
          <Ionicons name="add" size={22} color={t.accent} />
        </Pressable>
      </View>
    </View>
  );
}

function Group({ t, label, children }: { t: Theme; label: string; children: React.ReactNode }) {
  return (
    <View style={styles.group}>
      <Text style={[styles.label, { color: t.muted }]}>{label}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  aboutGroup: { paddingTop: 12 },
  aboutLabelRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  aboutTitle: { fontSize: 15, fontWeight: '500' },
  updateDot: { width: 7, height: 7, borderRadius: 3.5 },
  aboutVersion: { fontSize: 13 },
  root: { paddingBottom: 14 },
  feedClip: { borderRadius: 16, overflow: 'hidden' },
  feedButton: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, height: 48 },
  feedTitle: { flex: 1, fontSize: 15, fontWeight: '500' },
  shrink: { flexShrink: 1 }, // lets the list scroll inside the section's maxHeight
  group: { paddingHorizontal: 20, paddingVertical: 6, gap: 8 },
  label: { fontSize: 12, fontWeight: '500', letterSpacing: 0.4 },
  field: { height: 48, borderRadius: 12, paddingHorizontal: 14, fontSize: 15 },
  flex: { flex: 1 },
  engines: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  engine: { flexDirection: 'row', alignItems: 'center', paddingRight: 6 },
  engineMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingLeft: 14,
    paddingRight: 8,
    height: 48,
  },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  engineRemove: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  addRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingLeft: 14 },
  addField: { height: 48, fontSize: 15 },
});
