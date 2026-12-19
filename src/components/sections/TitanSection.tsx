import Ionicons from '@expo/vector-icons/Ionicons';
import { File } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { MAX_URL_BYTES, utf8Length } from '../../gemini';
import {
  base64ByteLength,
  buildTitanUrl,
  defaultTitanMime,
  formatTitanParams,
  parseTitanParams,
  TITAN_MAX_BYTES,
  utf8ToBase64,
  type TitanDraft,
  type TitanTarget,
} from '../../titan';
import type { Theme } from '../../theme';
import { displayUrl } from '../../url';
import { Button, M3Switch, RETAIN, Segmented } from '../m3';

type Props = {
  t: Theme;
  target: TitanTarget;
  draft: TitanDraft;
  identity?: string;
  savedToken?: string;
  loadingExisting?: boolean;
  prefetchError?: string | null;
  sending: boolean;
  maxHeight: number;
  onDraftChange: (draft: TitanDraft) => void;
  onSaveSiteToken: (token: string) => void;
  onLoadExisting: () => void;
  onUpload: (draft: TitanDraft) => void;
  onCancel: () => void;
};

/**
 * Titan upload composer inside the navigator (Lagrange-style): upload text or a local
 * file with MIME type, token, `;edit` and custom `;parameters`, leaving the page
 * underneath untouched.
 */
