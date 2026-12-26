// Small Material 3 building blocks, coloured from the active (Material You) theme.
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useEffect, useState } from 'react';
import Animated, {
  cubicBezier,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type CSSTransitionProperties,
} from 'react-native-reanimated';
import type { Color, Theme } from '../theme';
import { EMOJI } from '../fonts';

/**
 * Generous press retention for controls inside the navigator. Pressable cancels a tap
 * if the finger "leaves" its measured bounds, and that measurement ignores the
 * navigator's Reanimated-driven lift (keyboard) and growth, so taps there could need
 * a second try. Scroll views still take over real drags.
 */
export const RETAIN = { top: 600, bottom: 600, left: 600, right: 600 };

type ButtonProps = {
  t: Theme;
  label: string;
  onPress: () => void;
  variant?: 'filled' | 'tonal' | 'text';
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  danger?: boolean;
};

export function Button({ t, label, onPress, variant = 'filled', icon, loading, disabled, danger }: ButtonProps) {
  const bg = variant === 'filled' ? t.accent : variant === 'tonal' ? t.accentSoft : 'transparent';
  const fg = danger ? t.error : variant === 'filled' ? t.onAccent : variant === 'tonal' ? t.onAccentSoft : t.accent;
  return (
    <View style={[styles.buttonClip, (disabled || loading) && styles.disabled]}>
      <Pressable
        pressRetentionOffset={RETAIN}
        onPress={onPress}
        disabled={disabled || loading}
        android_ripple={{ color: t.ripple }}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[styles.button, { backgroundColor: bg }, variant === 'text' && styles.textButton]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={fg} />
        ) : (
          icon && <Ionicons name={icon} size={18} color={fg} />
        )}
        <Text style={[styles.buttonLabel, { color: fg }]}>{label}</Text>
      </Pressable>
    </View>
  );
}

