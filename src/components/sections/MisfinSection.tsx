import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Identity } from '../../identities';
import type { Theme } from '../../theme';
import { Button, RETAIN } from '../m3';

export function MisfinSection({ t, recipient: initial, message: initialMessage, identities, sending, maxHeight, onSend, onOpenIdentities }: {
  t: Theme; recipient: string; message: string; identities: Identity[]; sending: boolean; maxHeight: number;
  onSend: (recipient: string, message: string, identityId: string, copyToSelf?: boolean) => void;
  onOpenIdentities: () => void;
}) {
  const [recipient, setRecipient] = useState(initial);
  const [message, setMessage] = useState(initialMessage);
  const [copyToSelf, setCopyToSelf] = useState(false);
  const preferredIdentity = (address: string) => {
    const target = `misfin://${address}`;
    return identities.find((identity) => identity.misfinAddress && identity.scopes.some((scope) => target.startsWith(scope)))
      ?? identities.find((identity) => identity.misfinAddress);
  };
  const [identityId, setIdentityId] = useState(preferredIdentity(initial)?.id ?? '');
  useEffect(() => { setRecipient(initial); setMessage(initialMessage); }, [initial, initialMessage]);
  useEffect(() => {
    const selected = identities.find((identity) => identity.id === identityId && identity.misfinAddress);
    if (!selected) setIdentityId(preferredIdentity(recipient)?.id ?? '');
  }, [identities, identityId, recipient]);
  const sendable = !!identityId && !!recipient.trim() && !!message.trim() && !sending;
  return <ScrollView style={{ maxHeight, flexShrink: 1 }} contentContainerStyle={styles.root} keyboardShouldPersistTaps="handled">
    <Text style={[styles.title, { color: t.fg }]}>Misfin message</Text>
    <Text style={[styles.label, { color: t.muted }]}>To</Text>
    <TextInput disableFullscreenUI value={recipient} onChangeText={setRecipient} autoCapitalize="none" autoCorrect={false}
      placeholder="mailbox@capsule[:port]" placeholderTextColor={t.muted} style={[styles.field, { color: t.fg, backgroundColor: t.surface }]} />
    <Text style={[styles.label, { color: t.muted }]}>From</Text>
    {identities.filter((i) => i.misfinAddress).map((identity) => <Pressable key={identity.id} pressRetentionOffset={RETAIN} onPress={() => setIdentityId(identity.id)}
      accessibilityRole="radio" accessibilityState={{ selected: identity.id === identityId }}
      style={[styles.identity, { backgroundColor: identity.id === identityId ? t.accentSoft : t.surface }]}>
      <Text numberOfLines={1} style={[styles.identityText, { color: identity.id === identityId ? t.onAccentSoft : t.fg }]}>{identity.name} · {identity.misfinAddress}</Text>
      {identity.id === identityId && <Ionicons name="checkmark-circle" size={20} color={t.accent} />}
    </Pressable>)}
    {!identities.some((i) => i.misfinAddress) && <>
      <Text style={[styles.label, { color: t.muted }]}>Add a Misfin identity to send.</Text>
      <Button t={t} variant="text" label="Identities" onPress={onOpenIdentities} />
    </>}
    <TextInput disableFullscreenUI value={message} onChangeText={setMessage} autoCapitalize="sentences" autoCorrect multiline
      placeholder="Write a message" placeholderTextColor={t.muted} style={[styles.message, { color: t.fg, backgroundColor: t.surface }]} />
    <View style={styles.footer}>
      <Pressable pressRetentionOffset={RETAIN} disabled={!identityId} onPress={() => setCopyToSelf((value) => !value)}
        accessibilityRole="checkbox" accessibilityState={{ checked: copyToSelf, disabled: !identityId }} style={styles.copyToggle}>
        <View style={[styles.checkbox, { borderColor: copyToSelf ? t.accent : t.outline, backgroundColor: copyToSelf ? t.accent : 'transparent' }]}>
          {copyToSelf && <Ionicons name="checkmark" size={14} color={t.onAccent} />}
        </View>
        <Text style={[styles.copyLabel, { color: identityId ? t.fg : t.muted }]}>Send me a copy</Text>
      </Pressable>
      <Button t={t} label="Send" loading={sending} disabled={!sendable} onPress={() => onSend(recipient.trim(), message, identityId, copyToSelf)} />
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({ root: { padding: 12, gap: 10 }, title: { fontSize: 16, fontWeight: '600' }, label: { fontSize: 13 }, field: { minHeight: 48, borderRadius: 12, paddingHorizontal: 14, fontSize: 16 }, identity: { overflow: 'hidden', minHeight: 42, borderRadius: 21, paddingVertical: 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 }, identityText: { flex: 1, fontSize: 14 }, message: { minHeight: 88, borderRadius: 12, padding: 12, textAlignVertical: 'top', fontSize: 16 }, footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, copyToggle: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }, checkbox: { width: 22, height: 22, borderWidth: 2, borderRadius: 6, alignItems: 'center', justifyContent: 'center' }, copyLabel: { fontSize: 14 } });
