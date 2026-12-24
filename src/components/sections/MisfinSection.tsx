import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import type { Identity } from '../../identities';
import type { Theme } from '../../theme';
import { Button, RETAIN } from '../m3';

export function MisfinSection({ t, recipient: initial, message: initialMessage, identities, sending, maxHeight, onSend }: {
  t: Theme; recipient: string; message: string; identities: Identity[]; sending: boolean; maxHeight: number;
  onSend: (recipient: string, message: string, identityId: string) => void;
}) {
  const [recipient, setRecipient] = useState(initial);
  const [message, setMessage] = useState(initialMessage);
  const [identityId, setIdentityId] = useState(identities.find((i) => i.misfinAddress)?.id ?? '');
  useEffect(() => { setRecipient(initial); setMessage(initialMessage); }, [initial, initialMessage]);
  const sendable = !!identityId && !!recipient.trim() && !!message.trim() && !/[\r\n]/.test(message) && !sending;
  return <ScrollView style={{ maxHeight, flexShrink: 1 }} contentContainerStyle={styles.root} keyboardShouldPersistTaps="handled">
    <Text style={[styles.title, { color: t.fg }]}>Misfin message</Text>
    <TextInput disableFullscreenUI value={recipient} onChangeText={setRecipient} autoCapitalize="none" autoCorrect={false}
      placeholder="mailbox@capsule" placeholderTextColor={t.muted} style={[styles.field, { color: t.fg, backgroundColor: t.surface }]} />
    <Text style={[styles.label, { color: t.muted }]}>From</Text>
    {identities.filter((i) => i.misfinAddress).map((identity) => <Pressable key={identity.id} pressRetentionOffset={RETAIN} onPress={() => setIdentityId(identity.id)}
      style={[styles.identity, { backgroundColor: identity.id === identityId ? t.accentSoft : t.surface }]}><Text style={{ color: identity.id === identityId ? t.onAccentSoft : t.fg }}>{identity.name} · {identity.misfinAddress}</Text></Pressable>)}
    {!identities.some((i) => i.misfinAddress) && <Text style={[styles.label, { color: t.muted }]}>Import a Misfin identity certificate in Identities first.</Text>}
    <TextInput disableFullscreenUI value={message} onChangeText={setMessage} autoCapitalize="sentences" autoCorrect multiline
      placeholder="Write a one line message" placeholderTextColor={t.muted} style={[styles.message, { color: t.fg, backgroundColor: t.surface }]} />
        <Button t={t} label="Send" loading={sending} disabled={!sendable} onPress={() => onSend(recipient.trim(), message, identityId)} />
  </ScrollView>;
}

const styles = StyleSheet.create({ root: { padding: 12, gap: 10 }, title: { fontSize: 16, fontWeight: '600' }, label: { fontSize: 13 }, field: { minHeight: 48, borderRadius: 12, paddingHorizontal: 14, fontSize: 16 }, identity: { overflow: 'hidden', borderRadius: 18, paddingVertical: 10, paddingHorizontal: 14, fontSize: 14 }, message: { minHeight: 88, borderRadius: 12, padding: 12, textAlignVertical: 'top', fontSize: 16 } });
