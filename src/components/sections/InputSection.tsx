import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_URL_BYTES, utf8Length } from '../../gemini';
import type { Theme } from '../../theme';
import { displayUrl, withoutQuery } from '../../url';
import { RETAIN } from '../m3';

export type InputRequest = { url: string; status: number; meta: string };

type Props = { t: Theme; request: InputRequest; maxHeight: number; onSubmit: (text: string) => void };

/**
 * A capsule asked a question (status 10, or 11 for sensitive input). The page you
 * were on stays put; the question and the answer field live here.
 */
export function InputSection({ t, request, maxHeight, onSubmit }: Props) {
  const [text, setText] = useState('');
  const sensitive = request.status === 11;
  const { host } = displayUrl(request.url);

  // The answer travels in the URL, which Gemini caps at 1024 bytes.
  const remaining = MAX_URL_BYTES - utf8Length(`${withoutQuery(request.url)}?${encodeURIComponent(text)}`);
  const canSend = text.length > 0 && remaining >= 0;

  return (
    // Scrolls when the question and field don't fit (landscape, keyboard up).
    <ScrollView style={{ maxHeight }} contentContainerStyle={styles.root} keyboardShouldPersistTaps="handled">
      <Text style={[styles.host, { color: t.accent }]}>{host}</Text>
      <Text style={[styles.question, { color: t.fg }]}>{request.meta || 'Enter a response'}</Text>

      <View style={[styles.field, { backgroundColor: t.surface }]}>
        <TextInput
          disableFullscreenUI
          value={text}
          onChangeText={setText}
          autoFocus
          multiline={!sensitive} // Android can't mask multi-line fields
          secureTextEntry={sensitive}
          placeholder={sensitive ? 'Hidden input' : 'Type here'}
          placeholderTextColor={t.muted}
          textAlignVertical="top"
          autoCapitalize="sentences"
          style={[styles.input, { color: t.fg }]}
          onSubmitEditing={sensitive && canSend ? () => onSubmit(text) : undefined}
        />
        <View style={styles.footer}>
          <Text style={[styles.counter, { color: remaining < 0 ? t.error : t.muted }]}>
            {remaining < 100 ? `${remaining} bytes left` : sensitive ? 'Not shown on screen' : ''}
          </Text>
          <View style={[styles.sendClip, !canSend && styles.disabled]}>
            <Pressable
              pressRetentionOffset={RETAIN}
              onPress={() => onSubmit(text)}
              disabled={!canSend}
              android_ripple={{ color: t.ripple }}
              accessibilityRole="button"
              accessibilityLabel="Send"
              style={[styles.send, { backgroundColor: t.accent }]}
            >
              <Ionicons name="arrow-up" size={20} color={t.onAccent} />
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
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 12 },
  counter: { fontSize: 12 },
  sendClip: { borderRadius: 20, overflow: 'hidden' },
  send: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.38 },
});
