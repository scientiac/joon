import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_URL_BYTES, utf8Length } from '../../gemini';
import type { Theme } from '../../theme';
import { displayUrl, parse, withoutQuery } from '../../url';
import { RETAIN } from '../m3';

export type InputRequest = { url: string; status: number; meta: string };

type Props = {
  t: Theme;
  request: InputRequest;
  maxHeight: number;
  draft: string;
  onDraftChange: (text: string) => void;
  onSubmit: (text: string, pinned: boolean) => Promise<boolean> | void;
  pinned: boolean;
  onTogglePin: () => void;
  onFocusChange: (focused: boolean) => void;
  sending?: boolean;
};

/**
 * A capsule asked a question (status 10, or 11 for sensitive input). The page you
 * were on stays put; the question and answer field live here. Pinning keeps this
 * input bound to its site across tab switches and reloads (e.g. a streaming chat room).
 */
export function InputSection({
  t,
  request,
  maxHeight,
  draft,
  onDraftChange,
  onSubmit,
  pinned,
  onTogglePin,
  onFocusChange,
  sending,
}: Props) {
  const sensitive = request.status === 11;
  const effectivePinned = pinned && !sensitive;
  const [text, setText] = useState(sensitive ? '' : draft);
  const [revealed, setRevealed] = useState(false);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const { host, path } = displayUrl(withoutQuery(request.url));

  // Release focus lock when the section closes or unmounts.
  useEffect(() => () => onFocusChange(false), [onFocusChange]);

  // Keep draft in sync when switching between unpinned prompts on the same site (no remount).
  const prevUrl = useRef(request.url);
  useEffect(() => {
    if (prevUrl.current !== request.url) {
      prevUrl.current = request.url;
      setRevealed(false);
      if (!effectivePinned) setText(sensitive ? '' : draft);
    }
  }, [request.url, effectivePinned, sensitive, draft]);

  const handleChange = (next: string) => {
    setText(next);
    if (!sensitive) onDraftChange(next);
  };

  // The answer travels in the URL, which Gemini caps at 1024 bytes.
  const scheme = parse(request.url).scheme;
  const remaining =
    scheme === 'spartan' || scheme === 'joon'
      ? Number.POSITIVE_INFINITY
      : (scheme === 'guppy' ? 2046 : MAX_URL_BYTES) -
        utf8Length(`${withoutQuery(request.url)}?${encodeURIComponent(text)}`);
  const canSend = text.length > 0 && remaining >= 0 && !sending;

  const submit = async () => {
    if (!canSend) return;
    const sent = text;
    if (!effectivePinned) {
      onSubmit(sent, false);
      return;
    }
    const ok = await onSubmit(sent, true);
    if (ok) {
      setText((cur) => {
        if (cur === sent) {
          onDraftChange('');
          return '';
        }
        return cur;
      });
    }
    inputRef.current?.focus();
  };

  return (
    // Scrolls when the question and field don't fit (landscape, keyboard up).
    <ScrollView
      style={{ maxHeight, flexShrink: 1 }}
      contentContainerStyle={styles.root}
      keyboardShouldPersistTaps="handled"
    >
      <Text numberOfLines={1} style={[styles.host, { color: t.accent }]}>
        {`${host}${path}`}
      </Text>
      <Text style={[styles.question, { color: t.fg }]}>{request.meta || 'Enter a response'}</Text>

      <View style={[styles.field, { backgroundColor: t.surface }]}>
        <TextInput
          ref={inputRef}
          disableFullscreenUI
          value={text}
          onChangeText={handleChange}
          onFocus={() => onFocusChange(true)}
          onBlur={() => onFocusChange(false)}
          autoFocus
          multiline={!sensitive} // Android can't mask multi-line fields
          secureTextEntry={sensitive && !revealed}
          placeholder={sensitive ? 'Hidden input' : 'Type here'}
          placeholderTextColor={t.muted}
          textAlignVertical="top"
          autoCapitalize={sensitive ? 'none' : 'sentences'}
          autoCorrect={!sensitive}
          style={[styles.input, { color: t.fg }]}
          onSubmitEditing={sensitive && canSend ? submit : undefined}
        />
        <View style={styles.footer}>
          {!sensitive ? (
            <View
              style={[
                styles.pinClip,
                { borderWidth: 1, borderColor: effectivePinned ? 'transparent' : t.outline },
                effectivePinned && { backgroundColor: t.accentSoft },
              ]}
            >
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={onTogglePin}
                android_ripple={{ color: t.ripple }}
                accessibilityRole="button"
                accessibilityState={{ selected: effectivePinned }}
                accessibilityLabel={effectivePinned ? 'Unpin input' : 'Pin input'}
                style={styles.pin}
              >
                <MaterialCommunityIcons
                  name={effectivePinned ? 'pin' : 'pin-outline'}
                  size={19}
                  color={effectivePinned ? t.onAccentSoft : t.accent}
                />
              </Pressable>
            </View>
          ) : (
            <View
              style={[
                styles.pinClip,
                { borderWidth: 1, borderColor: revealed ? 'transparent' : t.outline },
                revealed && { backgroundColor: t.accentSoft },
              ]}
            >
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={() => setRevealed((v) => !v)}
                android_ripple={{ color: t.ripple }}
                accessibilityRole="button"
                accessibilityState={{ selected: revealed }}
                accessibilityLabel={revealed ? 'Hide input' : 'Show input'}
                style={styles.pin}
              >
                <Ionicons
                  name={revealed ? 'eye-off-outline' : 'eye-outline'}
                  size={19}
                  color={revealed ? t.onAccentSoft : t.accent}
                />
              </Pressable>
            </View>
          )}
          <Text numberOfLines={1} style={[styles.counter, { color: remaining < 0 ? t.error : t.muted }]}>
            {remaining < 100 ? `${remaining} bytes left` : ''}
          </Text>
          <View style={[styles.sendClip, !canSend && styles.disabled]}>
            <Pressable
              pressRetentionOffset={RETAIN}
              onPress={submit}
              disabled={!canSend}
              android_ripple={{ color: t.ripple }}
              accessibilityRole="button"
              accessibilityLabel="Send"
              style={[styles.send, { backgroundColor: t.accent }]}
            >
              {sending ? (
                <ActivityIndicator size="small" color={t.onAccent} />
              ) : (
                <Ionicons name="arrow-up" size={20} color={t.onAccent} />
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14, gap: 6 },
  host: { fontSize: 13, fontWeight: '500', paddingHorizontal: 4 },
  question: { fontSize: 17, lineHeight: 24, paddingHorizontal: 4, marginBottom: 6 },
  field: { borderRadius: 20, paddingTop: 4, paddingHorizontal: 4, paddingBottom: 4 },
  input: { minHeight: 44, maxHeight: 160, fontSize: 16, lineHeight: 22, paddingHorizontal: 12, paddingVertical: 8 },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  counter: { flex: 1, fontSize: 12, textAlign: 'right' },
  pinClip: { width: 40, height: 40, borderRadius: 20, overflow: 'hidden' },
  pin: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  sendClip: { width: 40, height: 40, borderRadius: 20, overflow: 'hidden' },
  send: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.38 },
});
