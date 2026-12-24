import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { capsuleScope, scopeCoversUrl, useIdentities, type Identity } from '../../identities';
import { exportToFile, importFromFiles, pemParts } from '../../identityFiles';
import { useSettings } from '../../settings';
import { defaultSeed, huesForSeed, siteRoles, siteRoot } from '../../siteColors';
import { useSiteSeeds, type Theme } from '../../theme';
import { isTitanCapableUrl, titanSiteKey, useTitanTokens } from '../../titanTokens';
import { displayUrl } from '../../url';
import { Button, Card, M3Switch, Segmented } from '../m3';
import { SectionHeader } from './SectionHeader';
import { RETAIN } from '../m3';

type Props = {
  t: Theme;
  url: string; // page the navigator is on
  request?: { status: number; meta: string }; // capsule answered 60/61/62
  maxHeight: number;
  onChanged: () => void; // identity for this page changed: reload it
};

/** Client certificates: one switch per identity decides who this capsule sees. */
export function IdentitiesSection({ t, url, request, maxHeight, onChanged }: Props) {
  const ids = useIdentities();
  const [creating, setCreating] = useState(ids.items.length === 0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{ cert: string; key: string } | null>(null);
  const [importName, setImportName] = useState('');
  const [importing, setImporting] = useState(false);
  const current = ids.forUrl(url);
  const capsule = capsuleScope(url);

  const useHere = (identity: Identity, on: boolean) => {
    if (on) ids.addScope(identity.id, capsule);
    else for (const s of identity.scopes) if (scopeCoversUrl(url, s)) ids.removeScope(identity.id, s);
    onChanged();
  };

  const added = (identity: Identity) => {
    setCreating(false);
    setPendingImport(null);
    setError(null);
    if (request) useHere(identity, true); // the capsule asked: use it right away
  };

  const importFile = async () => {
    try {
      const files = await importFromFiles();
      if (files) {
        setPendingImport(files);
        setImportName('');
        setError(null);
      }
    } catch (e: any) {
      setError(String(e?.message ?? e));
    }
  };

  const confirmFileImport = async () => {
    const name = importName.trim();
    if (!pendingImport || !name || importing) return;
    setImporting(true);
    try {
      added(await ids.importPem(pendingImport.cert, pendingImport.key, name));
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setImporting(false);
    }
  };

  return (
    <View style={{ maxHeight }}>
      <SectionHeader
        t={t}
        title="Identities"
        action={
          creating
            ? ids.items.length
              ? { label: 'Cancel', onPress: () => { setCreating(false); setPendingImport(null); } }
              : undefined
            : { label: 'New', icon: 'add', onPress: () => setCreating(true) }
        }
      />
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.shrink} contentContainerStyle={styles.body}>
        {request && <RequestBanner t={t} request={request} host={displayUrl(capsule).host} />}

        {creating && pendingImport && (
          <View style={styles.form}>
            <Text style={[styles.rowDetail, { color: t.muted }]}>Name this identity so you can tell it apart.</Text>
            <TextInput
              disableFullscreenUI
              value={importName}
              onChangeText={setImportName}
              autoCapitalize="words"
              placeholder="Identity name"
              placeholderTextColor={t.muted}
              style={[styles.field, { color: t.fg, backgroundColor: t.surface }]}
              returnKeyType="done"
              onSubmitEditing={confirmFileImport}
            />
            <View style={styles.formActions}>
              <Button t={t} variant="text" label="Choose another" onPress={() => setPendingImport(null)} disabled={importing} />
              <Button t={t} label={importing ? 'Adding…' : 'Add identity'} icon="add" loading={importing} disabled={!importName.trim()} onPress={confirmFileImport} />
            </View>
          </View>
        )}

        {creating && !pendingImport && (
          <CreateForm
            t={t}
            onImport={importFile}
            onCreate={async (name, years, misfinAddress) => added(await ids.create(name, years, misfinAddress))}
            onPaste={async (cert, key, name) => added(await ids.importPem(cert, key, name))}
          />
        )}

        {!creating &&
          ids.items.map((identity) => (
            <IdentityRow
              key={identity.id}
              t={t}
              identity={identity}
              inUse={current?.identity.id === identity.id}
              expanded={openId === identity.id}
              onToggleExpanded={() => setOpenId((cur) => (cur === identity.id ? null : identity.id))}
              url={url}
              onUseHere={(on) => useHere(identity, on)}
              onRemoveSite={(scope) => {
                ids.removeScope(identity.id, scope);
                if (scopeCoversUrl(url, scope)) onChanged(); // it was active on this page: reload anonymously
              }}
              onError={setError}
            />
          ))}

        {error && <Text style={[styles.error, { color: t.error }]}>{error}</Text>}

        {!url.startsWith('about:') && <SeedRow t={t} url={url} />}
        {isTitanCapableUrl(url) && <TitanTokenRow t={t} url={url} />}
      </ScrollView>
    </View>
  );
}