export function TitanSection({
  t,
  target,
  draft,
  identity,
  savedToken = '',
  loadingExisting = false,
  prefetchError = null,
  sending,
  maxHeight,
  onDraftChange,
  onSaveSiteToken,
  onLoadExisting,
  onUpload,
  onCancel,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  const [hideToken, setHideToken] = useState(!!draft.tokenFromSite || (!!savedToken && draft.token === savedToken));
  const [showParams, setShowParams] = useState(target.params.length > 0 || draft.params.length > 0);
  const [paramsText, setParamsText] = useState(() => formatTitanParams(draft.params));

  useEffect(() => {
    setParamsText(formatTitanParams(target.params.length ? target.params : draft.params));
    if (target.params.length > 0) setShowParams(true);
    // Reset when a new Titan target is opened (even if the base URL matches).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const { host, path } = displayUrl(target.url);
  const textBytes = draft.mode === 'text' ? utf8ToBase64(draft.text).size : 0;
  const payloadBytes = draft.mode === 'file' ? (draft.file?.size ?? 0) : textBytes;
  const wireUrl = buildTitanUrl(target.url, payloadBytes, draft.mime, draft.token, {
    edit: draft.edit,
    editValue: draft.editValue,
    params: draft.params,
  });
  const wireBytes = utf8Length(wireUrl);
  const urlTooLong = wireBytes > MAX_URL_BYTES;

  const trimmedToken = draft.token.replace(/[\r\n]/g, '').trim();
  const tokenMatchesSaved = !!savedToken && trimmedToken === savedToken;
  const canSaveSiteToken = !!trimmedToken && !tokenMatchesSaved;

  const setMode = (mode: 'text' | 'file') => {
    setError(null);
    const mime =
      target.mime ??
      (mode === 'file'
        ? defaultTitanMime(target.url, 'file', draft.file?.mime, draft.file?.name)
        : defaultTitanMime(target.url, 'text'));
    onDraftChange({ ...draft, mode, mime });
  };

  const pickFile = async () => {
    setError(null);
    try {
      const picked = await File.pickFileAsync();
      if (picked.canceled) return;
      const file = picked.result;
      const size = file.size ?? 0;
      if (size > TITAN_MAX_BYTES) {
        setError('File is too large (over 32 MB).');
        return;
      }
      const base64 = await file.base64();
      const exactSize = base64ByteLength(base64);
      if (exactSize > TITAN_MAX_BYTES) {
        setError('File is too large (over 32 MB).');
        return;
      }
      const mime = target.mime ?? defaultTitanMime(target.url, 'file', file.type, file.name);
      onDraftChange({
        ...draft,
        mode: 'file',
        mime,
        file: { name: file.name, uri: file.uri, size: exactSize, base64, mime },
      });
    } catch (e: any) {
      if (!/cancel/i.test(String(e?.message))) setError(String(e?.message ?? "Couldn't read file."));
    }
  };

  const onParamsChange = (text: string) => {
    setParamsText(text);
    onDraftChange({ ...draft, params: parseTitanParams(text) });
  };

  const canUpload = !sending && !loadingExisting && !urlTooLong && (draft.mode === 'text' || !!draft.file);

  return (
    <ScrollView
      style={{ maxHeight, flexShrink: 1 }}
      contentContainerStyle={styles.root}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.head}>
        <Text numberOfLines={1} style={[styles.host, { color: t.accent }]}>
          {`${host}${path}`}
        </Text>
        {identity && (
          <Text numberOfLines={1} style={[styles.meta, { color: t.muted }]}>
            {identity}
          </Text>
        )}
      </View>

      <Segmented<'text' | 'file'>
        t={t}
        value={draft.mode}
        onChange={setMode}
        options={[
          ['text', 'Text'],
          ['file', 'File'],
        ]}
      />

      {draft.mode === 'text' ? (
        <View style={[styles.textBox, { backgroundColor: t.surface }]}>
          <TextInput
            disableFullscreenUI
            value={draft.text}
            onChangeText={(text) => onDraftChange({ ...draft, text })}
            multiline
            autoFocus={!draft.file && !target.edit}
            textAlignVertical="top"
            placeholder={loadingExisting ? 'Loading existing…' : 'Write text to upload'}
            placeholderTextColor={t.muted}
            style={[styles.textarea, { color: t.fg }]}
          />
          <View style={styles.textFoot}>
            <View style={styles.loadingRow}>
              {loadingExisting && (
                <>
                  <ActivityIndicator size="small" color={t.accent} />
                  <Text style={[styles.meta, { color: t.muted }]}>Loading existing</Text>
                </>
              )}
              {!loadingExisting && prefetchError && (
                <Text numberOfLines={1} style={[styles.meta, { color: t.muted }]}>
                  {prefetchError}
                </Text>
              )}
            </View>
            <Text style={[styles.counter, { color: t.muted }]}>{formatBytes(textBytes)}</Text>
          </View>
        </View>
      ) : (
        <View style={[styles.fileCard, { backgroundColor: t.surface }]}>
          <Ionicons name="document-outline" size={24} color={draft.file ? t.accent : t.muted} />
          <View style={styles.flex}>
            <Text numberOfLines={1} style={[styles.fileName, { color: draft.file ? t.fg : t.muted }]}>
              {draft.file ? draft.file.name : 'No file selected'}
            </Text>
            {draft.file && <Text style={[styles.meta, { color: t.muted }]}>{formatBytes(draft.file.size)}</Text>}
          </View>
          <Pressable
            pressRetentionOffset={RETAIN}
            onPress={pickFile}
            disabled={sending}
            android_ripple={{ color: t.ripple, borderless: true }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={draft.file ? 'Change file' : 'Choose file'}
          >
            <Text style={[styles.actionText, { color: t.accent }]}>{draft.file ? 'Change' : 'Choose'}</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.fields}>
        <View style={styles.fieldGroup}>
          <Text style={[styles.label, { color: t.muted }]}>MIME type</Text>
          <TextInput
            disableFullscreenUI
            value={draft.mime}
            onChangeText={(mime) => onDraftChange({ ...draft, mime })}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={draft.mode === 'file' ? 'application/octet-stream' : 'text/plain'}
            placeholderTextColor={t.muted}
            style={[styles.field, { color: t.fg, backgroundColor: t.surface }]}
          />
        </View>

        <View style={styles.fieldGroup}>
          <View style={styles.labelRow}>
            <Text style={[styles.label, { color: t.muted }]}>Token</Text>
            {tokenMatchesSaved && <Text style={[styles.meta, { color: t.muted }]}>Saved</Text>}
            {canSaveSiteToken && (
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={() => onSaveSiteToken(trimmedToken)}
                disabled={sending}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Save token for this site"
              >
                <Text style={[styles.inlineAction, { color: t.accent }]}>Save for site</Text>
              </Pressable>
            )}
          </View>
          <View style={[styles.fieldWrap, { backgroundColor: t.surface }]}>
            <TextInput
              disableFullscreenUI
              value={draft.token}
              onChangeText={(token) => onDraftChange({ ...draft, token, tokenFromSite: false })}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              secureTextEntry={hideToken}
              placeholder="See server's instructions"
              placeholderTextColor={t.muted}
              style={[styles.fieldInner, { color: t.fg }]}
            />
            {!!draft.token && (
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={() => setHideToken((h) => !h)}
                hitSlop={8}
                android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
                accessibilityLabel={hideToken ? 'Show token' : 'Hide token'}
                style={styles.iconBtn}
              >
                <Ionicons name={hideToken ? 'eye-outline' : 'eye-off-outline'} size={18} color={t.muted} />
              </Pressable>
            )}
          </View>
        </View>

        <View style={styles.optionRow}>
          <View style={styles.optionLeft}>
            <Text style={[styles.optionLabel, { color: t.fg }]}>Edit</Text>
            {draft.edit && draft.mode === 'text' && (
              <Pressable
                pressRetentionOffset={RETAIN}
                onPress={onLoadExisting}
                disabled={sending || loadingExisting}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Load existing page"
              >
                <Text style={[styles.inlineAction, { color: t.accent }]}>Load existing</Text>
              </Pressable>
            )}
          </View>
          <M3Switch
            t={t}
            value={draft.edit}
            onChange={(edit) => onDraftChange({ ...draft, edit, editValue: edit ? draft.editValue : undefined })}
            label="Send Titan edit parameter"
          />
        </View>

        {showParams ? (
          <View style={styles.fieldGroup}>
            <View style={styles.labelRow}>
              <Text style={[styles.label, { color: t.muted }]}>Parameters</Text>
              {!paramsText.trim() && (
                <Pressable
                  pressRetentionOffset={RETAIN}
                  onPress={() => setShowParams(false)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Hide parameters"
                >
                  <Text style={[styles.inlineAction, { color: t.muted }]}>Hide</Text>
                </Pressable>
              )}
            </View>
            <TextInput
              disableFullscreenUI
              value={paramsText}
              onChangeText={onParamsChange}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              placeholder="append; lang=en"
              placeholderTextColor={t.muted}
              style={[styles.field, { color: t.fg, backgroundColor: t.surface }]}
            />
          </View>
        ) : (
          <Pressable
            pressRetentionOffset={RETAIN}
            onPress={() => setShowParams(true)}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Add Titan parameters"
            style={styles.moreParams}
          >
            <Ionicons name="add" size={16} color={t.accent} />
            <Text style={[styles.inlineAction, { color: t.accent }]}>Parameters</Text>
          </Pressable>
        )}
      </View>

      {(error || urlTooLong) && (
        <Text style={[styles.error, { color: t.error }]}>
          {error ?? `Request URL is ${wireBytes} bytes (max ${MAX_URL_BYTES}).`}
        </Text>
      )}

      <View style={styles.actions}>
        <Button t={t} variant="text" label="Cancel" onPress={onCancel} disabled={sending} />
        <Button
          t={t}
          variant="filled"
          label="Upload"
          icon="cloud-upload-outline"
          loading={sending}
          disabled={!canUpload}
          onPress={() => onUpload(draft)}
        />
      </View>
    </ScrollView>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 14, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 4 },
  host: { flex: 1, fontSize: 13, fontWeight: '500' },
  meta: { fontSize: 12 },
  textBox: { borderRadius: 16, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8, gap: 4 },
  textarea: { minHeight: 88, maxHeight: 180, fontSize: 15, lineHeight: 21, padding: 0 },
  textFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  loadingRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  counter: { fontSize: 12, textAlign: 'right' },
  fileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  flex: { flex: 1 },
  fileName: { fontSize: 15, fontWeight: '500' },
  actionText: { fontSize: 14, fontWeight: '500', paddingHorizontal: 4 },
  fields: { gap: 8 },
  fieldGroup: { gap: 4 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 4 },
  label: { fontSize: 12, fontWeight: '500', letterSpacing: 0.4, paddingHorizontal: 4 },
  inlineAction: { fontSize: 12, fontWeight: '500' },
  field: { height: 44, borderRadius: 12, paddingHorizontal: 12, fontSize: 14 },
  fieldWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: 12,
    paddingLeft: 12,
    paddingRight: 4,
  },
  fieldInner: { flex: 1, height: 44, fontSize: 14, padding: 0 },
  iconBtn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  optionLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  optionLabel: { fontSize: 14, fontWeight: '500' },
  moreParams: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: 2 },
  error: { fontSize: 13, paddingHorizontal: 4 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginTop: 2 },
});
