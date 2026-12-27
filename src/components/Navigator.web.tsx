import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Animated, { FadeInUp, FadeOutDown, ReduceMotion, useAnimatedReaction, useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { NavigatorProps } from './Navigator';
import { HistorySection } from './sections/HistorySection';
import { IdentitiesSection } from './sections/IdentitiesSection';
import { FindSection } from './sections/FindSection';
import { InputSection } from './sections/InputSection';
import { TabsSection } from './sections/TabsSection';
import { TrustSection } from './sections/TrustSection';
import { SettingsSection } from './sections/SettingsSection';
import { TitanSection } from './sections/TitanSection';
import { MisfinSection } from './sections/MisfinSection';
import { displayUrl, parse } from '../url';
import { siteRoot } from '../siteColors';
import { toastDuration, type Toast } from './Toast';
import { SchemeIcon } from './m3';

export type { Section, SiteHome } from './Navigator';
export type { Toast } from './Toast';
export const COLLAPSED = 56;
export const PHASE_MS = 210;

const SPRING = { duration: 300, dampingRatio: 1.08, reduceMotion: ReduceMotion.System };
const buttonStyle = { cursor: 'pointer', userSelect: 'none' } as const;

/** The browser dock keeps the mobile navigator's shape and timing with web hit targets. */
export const Navigator = memo(function Navigator(p: NavigatorProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const dockWidth = Math.min(560, screenWidth - 24);
  // Switch to the stacked toolbar before the address and its controls start
  // competing for space; browser zoom can make a physically wide window narrow in CSS px.
  const narrow = dockWidth < 560;
  const rowHeight = narrow ? 108 : COLLAPSED;
  const closedControlsWidth = 86;
  const closedPillInset = 16;
  const closedPillGap = Math.max(8, Math.min(48, screenWidth - 24 - COLLAPSED - closedControlsWidth - closedPillInset - 120));
  const pillMaxWidth = Math.max(48, Math.min(220, screenWidth - 24 - COLLAPSED - closedControlsWidth - closedPillInset - closedPillGap - 2));
  const pillTextMaxWidth = Math.max(0, pillMaxWidth - 56);
  const maxSection = Math.max(120, screenHeight - p.bottom - rowHeight - 16);
  const [address, setAddress] = useState(p.url.startsWith('about:') ? '' : p.url);
  const [expandedToast, setExpandedToast] = useState(false);
  const [pillVisible, setPillVisible] = useState(false);
  const [measured, setMeasured] = useState<{ section: NavigatorProps['section']; height: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openV = useSharedValue(0);
  const sectionH = useSharedValue(0);
  const pillW = useSharedValue(0);
  const pillExtra = useSharedValue(0);
  const hasHome = useSharedValue(!!p.siteHome && !p.selecting ? 1 : 0);
  const hasOffer = useSharedValue(!!p.streamOffer && !p.selecting ? 1 : 0);
  const sectionOpen = p.open && p.section !== 'none';
  const editing = p.open && p.section === 'history';

  useEffect(() => setAddress(p.url.startsWith('about:') ? '' : p.url), [p.url, editing]);
  useEffect(() => {
    hasHome.set(!!p.siteHome && !p.selecting ? 1 : 0);
    hasOffer.set(!!p.streamOffer && !p.selecting ? 1 : 0);
  }, [p.siteHome?.url, p.selecting, p.streamOffer?.label, hasHome, hasOffer]);
  useEffect(() => {
    if (p.open) openV.set(withSpring(1, SPRING));
    else {
      const hadSection = sectionH.get() > 1;
      sectionH.set(withSpring(0, SPRING));
      openV.set(withDelay(hadSection ? PHASE_MS : 0, withSpring(0, SPRING)));
    }
  }, [p.open, openV, sectionH]);
  useEffect(() => {
    if (!sectionOpen) {
      sectionH.set(withSpring(0, SPRING));
      setMeasured(null);
      return;
    }
    if (measured?.section === p.section) sectionH.set(withDelay(PHASE_MS, withSpring(Math.min(measured.height, maxSection), SPRING)));
  }, [sectionOpen, p.section, measured, maxSection, sectionH]);
  useAnimatedReaction(
    () => {
      if (openV.get() > 0.98) return 0;
      if (hasOffer.get()) return pillW.get() + closedPillGap + 2;
      return hasHome.get() && p.atEnd.get() > 0.5 ? pillW.get() + closedPillGap + 2 : 0;
    },
    (target, previous) => {
      if (target !== previous) pillExtra.set(withSpring(target, SPRING));
    },
  );
  useAnimatedReaction(
    () => hasOffer.get() > 0.5 || (hasHome.get() > 0.5 && p.atEnd.get() > 0.5),
    (visible, previous) => {
      if (visible !== previous) scheduleOnRN(setPillVisible, visible);
    },
  );
  const dockStyle = useAnimatedStyle(() => {
    const extra = pillExtra.get();
    return {
      width: COLLAPSED + openV.get() * (dockWidth - COLLAPSED) + (1 - openV.get()) * (closedControlsWidth + extra + (extra > 4 ? closedPillInset : 0)),
      height: COLLAPSED + openV.get() * (rowHeight - COLLAPSED) + sectionH.get(),
    };
  }, [dockWidth, rowHeight, closedPillGap]);
  const rowWidthStyle = useAnimatedStyle(() => {
    const extra = pillExtra.get();
    return {
      width: COLLAPSED + openV.get() * (dockWidth - COLLAPSED) + (1 - openV.get()) * (closedControlsWidth + extra + (extra > 4 ? closedPillInset : 0)),
    };
  }, [dockWidth, closedPillGap]);
  const pillStyle = useAnimatedStyle(() => ({ opacity: openV.get() < 0.1 && pillExtra.get() > 4 ? 1 : 0 }));

  useEffect(() => {
    setExpandedToast(false);
  }, [p.toast?.id]);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (p.toast && !expandedToast) timer.current = setTimeout(p.onToastDismiss, toastDuration(p.toast));
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [expandedToast, p.toast?.id, p.onToastDismiss]);

  // Close on an outside click but let that same click reach the page underneath.
  useEffect(() => {
    if (!p.open) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('#joon-navigator')) return;
      if (target?.closest?.('input,textarea,[contenteditable="true"]')) return;
      p.onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || p.selecting) return;
      event.preventDefault();
      if (expandedToast) setExpandedToast(false);
      else p.onClose();
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('keydown', onKey); };
  }, [p.open, p.selecting, p.onClose, expandedToast]);

  const showSection = (section: NavigatorProps['section']) => {
    p.onOpen();
    p.onSection(section);
  };
  const goAddress = () => p.onSubmit(address);
  const { host, path } = displayUrl(p.url);
  const scheme = parse(p.url).scheme;
  const control = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, active = false, disabled = false) => (
    <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
      style={[styles.control, buttonStyle, { backgroundColor: active ? p.t.accentSoft : 'transparent', opacity: disabled ? 0.4 : 1 }]}>
      <Ionicons name={icon} size={20} color={active ? p.t.onAccentSoft : p.t.fg} />
    </Pressable>
  );
  const addressField = <View style={[styles.address, { backgroundColor: p.t.surface, borderColor: editing ? p.t.accent : 'transparent' }]}>
    {editing ? <>
      <TextInput autoFocus value={address} onChangeText={setAddress} onSubmitEditing={goAddress} placeholder="Search or enter address" placeholderTextColor={p.t.muted} autoCapitalize="none" autoCorrect={false} style={[styles.input, { color: p.t.fg }]} />
      {control('arrow-forward', 'Go', goAddress)}
    </> : <>
      <Pressable accessibilityRole="button" accessibilityLabel={`Address ${p.url}. Edit`} onPress={() => showSection('history')} style={[styles.addressText, buttonStyle]}>
        <Text numberOfLines={1} style={{ color: p.t.fg, flex: 1 }}>{p.url.startsWith('about:') ? <Text style={{ color: p.t.muted }}>Search or enter address</Text> : <><Text style={{ color: p.t.muted }}>{scheme}://</Text><Text style={{ fontWeight: '600' }}>{host}</Text><Text style={{ color: p.t.muted }}>{path}</Text></>}</Text>
        {p.loading && <ActivityIndicator size="small" color={p.t.accent} />}
      </Pressable>
      {!narrow && p.loading && control('close', 'Stop loading', p.onStop)}
      {!narrow && control('arrow-forward', 'Forward', p.onForward, false, !p.canForward)}
      {!narrow && control('copy-outline', `${p.tabs.length} tabs`, () => showSection('tabs'), p.section === 'tabs')}
      {!narrow && control('home-outline', 'Home', p.onHome, false, p.atHome)}
    </>}
  </View>;
  const homePill = p.siteHome && !p.selecting ? <Pressable onLayout={(event) => pillW.set(event.nativeEvent.layout.width)} accessibilityRole="button" accessibilityLabel={p.siteHome.current ? `Scroll to top of ${p.siteHome.label}` : `Go to ${p.siteHome.label} home`} onPress={() => p.onSiteHome(p.siteHome!.url)} onLongPress={(event) => p.onSiteHomeMenu(p.siteHome!.url, p.siteHome!.label, { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY })} {...({ onContextMenu: (event: MouseEvent) => { event.preventDefault(); p.onSiteHomeMenu(p.siteHome!.url, p.siteHome!.label, { x: event.pageX, y: event.pageY }); } } as any)} style={[styles.homePill, { maxWidth: pillMaxWidth }, buttonStyle, { backgroundColor: p.t.surface }]}>
    <SchemeIcon url={p.siteHome.url} size={16} color={p.t.accent} /><Text numberOfLines={1} style={[styles.homeText, { maxWidth: pillTextMaxWidth, color: p.t.fg }]}>{p.siteHome.label}</Text>
  </Pressable> : null;
  const streamPill = p.streamOffer && !p.selecting ? <Pressable onLayout={(event) => pillW.set(event.nativeEvent.layout.width)} onPress={p.streamOffer.onPress} style={[styles.homePill, styles.streamPill, { maxWidth: pillMaxWidth }, buttonStyle, { backgroundColor: p.t.accentSoft }]}><Ionicons name="radio-outline" size={16} color={p.t.onAccentSoft} /><Text numberOfLines={1} style={[styles.homeText, { maxWidth: pillTextMaxWidth, color: p.t.onAccentSoft }]}>{p.streamOffer.label}</Text></Pressable> : null;
  const panelStyle = [styles.panel, { backgroundColor: p.t.chrome, maxHeight: maxSection, width: dockWidth }];

  return <Animated.View nativeID="joon-navigator" style={[styles.dock, { bottom: p.bottom, backgroundColor: p.t.chrome }, dockStyle]}>
    <Animated.View style={[styles.row, rowWidthStyle, { height: p.open ? rowHeight : COLLAPSED, backgroundColor: p.t.chrome }, p.open && narrow && styles.narrowRow]}>
      {!p.open ? <>
        <Animated.View style={[styles.closedPillSlot, pillStyle]} pointerEvents={pillVisible ? 'box-none' : 'none'}>{p.streamOffer ? streamPill : homePill}</Animated.View>
        <View style={styles.closedControls}>
          {control('arrow-back', 'Back', p.onBack, false, !p.canBack)}
          {control('arrow-forward', 'Forward', p.onForward, false, !p.canForward)}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={p.loading ? 'Stop loading' : 'Open navigator'} onPress={p.loading ? p.onStop : p.onOpen} style={[styles.circle, buttonStyle]}>
          {p.loading ? <View style={styles.loadingMark}><ActivityIndicator size="small" style={styles.loadingSpinner} color={p.t.accent} /><View pointerEvents="none" style={styles.loadingCrossCenter}><Text style={[styles.loadingCrossText, { color: p.t.accent }]}>×</Text></View></View> : <Ionicons name="compass-outline" size={26} color={p.t.accent} />}
        </Pressable>
      </> : narrow ? <>
        <View style={styles.narrowTop}>
          {control(p.identity ? 'person' : 'person-outline', 'Identities', () => showSection('identities'), p.section === 'identities')}
          <View style={styles.narrowAddress}>{addressField}</View>
          {control('settings-outline', 'Settings', () => showSection('settings'), p.section === 'settings')}
        </View>
        <View style={styles.narrowBottom}>
          {control('arrow-back', 'Back', p.onBack, false, !p.canBack)}
          <View style={styles.spacer} />
          {control('arrow-forward', 'Forward', p.onForward, false, !p.canForward)}
          {control('copy-outline', `${p.tabs.length} tabs`, () => showSection('tabs'), p.section === 'tabs')}
          {p.loading && control('close', 'Stop loading', p.onStop)}
          {control('home-outline', 'Home', p.onHome, false, p.atHome)}
        </View>
      </> : <View style={styles.wideRow}>
        {control(p.identity ? 'person' : 'person-outline', 'Identities', () => showSection('identities'), p.section === 'identities')}
        {control('arrow-back', 'Back', p.onBack, false, !p.canBack)}
        {addressField}
        {control('settings-outline', 'Settings', () => showSection('settings'), p.section === 'settings')}
      </View>}
    </Animated.View>

    {sectionOpen && <Animated.View key={p.section} entering={FadeInUp.duration(200)} exiting={FadeOutDown.duration(160)} nativeID="joon-navigator-panel" style={panelStyle} onLayout={(event) => setMeasured({ section: p.section, height: event.nativeEvent.layout.height })}>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.panelScroll} contentContainerStyle={styles.panelContent}>
        {p.section === 'history' && <HistorySection t={p.t} items={p.history} query={address} current={p.url} maxHeight={maxSection} onPick={p.onNavigate} engine={p.searchEngine} onGo={p.onSubmit} bookmarks={p.bookmarks} bookmarked={p.bookmarked} onToggleBookmark={p.onToggleBookmark} onRemoveBookmark={p.onRemoveBookmark} onFind={() => showSection('find')} onAddToFeed={p.onAddToFeed} onNewTab={p.onNewTab} onClear={p.onClearHistory} isStream={p.isStream} reloadInterval={p.reloadInterval} onCycleReload={p.onCycleReload} />}
        {p.section === 'settings' && <SettingsSection t={p.t} maxHeight={maxSection} onOpenFeed={p.onOpenFeed} />}
        {p.section === 'tabs' && <TabsSection t={p.t} tabs={p.tabs} activeId={p.activeTab} maxHeight={maxSection} onSelect={p.onSelectTab} onClose={p.onCloseTab} canSplit={p.canSplit} splitId={p.splitId} onSplit={p.onSplitTab} onNew={p.onNewTab} />}
        {p.section === 'find' && <FindSection t={p.t} query={p.find.query} onQuery={p.onFindQuery} count={p.find.count} index={p.find.index} onPrev={() => p.onFindStep(-1)} onNext={() => p.onFindStep(1)} />}
        {p.section === 'trust' && p.certWarning && <TrustSection t={p.t} warning={p.certWarning} maxHeight={maxSection} onTrust={p.onTrust} onCancel={p.onClose} />}
        {p.section === 'input' && p.input && <InputSection key={siteRoot(p.input.url)} t={p.t} request={p.input} maxHeight={maxSection} draft={p.inputDraft} onDraftChange={p.onInputDraftChange} onSubmit={p.onAnswer} pinned={p.pinnedInput} onTogglePin={p.onTogglePinInput} onFocusChange={p.onInputFocusChange} sending={p.inputSending} />}
        {p.section === 'titan' && p.titanTarget && p.titanDraft && <TitanSection key={p.titanTarget.url} t={p.t} target={p.titanTarget} draft={p.titanDraft} identity={p.titanIdentity} savedToken={p.titanSavedToken} loadingExisting={p.titanLoadingExisting} prefetchError={p.titanPrefetchError} sending={p.titanSending} maxHeight={maxSection} onDraftChange={p.onTitanDraftChange} onSaveSiteToken={p.onTitanSaveSiteToken} onUpload={p.onTitanUpload} onCancel={p.onClose} />}
        {p.section === 'misfin' && p.misfinTarget && <MisfinSection t={p.t} recipient={p.misfinTarget.recipient} message={p.misfinTarget.message} identities={p.misfinIdentities} sending={p.misfinSending} maxHeight={maxSection} onSend={p.onMisfinSend} onOpenIdentities={p.onMisfinIdentities} />}
        {p.section === 'identities' && <IdentitiesSection t={p.t} url={p.certRequest?.url ?? p.url} request={p.certRequest} maxHeight={maxSection} onChanged={p.onIdentityChanged} />}
      </ScrollView>
    </Animated.View>}

    {!!p.toast && <View style={[styles.toast, { backgroundColor: p.t.chrome, bottom: COLLAPSED + 10, width: Math.min(460, screenWidth - 32) }]}>
      <Pressable onPress={() => setExpandedToast((value) => !value)} style={[styles.toastMain, buttonStyle]}>
        <Ionicons name={p.toast.icon ?? 'alert-circle-outline'} size={20} color={p.toast.kind === 'error' || !p.toast.kind ? p.t.error : p.t.accent} />
        <View style={styles.spacer}><Text style={{ color: p.t.fg, fontWeight: '500' }}>{p.toast.title}</Text>{!!p.toast.detail && <Text numberOfLines={expandedToast ? 8 : 1} style={{ color: p.t.muted }}>{expandedToast ? (p.toast.full ?? p.toast.detail) : p.toast.detail}</Text>}</View>
        {p.toast.retry && <Text onPress={p.onToastRetry} style={{ color: p.t.accent, padding: 8 }}>Retry</Text>}
        <Text onPress={p.onToastDismiss} style={{ color: p.t.muted, padding: 8 }}>×</Text>
      </Pressable>
      {!expandedToast && p.toast.action && <Text onPress={p.toast.action.onPress} style={{ color: p.t.accent, padding: 8, textAlign: 'right' }}>{p.toast.action.label}</Text>}
    </View>}
  </Animated.View>;
});

