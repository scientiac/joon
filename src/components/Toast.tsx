import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Theme } from '../theme';
import { RETAIN } from './m3';

/** A problem the page can't fix, shown as a toast growing out of the navigator. */
export type Toast = {
  id: number;
  title: string;
  detail?: string;
  full?: string; // the complete error, shown when the toast is expanded
  retry: boolean;
  kind?: 'error' | 'info' | 'offer'; // info: a passing note; offer: a choice to make (e.g. open a stream)
  action?: { label: string; onPress: () => void }; // e.g. "Don't show again" (also dismisses)
  icon?: keyof typeof Ionicons.glyphMap;
};

export const TOAST_H = 64;
export const INFO_MS = 3000;
export const ERROR_MS = 7000;
export const OFFER_MS = 10000;

/** How long a toast stays before fading by itself (not while it's expanded). */
export const toastDuration = (toast: Toast) =>
  toast.kind === 'info' ? INFO_MS : toast.kind === 'offer' ? OFFER_MS : ERROR_MS;

/**
 * Toast content. Collapsed: one line (title + short detail) with Retry and ✕.
 * Tapping it expands in place to the full error (selectable), with Copy, Retry and
 * Dismiss. It fades by itself after toastDuration(), never while expanded. Laid out at full width; the navigator
 * animates the frame around it.
 */
export function ToastCard({
  t,
  toast,
  width,
  expanded,
  onToggle,
  onRetry,
  onDismiss,
  onHeight,
}: {
  t: Theme;
  toast: Toast;
  width: number;
  expanded: boolean;
  onToggle: () => void;
  onRetry: () => void;
  onDismiss: () => void;
  onHeight: (h: number) => void;
}) {
  const info = toast.kind === 'info' || toast.kind === 'offer'; // not a problem: no details to expand
  const full = toast.full && toast.full !== toast.detail ? toast.full : (toast.detail ?? '');
  return (
    <View style={{ width }} onLayout={(e) => onHeight(e.nativeEvent.layout.height)}>
      <View style={styles.header}>
        <Pressable
          pressRetentionOffset={RETAIN}
          onPress={info ? onDismiss : onToggle}
          android_ripple={{ color: t.ripple }}
          accessibilityRole="button"
          accessibilityLabel={info ? toast.title : `${toast.title}. ${expanded ? 'Hide details' : 'Show details'}`}
          accessibilityState={{ expanded }}
          style={styles.main}
        >
          <View style={[styles.icon, { backgroundColor: t.surface }]}>
            <Ionicons
              name={toast.icon ?? (info ? 'information-circle-outline' : 'cloud-offline-outline')}
              size={18}
              color={info ? t.accent : t.error}
            />
          </View>
          <View style={styles.flex}>
            <Text numberOfLines={expanded ? 3 : 1} style={[styles.title, { color: t.fg }]}>
              {toast.title}
            </Text>
            {!expanded && !!toast.detail && (
              <Text numberOfLines={1} style={[styles.detail, { color: t.muted }]}>
                {toast.detail}
              </Text>
            )}
          </View>
        </Pressable>
        {!expanded && toast.retry && <TextButton t={t} label="Retry" onPress={onRetry} />}
        <Pressable
          pressRetentionOffset={RETAIN}
          onPress={onDismiss}
          hitSlop={6}
          android_ripple={{ color: t.ripple, borderless: true, radius: 20 }}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          style={styles.close}
        >
          <Ionicons name="close" size={20} color={t.muted} />
        </Pressable>
      </View>

      {/* An action gets its own line under the message, so the toast never feels cramped. */}
      {!expanded && toast.action && (
        <View style={styles.actionRow}>
          <TextButton
            t={t}
            label={toast.action.label}
            onPress={() => {
              toast.action!.onPress();
              onDismiss();
            }}
          />
        </View>
      )}

      {expanded && (
        <View style={styles.body}>
          {!!full && (
            <ScrollView style={[styles.fullBox, { backgroundColor: t.surface }]} nestedScrollEnabled>
              <Text selectable style={[styles.full, { color: t.fg }]}>
                {full}
              </Text>
            </ScrollView>
          )}
          <View style={styles.actions}>
            {!!full && <TextButton t={t} label="Copy" onPress={() => Clipboard.setStringAsync(full)} />}
            {toast.retry && <TextButton t={t} label="Retry" onPress={onRetry} />}
            <TextButton t={t} label="Dismiss" onPress={onDismiss} />
          </View>
        </View>
      )}
    </View>
  );
}

function TextButton({ t, label, onPress }: { t: Theme; label: string; onPress: () => void }) {
  return (
    <Pressable
      pressRetentionOffset={RETAIN}
      onPress={onPress}
      android_ripple={{ color: t.ripple, borderless: true }}
      accessibilityRole="button"
      style={styles.textButton}
    >
      <Text style={[styles.textButtonLabel, { color: t.accent }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', minHeight: TOAST_H, paddingRight: 6 },
  main: { flex: 1, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 14 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '500' },
  detail: { fontSize: 13, marginTop: 1 },
  close: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 14, paddingBottom: 8, gap: 4 },
  fullBox: { maxHeight: 200, borderRadius: 16 },
  full: { fontFamily: 'monospace', fontSize: 12, lineHeight: 18, padding: 12 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: 6,
    marginTop: -10,
    paddingBottom: 4,
  },
  textButton: { height: 44, paddingHorizontal: 14, justifyContent: 'center' },
  textButtonLabel: { fontSize: 14, fontWeight: '500' },
  flex: { flex: 1 },
});