/** M3 segmented buttons: outlined, selected segment filled with secondaryContainer + a check. */
export function Segmented<T extends string>({
  t,
  value,
  onChange,
  options,
}: {
  t: Theme;
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <View style={[styles.segmented, { borderColor: t.outline }]} accessibilityRole="radiogroup">
      {options.map(([key, label], i) => {
        const selected = key === value;
        return (
          <Pressable
            pressRetentionOffset={RETAIN}
            key={key}
            onPress={() => onChange(key)}
            android_ripple={{ color: t.ripple }}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            style={[
              styles.segment,
              i > 0 && { borderLeftWidth: 1, borderLeftColor: t.outline },
              selected && { backgroundColor: t.accentSoft },
            ]}
          >
            {selected && <Ionicons name="checkmark" size={16} color={t.onAccentSoft} />}
            <Text style={[styles.segmentLabel, { color: selected ? t.onAccentSoft : t.fg }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SwitchRow({
  t,
  label,
  detail,
  value,
  onChange,
  disabled,
}: {
  t: Theme;
  label: string;
  detail?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      pressRetentionOffset={RETAIN}
      onPress={() => onChange(!value)}
      disabled={disabled}
      android_ripple={{ color: t.ripple }}
      style={[styles.switchRow, disabled && styles.disabled]}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
    >
      <View style={styles.switchText}>
        <Text style={[styles.switchLabel, { color: t.fg }]}>{label}</Text>
        {detail && <Text style={[styles.switchDetail, { color: t.muted }]}>{detail}</Text>}
      </View>
      <SwitchVisual t={t} value={value} />
    </Pressable>
  );
}

/** A standalone Material 3 switch (its own touch target). */
export function M3Switch({
  t,
  value,
  onChange,
  label,
}: {
  t: Theme;
  value: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <Pressable
      pressRetentionOffset={RETAIN}
      onPress={() => onChange(!value)}
      hitSlop={10}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
    >
      <SwitchVisual t={t} value={value} />
    </Pressable>
  );
}

const EASE = cubicBezier(0.23, 1, 0.32, 1);
const FADE: CSSTransitionProperties = {
  transitionProperty: 'opacity',
  transitionDuration: 150,
  transitionTimingFunction: EASE,
};
const MOVE: CSSTransitionProperties = {
  transitionProperty: 'transform',
  transitionDuration: 200,
  transitionTimingFunction: EASE,
};

/**
 * Drawn switch, Material 3 spec: 52×32 track, 16dp thumb off / 24dp on with a check.
 * Built from views rather than the native Switch, whose colour props don't accept
 * Material You (PlatformColor) values reliably. Colours cross-fade via opacity layers.
 */
function SwitchVisual({ t, value }: { t: Theme; value: boolean }) {
  return (
    <View style={styles.track} pointerEvents="none">
      <View style={[styles.fill, styles.trackOff, { backgroundColor: t.surface, borderColor: t.outline }]} />
      <Animated.View
        style={[styles.fill, styles.trackRadius, { backgroundColor: t.accent, opacity: value ? 1 : 0 }, FADE]}
      />
      <Animated.View
        style={[styles.thumb, { transform: [{ translateX: value ? 20 : 0 }, { scale: value ? 1 : 0.67 }] }, MOVE]}
      >
        <Animated.View
          style={[styles.fill, styles.thumbRadius, { backgroundColor: t.outline, opacity: value ? 0 : 1 }, FADE]}
        />
        <Animated.View
          style={[
            styles.fill,
            styles.thumbRadius,
            styles.center,
            { backgroundColor: t.onAccent, opacity: value ? 1 : 0 },
            FADE,
          ]}
        >
          <Ionicons name="checkmark" size={16} color={t.accent} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

export function Card({
  t,
  tone = 'surface',
  children,
}: {
  t: Theme;
  tone?: 'surface' | 'primary';
  children: ReactNode;
}) {
  return (
    <View style={[styles.card, { backgroundColor: tone === 'primary' ? t.primaryContainer : t.surface }]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  buttonClip: { borderRadius: 20, overflow: 'hidden' },
  button: {
    height: 40,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  textButton: { paddingHorizontal: 12 },
  buttonLabel: { fontSize: 14, fontWeight: '500', letterSpacing: 0.1 },
  disabled: { opacity: 0.38 },
  segmented: { flexDirection: 'row', borderWidth: 1, borderRadius: 20, overflow: 'hidden', height: 40 },
  segment: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  segmentLabel: { fontSize: 14, fontWeight: '500', letterSpacing: 0.1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 10, gap: 16 },
  switchText: { flex: 1 },
  track: { width: 52, height: 32, justifyContent: 'center' },
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  trackRadius: { borderRadius: 16 },
  trackOff: { borderRadius: 16, borderWidth: 2 },
  thumb: { position: 'absolute', left: 4, width: 24, height: 24 },
  thumbRadius: { borderRadius: 12 },
  center: { alignItems: 'center', justifyContent: 'center' },
  switchLabel: { fontSize: 16 },
  switchDetail: { fontSize: 13, marginTop: 2 },
  card: { borderRadius: 16, padding: 16, gap: 6 },
});

/**
 * Material 3 linear progress indicator, indeterminate: a segment sweeps along the
 * track on the UI thread. (Gemini responses carry no length, so there's no percentage
 * to show; pair it with a byte count instead.)
 */
export function LinearProgress({ t, style }: { t: Theme; style?: object }) {
  const [width, setWidth] = useState(0);
  const x = useSharedValue(0);
  useEffect(() => {
    x.set(withRepeat(withTiming(1, { duration: 1100, easing: Easing.bezier(0.65, 0, 0.35, 1) }), -1, false));
  }, [x]);
  const segment = useAnimatedStyle(() => ({
    width: width * 0.4,
    transform: [{ translateX: -width * 0.4 + x.get() * width * 1.4 }],
  }));
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[progressStyles.track, { backgroundColor: t.accentSoft }, style]}
    >
      <Animated.View style={[progressStyles.segment, { backgroundColor: t.accent }, segment]} />
    </View>
  );
}

const progressStyles = StyleSheet.create({
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  segment: { height: 4, borderRadius: 2 },
});

/** Dedicated icon per protocol, matching link icons in pages. */
export function SchemeIcon({ url, size, color }: { url: string; size: number; color: Color }) {
  const scheme = url.split(':')[0].toLowerCase();
  if (scheme === 'gopher' || scheme === 'gopher+' || scheme === 'gophers')
    return <MaterialCommunityIcons name="tunnel-outline" size={size} color={color} />;
  if (scheme === 'finger') return <MaterialCommunityIcons name="hand-pointing-right" size={size} color={color} />;
  if (scheme === 'spartan') return <Ionicons name="shield-outline" size={size} color={color} />;
  if (scheme === 'nex') return <MaterialCommunityIcons name="file-tree-outline" size={size} color={color} />;
  if (scheme === 'guppy') return <MaterialCommunityIcons name="ip-network-outline" size={size} color={color} />;
  if (scheme === 'scroll') return <MaterialCommunityIcons name="script-text-outline" size={size} color={color} />;
  if (scheme === 'misfin') return <Ionicons name="mail-outline" size={size} color={color} />;
  if (scheme === 'titan') return <Ionicons name="cloud-upload-outline" size={size} color={color} />;
  return <Ionicons name={scheme === 'gemini' ? 'planet-outline' : 'globe-outline'} size={size} color={color} />;
}

// Match emoji sequences: keycaps, regional-indicator flags, default-emoji characters,
// text-default pictographs in emoji/symbol blocks (even without U+FE0F, since Android
// falls back to NotoColorEmoji for them), any Extended_Pictographic/©/®/™ with U+FE0F
// or skin-tone modifier, and ZWJ/modifier/tag continuations. Plain digits, spaces, #,
// *, ©, ®, ™, ↔, ▶, ▪ without U+FE0F keep the page font.
const PICTOGRAPH_NO_VS =
  '(?=\\p{Extended_Pictographic})[\\u{2300}-\\u{23FF}\\u{2600}-\\u{27BF}\\u{2934}-\\u{2935}\\u{2B05}-\\u{2B07}\\u{3297}\\u{3299}\\u{1F000}-\\u{1FAFF}]';
const EMOJI_BASE = `(?:\\p{Emoji_Presentation}|${PICTOGRAPH_NO_VS}|(?:\\p{Extended_Pictographic}|[\\u00A9\\u00AE\\u2122])\\uFE0F|\\p{Extended_Pictographic}\\p{Emoji_Modifier})`;
const EMOJI_CONT = '(?:\\p{Emoji_Modifier}|\\uFE0E|\\uFE0F|[\\u{E0020}-\\u{E007F}])*';
const EMOJI_SEQ = `(?:[0-9#*]\\uFE0F?\\u20E3|\\p{Regional_Indicator}{2}|${EMOJI_BASE}${EMOJI_CONT}(?:\\u200D(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic}\\uFE0F?)${EMOJI_CONT})*)`;
const EMOJI_RE = new RegExp(EMOJI_SEQ, 'gu');
const LEADING_EMOJI_RE = new RegExp(`^\\s*(${EMOJI_SEQ})\\s*`, 'u');

const EMOJI_STYLE = { fontFamily: EMOJI, fontWeight: '400' as const };
// Skip ASCII, box drawing (2500–257F), block elements (2580–259F), and braille (2800–28FF)
// so ANSI art bypasses EMOJI_RE while geometric-shape pictographs (25A0+) still match.
const MAYBE_EMOJI_RE = /[^\x00-\x7F\u2500-\u259F\u2800-\u28FF]/;

/**
 * If `label` starts with an emoji followed by non-empty text, split it into
 * `{ emoji, rest }` so a link can show the emoji in its icon slot without repeating it.
 */
export function splitLeadingEmoji(label: string): { emoji: string; rest: string } | null {
  const m = LEADING_EMOJI_RE.exec(label);
  if (!m) return null;
  const rest = label.slice(m[0].length);
  return rest ? { emoji: m[1], rest } : null;
}

/**
 * Plain helper returning `text` (or mixed string/Text nodes when `monochrome` is on
 * and emojis are present). Fast-paths pure ASCII so ANSI art avoids fiber and regex overhead.
 */
export function emojiChildren(text: string, monochrome: boolean): ReactNode {
  if (!monochrome || !MAYBE_EMOJI_RE.test(text)) return text;
  const parts: ReactNode[] = [];
  let from = 0;
  EMOJI_RE.lastIndex = 0;
  for (let m = EMOJI_RE.exec(text); m; m = EMOJI_RE.exec(text)) {
    if (m.index > from) parts.push(text.slice(from, m.index));
    parts.push(
      <Text key={m.index} style={EMOJI_STYLE}>
        {m[0].replace(/[\uFE0E\uFE0F]/g, '')}
      </Text>,
    );
    from = m.index + m[0].length;
  }
  if (!parts.length) return text;
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

/**
 * Renders `text` with emoji runs styled in Google's monochrome Noto Emoji when `monochrome` is on.
 * Strips U+FE0E/U+FE0F because NotoEmoji_400Regular only declares U+FE0E for a subset of glyphs
 * and omits U+FE0F from its cmap format 14 table, which causes Android to fall back to NotoColorEmoji.
 */
export function EmojiText({ text, monochrome }: { text: string; monochrome: boolean }) {
  return <>{emojiChildren(text, monochrome)}</>;
}

/** UTF-16 length of `text` as rendered by `EmojiText` (accounts for stripped FE0E/FE0F). */
export function emojiTextLength(text: string, monochrome: boolean): number {
  if (!monochrome) return text.length;
  let removed = 0;
  EMOJI_RE.lastIndex = 0;
  for (let m = EMOJI_RE.exec(text); m; m = EMOJI_RE.exec(text)) {
    const stripped = m[0].replace(/[\uFE0E\uFE0F]/g, '');
    removed += m[0].length - stripped.length;
  }
  return text.length - removed;
}
