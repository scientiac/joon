import Ionicons from '@expo/vector-icons/Ionicons';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Theme } from '../../theme';
import { shortFingerprint, type KnownCert } from '../../tofu';
import { Button } from '../m3';

export type CertWarning = { host: string; known: KnownCert; fingerprint: string; expires: number | null; url: string };

const date = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString() : 'unknown');

/** A capsule's certificate changed before the remembered one expired. */
export function TrustSection({
  t,
  warning,
  maxHeight,
  onTrust,
  onCancel,
}: {
  t: Theme;
  warning: CertWarning;
  maxHeight: number;
  onTrust: () => void;
  onCancel: () => void;
}) {
  return (
    <ScrollView style={{ maxHeight }} contentContainerStyle={styles.root}>
      <View style={styles.titleRow}>
        <Ionicons name="warning-outline" size={20} color={t.error} />
        <Text style={[styles.title, { color: t.fg }]}>Certificate changed</Text>
      </View>
      <Text style={[styles.body, { color: t.muted }]}>
        {warning.host} is using a different certificate than last time. That's usually a routine renewal, but it can
        also mean someone is intercepting the connection.
      </Text>
      <View style={[styles.card, { backgroundColor: t.surface }]}>
        <Row t={t} label="Remembered" fp={warning.known.fingerprint} note={`expires ${date(warning.known.expires)}`} />
        <Row t={t} label="New" fp={warning.fingerprint} note={`expires ${date(warning.expires)}`} />
      </View>
      <View style={styles.actions}>
        <Button t={t} variant="text" label="Cancel" onPress={onCancel} />
        <Button t={t} variant="tonal" label="Trust and load" icon="shield-checkmark-outline" onPress={onTrust} />
      </View>
    </ScrollView>
  );
}

function Row({ t, label, fp, note }: { t: Theme; label: string; fp: string; note: string }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.label, { color: t.muted }]}>
        {label} · {note}
      </Text>
      <Text selectable style={[styles.fp, { color: t.fg }]}>
        {shortFingerprint(fp)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 14, gap: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 17, fontWeight: '500' },
  body: { fontSize: 14, lineHeight: 20 },
  card: { borderRadius: 16, padding: 14, gap: 10 },
  row: { gap: 2 },
  label: { fontSize: 12, fontWeight: '500' },
  fp: { fontFamily: 'monospace', fontSize: 13 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
});