/**
 * Lagrange's palette seed: the text a site's colours are derived from (normally its
 * host, or the "~user" part). Changing it changes how the site looks; ✕ restores it.
 */
function SeedRow({ t, url }: { t: Theme; url: string }) {
  const { siteSeeds, setSiteSeed } = useSiteSeeds();
  const { settings } = useSettings();
  const root = siteRoot(url);
  const saved = siteSeeds[root] ?? '';
  const [draft, setDraft] = useState(saved);
  const seed = draft.trim() || defaultSeed(url);
  const preview = siteRoles(huesForSeed(seed), t.dark); // live, while typing
  const commit = () => {
    const next = draft.trim() || null;
    if (next !== (saved || null)) setSiteSeed(root, next); // only when it actually changed
  };

  return (
    <View style={[styles.seed, { borderTopColor: t.border }]}>
      <Text style={[styles.seedLabel, { color: t.muted }]}>
        Colour seed{settings.siteColors ? '' : ' · site colours are off'}
      </Text>
      <View style={[styles.seedField, { backgroundColor: t.surface }]}>
        <View style={[styles.swatch, { backgroundColor: preview.accent }]} />
        <View style={[styles.swatch, { backgroundColor: preview.accentSoft }]} />
        <TextInput
          disableFullscreenUI
          value={draft}
          onChangeText={setDraft}
          onEndEditing={commit} // fires on Enter and when the field loses focus
          placeholder={defaultSeed(url)}
          placeholderTextColor={t.muted}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          style={[styles.seedInput, { color: t.fg }]}
        />
        {!!saved && (
          <Pressable
            pressRetentionOffset={RETAIN}
            onPress={() => {
              setDraft('');
              setSiteSeed(root, null);
            }}
            hitSlop={8}
            android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
            accessibilityLabel="Use the default seed"
            style={styles.seedClear}
          >
            <Ionicons name="close" size={18} color={t.muted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** Per-site Titan upload token, stored in SecureStore and pre-filled in the Titan composer. */
function TitanTokenRow({ t, url }: { t: Theme; url: string }) {
  const { tokens, setToken } = useTitanTokens();
  const root = titanSiteKey(url);
  const saved = tokens[root] ?? '';
  const [draft, setDraft] = useState(saved);
  const [hidden, setHidden] = useState(true);
  const draftRef = useRef(draft);
  const savedRef = useRef(saved);
  const rootRef = useRef(root);
  draftRef.current = draft;
  savedRef.current = saved;
  rootRef.current = root;

  useEffect(() => {
    setDraft(saved);
  }, [root, saved]);

  const commit = (targetRoot = rootRef.current, value = draftRef.current, prior = savedRef.current) => {
    const next = value.replace(/[\r\n]/g, '').trim();
    if (next !== prior) setToken(targetRoot, next || null).catch(() => {});
  };

  useEffect(() => () => commit(), []);

  return (
    <View style={styles.token}>
      <Text style={[styles.seedLabel, { color: t.muted }]}>Titan upload token</Text>
      <View style={[styles.seedField, { backgroundColor: t.surface }]}>
        <Ionicons name="key-outline" size={16} color={saved ? t.accent : t.muted} style={styles.tokenIcon} />
        <TextInput
          disableFullscreenUI
          value={draft}
          onChangeText={setDraft}
          onEndEditing={() => commit()}
          placeholder="See server's instructions"
          placeholderTextColor={t.muted}
          secureTextEntry={hidden}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="done"
          style={[styles.seedInput, { color: t.fg }]}
        />
        {(!!draft || !!saved) && (
          <Pressable
            pressRetentionOffset={RETAIN}
            onPress={() => setHidden((h) => !h)}
            hitSlop={8}
            android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
            accessibilityLabel={hidden ? 'Show token' : 'Hide token'}
            style={styles.seedClear}
          >
            <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={18} color={t.muted} />
          </Pressable>
        )}
        {!!saved && (
          <Pressable
            pressRetentionOffset={RETAIN}
            onPress={() => {
              draftRef.current = '';
              setDraft('');
              setToken(root, null).catch(() => {});
            }}
            hitSlop={8}
            android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
            accessibilityLabel="Clear Titan token"
            style={styles.seedClear}
          >
            <Ionicons name="close" size={18} color={t.muted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

function RequestBanner({ t, request, host }: { t: Theme; request: { status: number; meta: string }; host: string }) {
  const title =
    request.status === 60
      ? `${host} wants an identity`
      : request.status === 61
        ? 'Not allowed with this identity'
        : 'Identity not accepted';
  return (
    <Card t={t} tone="primary">
      <View style={styles.bannerTitle}>
        <Ionicons name="key-outline" size={18} color={t.onPrimaryContainer} />
        <Text style={[styles.bannerText, { color: t.onPrimaryContainer, fontWeight: '500' }]}>{title}</Text>
      </View>
    </Card>
  );
}

function IdentityRow({
  t,
  identity,
  inUse,
  expanded,
  onToggleExpanded,
  url,
  onUseHere,
  onRemoveSite,
  onError,
}: {
  t: Theme;
  identity: Identity;
  inUse: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  url: string;
  onUseHere: (on: boolean) => void;
  onRemoveSite: (scope: string) => void;
  onError: (message: string | null) => void;
}) {
  const ids = useIdentities();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(identity.name);
  const [saved, setSaved] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const expired = identity.expires < Date.now();

  const exportIt = async () => {
    try {
      const file = await exportToFile(identity.name, await ids.exportPem(identity.id));
      if (file) setSaved(file);
    } catch (e: any) {
      onError(String(e?.message ?? e));
    }
  };
  const deleteIt = () => setConfirmDelete(true);
  const commitName = () => {
    if (name.trim()) ids.rename(identity.id, name.trim());
    setRenaming(false);
  };

  return (
    <View style={[styles.rowClip, { backgroundColor: inUse ? t.accentSoft : 'transparent' }]}>
      <View style={styles.row}>
        <Pressable
          pressRetentionOffset={RETAIN}
          onPress={onToggleExpanded}
          android_ripple={{ color: t.ripple }}
          style={styles.rowMain}
        >
          <View style={[styles.avatar, { backgroundColor: inUse ? t.accent : t.primaryContainer }]}>
            <Ionicons
              name={inUse ? 'person' : 'person-outline'}
              size={20}
              color={inUse ? t.onAccent : t.onPrimaryContainer}
            />
          </View>
          {renaming ? (
            <TextInput
              disableFullscreenUI
              value={name}
              onChangeText={setName}
              autoFocus
              selectTextOnFocus
              onSubmitEditing={commitName}
              onBlur={commitName}
              returnKeyType="done"
              style={[styles.renameField, { color: t.fg, borderColor: t.accent }]}
            />
          ) : (
            <View style={styles.rowText}>
              <Text numberOfLines={1} style={[styles.rowTitle, { color: inUse ? t.onAccentSoft : t.fg }]}>
                {identity.name}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.rowDetail, { color: expired ? t.error : inUse ? t.onAccentSoft : t.muted }]}
              >
                {expired ? `Expired · ${usedOn(identity.scopes)}` : usedOn(identity.scopes)} · Added {new Date(identity.created).toLocaleDateString()}
              </Text>
            </View>
          )}
        </Pressable>
        <M3Switch t={t} value={inUse} onChange={onUseHere} label={`Use ${identity.name} on this page`} />
      </View>

      {expanded && (
        <View style={styles.detail}>
          {identity.misfinAddress && <Text style={[styles.rowDetail, { color: t.accent }]}>Misfin · {identity.misfinAddress}</Text>}
          <View style={[styles.sites, { backgroundColor: t.bg }]}>
            {identity.scopes.length === 0 ? (
              <Text style={[styles.sitesEmpty, { color: t.muted }]}>Not active on any capsule</Text>
            ) : (
              identity.scopes.map((scope, i) => (
                <SiteRow
                  key={scope}
                  t={t}
                  scope={scope}
                  here={scopeCoversUrl(url, scope)}
                  divider={i > 0}
                  onRemove={() => onRemoveSite(scope)}
                />
              ))
            )}
          </View>
          {saved && <Text style={[styles.saved, { color: t.muted }]}>Saved {saved}</Text>}
          {confirmDelete ? (
            <View style={[styles.deleteConfirm, { backgroundColor: t.surface }]}>
              <Text style={[styles.deleteTitle, { color: t.fg }]}>Delete “{identity.name}”?</Text>
              <Text style={[styles.rowDetail, { color: t.muted }]}>Capsules that know this identity won’t recognise it again.</Text>
              <View style={styles.actions}>
                <Button t={t} variant="text" label="Cancel" onPress={() => setConfirmDelete(false)} />
                <Button t={t} variant="text" label="Delete" danger onPress={() => ids.remove(identity.id)} />
              </View>
            </View>
          ) : (
            <View style={styles.actions}>
              <Button t={t} variant="text" label="Rename" onPress={() => setRenaming(true)} />
              <Button t={t} variant="text" label="Export" onPress={exportIt} />
              <Button t={t} variant="text" label="Delete" danger onPress={deleteIt} />
            </View>
          )}
        </View>
      )}
    </View>
  );
}

/** A capsule an identity is active on: host first, path quieter, a tag if it covers this page. */
function SiteRow({
  t,
  scope,
  here,
  divider,
  onRemove,
}: {
  t: Theme;
  scope: string;
  here: boolean;
  divider: boolean;
  onRemove: () => void;
}) {
  const { host, path } = displayUrl(scope);
  return (
    <View style={[styles.site, divider && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }]}>
      <View style={[styles.siteIcon, { backgroundColor: t.accentSoft }]}>
        <Text style={[styles.siteInitial, { color: t.onAccentSoft }]}>{host.charAt(0).toUpperCase()}</Text>
      </View>
      <View style={styles.flex}>
        <Text numberOfLines={1} style={[styles.siteHost, { color: t.fg }]}>
          {host}
          <Text style={{ color: t.muted, fontWeight: '400' }}>{path.replace(/\/$/, '')}</Text>
        </Text>
        {here && <Text style={[styles.siteHere, { color: t.accent }]}>Current page</Text>}
      </View>
      <Pressable
        pressRetentionOffset={RETAIN}
        hitSlop={8}
        onPress={onRemove}
        android_ripple={{ color: t.ripple, borderless: true, radius: 18 }}
        accessibilityRole="button"
        accessibilityLabel={`Stop using on ${host}${path}`}
        style={styles.siteRemove}
      >
        <Ionicons name="close" size={18} color={t.muted} />
      </Pressable>
    </View>
  );
}

/**
 * A new identity: generated here, or an existing one imported (its PEM text entered
 * in the fields, or PEM files).
 */
function CreateForm({
  t,
  onCreate,
  onImport,
  onPaste,
}: {
  t: Theme;
  onCreate: (name: string, years: number, misfinAddress?: string) => Promise<void>;
  onImport: () => void;
  onPaste: (cert: string, key: string, name: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<'create' | 'paste'>('create');
  const [name, setName] = useState('');
  const [years, setYears] = useState<'1' | '5' | '20'>('5');
  const [misfinAddress, setMisfinAddress] = useState('');
  const [certText, setCertText] = useState('');
  const [keyText, setKeyText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  const submit = () => {
    if (mode === 'create') {
      if (!name.trim()) return setError('Needs a username.');
      return run(() => onCreate(name.trim(), Number(years), misfinAddress.trim() || undefined));
    }
    if (!name.trim()) return setError('Name this identity.');
    // Either field may hold both blocks; read them together.
    return run(() => {
      const { cert, key } = pemParts(`${certText}\n${keyText}`);
      return onPaste(cert, key, name.trim());
    });
  };
  const pemField = [styles.field, styles.pemField, { color: t.fg, backgroundColor: t.surface }];

  return (
    <View style={styles.form}>
      <Segmented
        t={t}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setError(null);
        }}
        options={[
          ['create', 'Generate'],
          ['paste', 'Import'],
        ]}
      />
      <TextInput
        disableFullscreenUI
        value={name}
        onChangeText={setName}
        // Generated certificates use this as CN; imported certificates use it as the local label.
        placeholder={mode === 'create' ? 'Username' : 'Identity name'}
        placeholderTextColor={t.muted}
        style={[styles.field, { color: t.fg, backgroundColor: t.surface }]}
        onSubmitEditing={mode === 'create' ? submit : undefined}
        returnKeyType={mode === 'create' ? 'done' : 'next'}
      />
      {mode === 'create' ? (
        <>
          <TextInput
            disableFullscreenUI
            value={misfinAddress}
            onChangeText={setMisfinAddress}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Misfin address (optional)"
            placeholderTextColor={t.muted}
            style={[styles.field, { color: t.fg, backgroundColor: t.surface }]}
          />
          <Segmented
            t={t}
            value={years}
            onChange={setYears}
            options={[
              ['1', '1 year'],
              ['5', '5 years'],
              ['20', '20 years'],
            ]}
          />
        </>
      ) : (
        <>
          <TextInput
            disableFullscreenUI
            value={certText}
            onChangeText={setCertText}
            placeholder="-----BEGIN CERTIFICATE-----"
            placeholderTextColor={t.muted}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            style={pemField}
          />
          <TextInput
            disableFullscreenUI
            value={keyText}
            onChangeText={setKeyText}
            placeholder="-----BEGIN PRIVATE KEY-----"
            placeholderTextColor={t.muted}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            style={pemField}
          />
        </>
      )}
      {error && <Text style={[styles.error, { color: t.error }]}>{error}</Text>}
      <View style={[styles.formActions, mode === 'create' && styles.formActionsEnd]}>
        {mode === 'create' ? (
          <Button t={t} label={busy ? 'Creating…' : 'Create'} icon="add" loading={busy} onPress={submit} />
        ) : (
          <>
            <Button t={t} variant="text" label="Import PEM file" icon="document-outline" onPress={onImport} disabled={busy} />
            <Button
              t={t}
              label={busy ? 'Adding…' : 'Add'}
              icon="add"
              loading={busy}
              disabled={!certText.trim() && !keyText.trim()} // both blocks may be in one field
              onPress={submit}
            />
          </>
        )}
      </View>
    </View>
  );
}

/** How many capsules an identity is in use on. */
function usedOn(scopes: string[]): string {
  if (!scopes.length) return 'Not used yet';
  return `Used in ${scopes.length} ${scopes.length === 1 ? 'capsule' : 'capsules'}`;
}

const styles = StyleSheet.create({
  seed: { marginTop: 10, paddingTop: 12, paddingHorizontal: 8, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  seedLabel: { fontSize: 12, fontWeight: '500', letterSpacing: 0.4 },
  seedField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 24,
    paddingLeft: 14,
    paddingRight: 6,
    height: 48,
  },
  swatch: { width: 16, height: 16, borderRadius: 8 },
  seedInput: { flex: 1, fontSize: 15, height: 48, paddingLeft: 4 },
  seedClear: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  token: { marginTop: 8, paddingHorizontal: 8, gap: 8 },
  tokenIcon: { marginRight: 2 },
  shrink: { flexShrink: 1 }, // lets the list scroll inside the section's maxHeight
  body: { paddingHorizontal: 12, paddingBottom: 14, gap: 6 },
  bannerTitle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bannerText: { fontSize: 15, lineHeight: 21 },
  rowClip: { borderRadius: 20, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingRight: 12 },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 10,
  },
  avatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1 },
  rowTitle: { fontSize: 16, fontWeight: '500' },
  rowDetail: { fontSize: 13, marginTop: 2 },
  renameField: { flex: 1, fontSize: 16, borderBottomWidth: 2, paddingVertical: 4 },
  detail: { paddingHorizontal: 16, paddingBottom: 4, gap: 6 },
  sites: { borderRadius: 16, overflow: 'hidden' },
  sitesEmpty: { fontSize: 14, padding: 14 },
  site: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 12, paddingRight: 4, paddingVertical: 8 },
  siteIcon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  siteInitial: { fontSize: 13, fontWeight: '600' },
  siteHost: { fontSize: 15, fontWeight: '500' },
  siteHere: { fontSize: 12, fontWeight: '500', marginTop: 1 },
  siteRemove: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  saved: { fontSize: 13 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', marginHorizontal: -8 },
  deleteConfirm: { borderRadius: 12, padding: 12, gap: 4 },
  deleteTitle: { fontSize: 16, fontWeight: '500' },
  form: { gap: 10, paddingHorizontal: 8 },
  formActions: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 2 },
  formActionsEnd: { justifyContent: 'flex-end' }, // a lone Create sits on the right
  field: { minHeight: 48, borderRadius: 12, paddingHorizontal: 14, fontSize: 15 },
  pemField: { maxHeight: 120, paddingVertical: 12, fontFamily: 'monospace', fontSize: 12, textAlignVertical: 'top' },
  error: { fontSize: 13, paddingHorizontal: 8 },
  flex: { flex: 1 },
});