const styles = StyleSheet.create({
  dock: { position: 'absolute', zIndex: 1000, right: 12, overflow: 'hidden', borderRadius: 28, alignItems: 'flex-end', flexDirection: 'column-reverse', boxShadow: '0 8px 28px rgba(0,0,0,0.25)' as any },
  row: { padding: 6, justifyContent: 'flex-end', overflow: 'hidden', flexDirection: 'row', alignItems: 'center' },
  wideRow: { height: 44, width: '100%', minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
  narrowRow: { justifyContent: 'center', gap: 2, flexDirection: 'column' },
  narrowTop: { height: 48, width: '100%', flexDirection: 'row', alignItems: 'center', gap: 3 },
  narrowBottom: { height: 48, width: '100%', flexDirection: 'row', alignItems: 'center', gap: 3 },
  narrowAddress: { flex: 1, minWidth: 0 },
  circle: { width: COLLAPSED - 12, height: COLLAPSED - 12, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  loadingMark: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  loadingSpinner: { position: 'absolute', left: 0, top: 0, width: 26, height: 26 },
  loadingCrossCenter: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  loadingCrossText: { width: 18, height: 18, fontSize: 17, lineHeight: 18, textAlign: 'center', fontWeight: '500' },
  closedPillSlot: { position: 'absolute', left: 16, top: 8, flexShrink: 0, maxWidth: 240 },
  closedControls: { width: 84, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 0, marginRight: 2 },
  control: { width: 42, height: 42, flexShrink: 0, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  address: { flex: 1, minWidth: 0, height: 44, borderWidth: 2, borderRadius: 24, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 1 },
  addressText: { minWidth: 0, flex: 1, height: 38, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 6 },
  input: { flex: 1, minWidth: 20, height: 38, paddingHorizontal: 10, outlineStyle: 'none' as any, fontSize: 15 },
  homePill: { minWidth: 56, maxWidth: 220, height: 40, flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, borderRadius: 22 },
  streamPill: { maxWidth: 220, paddingHorizontal: 16 },
  homeText: { maxWidth: 170, fontSize: 14, fontWeight: '500' },
  panel: { width: '100%', flexShrink: 0, borderTopLeftRadius: 22, borderTopRightRadius: 22, overflow: 'hidden' },
  panelScroll: { flexShrink: 1 },
  panelContent: { paddingVertical: 8 },
  toast: { position: 'absolute', right: 0, borderRadius: 20, overflow: 'hidden', boxShadow: '0 8px 28px rgba(0,0,0,0.25)' as any },
  toastMain: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 14, paddingRight: 6 },
  spacer: { flex: 1 },
});
