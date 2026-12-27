import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Switch, Text, TextInput } from 'react-native';

import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { type Entry, getDetail, saveLedger } from '../../repositories/ledger';
import { useFinance } from '../connect/FinanceProvider';
import { useConnectedData } from '../connect/use-connected-data';
import { TransactionRecurring } from '../recurring/RecurringEditor';
import { EntryRow, flowLabel } from './ConnectedActivityScreen';
import { CacheNotice, Action, Card, ChoiceList, HeroValue, LinkText, Screen, Section, styles } from './ui';

type Detail = NonNullable<Awaited<ReturnType<typeof getDetail>>>;
const flows = ['auto', 'expense', 'income', 'transfer', 'investment', 'adjustment'].map((value) => ({
  value, label: value === 'auto' ? 'Automatic' : value.charAt(0).toUpperCase() + value.slice(1),
}));

export function ConnectedDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const read = useCallback((mode: ConnectionMode, signal: AbortSignal) => getDetail(mode, signal, id), [id]);
  const { data, state, failed, reload, cached, online, fetchedAt, readOnly } = useConnectedData(['detail', id], read);
  if (!data || !state || data.entry.id !== id) {
    return <Screen title="Transaction" detail>
      <Text style={styles.muted}>{failed && !online ? 'This transaction is not saved on this device.' : failed ? 'Unable to load transaction.' : data === null ?
        'This transaction is no longer available. A posted entry may have replaced it.' : 'Loading…'}</Text>
      <Action label="Refresh" onPress={reload} />
      <LinkText href="/connected-activity">Open connected activity</LinkText>
    </Screen>;
  }
  const { entry } = data;
  return (
    <Screen title={entry.merchant} subtitle={entry.account} detail>
      <Card hero>
        <Text style={styles.heroLabel}>{entry.pending ? 'Pending' : 'Posted'} · {entry.date}</Text>
        <HeroValue>{formatBalance(entry.amount, entry.currency)}</HeroValue>
        <Text style={styles.heroNote}>{flowLabel(entry)} · {entry.category ?? 'Uncategorized'}</Text>
      </Card>
      <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
      {online && failed && <Text accessibilityRole="alert" style={styles.error}>Could not refresh. Check your connection.</Text>}
      {online && failed && <Action label="Retry transaction" onPress={reload} />}
      {!readOnly && !entry.pending && <TransactionRecurring key={entry.id + entry.updated_at} entry={entry} />}
      <Editor key={entry.id + entry.updated_at} detail={data} mode={state.mode} reload={reload} readOnly={readOnly} />
    </Screen>
  );
}

function Editor({ detail: { entry, options, related }, mode, reload, readOnly }: {
  detail: Detail; mode: ConnectionMode; reload: () => void; readOnly: boolean;
}) {
  const { store } = useFinance();
  const initialCategory = entry.category_source === 'manual' ? entry.category_id ?? '' : '';
  const initialFlow = entry.cashflow_source === 'manual' ? entry.flow : 'auto';
  const [category, setCategory] = useState(initialCategory);
  const [flow, setFlow] = useState(initialFlow);
  const [merchant, setMerchant] = useState(entry.override ?? '');
  const [note, setNote] = useState(entry.note ?? '');
  const [excluded, setExcluded] = useState(entry.excluded_from_budget);
  const dirty = excluded !== entry.excluded_from_budget || category !== initialCategory || flow !== initialFlow ||
    merchant !== (entry.override ?? '') || note !== (entry.note ?? '');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function apply(action: 'edit' | 'confirm' | 'reject' | 'unlink', other?: Entry) {
    if (readOnly || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await saveLedger(mode, action, entry, other ? { other: other.id, otherVersion: other.updated_at } :
        action === 'edit' ? { category: category || null, merchant, note, flow, excluded } : {});
      store?.changed('ledger');
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }
  // Keep unsaved inputs mounted across connectivity changes for the same edit version.
  if (readOnly) return <Card>
    <Text style={styles.body}>{entry.description ?? entry.merchant}</Text>
    {!!entry.note && <Text style={styles.body}>{entry.note}</Text>}
    <Text style={styles.muted}>Read only · Refresh online to edit this transaction.</Text>
    {dirty && <Text style={styles.muted}>You have unsaved changes. Stay on this page to keep your draft.</Text>}
  </Card>;
  return <>
    <Card>
      {entry.description && <Text style={styles.body}>{entry.description}</Text>}
      <Text style={styles.muted}>Category source · {entry.category_source ?? 'Unknown'}</Text>
      <Text style={styles.muted}>Type source · {entry.cashflow_source.replaceAll('_', ' ')}</Text>
      <LinkText href={{ pathname: '/category-rules', params: { source: entry.id } }}>Create rule from transaction</LinkText>
    </Card>
    {dirty && (related.length > 0 || entry.transfer_group_id) && (
      <Text style={styles.muted}>Save your edits before changing transfer links.</Text>
    )}
    {entry.transfer_group_id ? <Section title="Linked transfer">
      <Card>
        {entry.transfer_conflict && <Text style={styles.error}>The other side changed or disappeared. Review this link.</Text>}
        {related.map((item) => <EntryRow key={item.id} entry={item} />)}
        <Text style={styles.muted}>Unlinking keeps both entries marked as transfers. You can then change each type.</Text>
        <Action label="Unlink transfer" disabled={busy || dirty} onPress={() => apply('unlink')} />
      </Card>
    </Section> : related.length > 0 && <Section title="Possible transfers">
      {related.map((item) => <Card key={item.id}>
        <EntryRow entry={item} />
        <Action label="Confirm transfer" disabled={busy || dirty} onPress={() => apply('confirm', item)} />
        <Action label="Reject match" disabled={busy || dirty} onPress={() => apply('reject', item)} />
      </Card>)}
    </Section>}
    <Section title="Edit transaction">
      <Card>
        <ChoiceList label="Category" selected={category} onSelect={setCategory}
          options={[{ value: '', label: 'Automatic' }, ...options]} />
        {!entry.transfer_group_id && <ChoiceList label="Cashflow type" options={flows} selected={flow} onSelect={setFlow} />}
        <Text style={styles.inputLabel}>Exclude from budget and savings</Text>
        <Switch accessibilityLabel="Exclude from budget and savings" value={excluded} onValueChange={setExcluded} disabled={busy} />
        <Text style={styles.inputLabel}>Merchant override</Text>
        <TextInput accessibilityLabel="Merchant override" value={merchant} onChangeText={setMerchant}
          style={styles.input} maxLength={160} placeholder={entry.original_merchant ?? 'Original merchant'} />
        <Text style={styles.inputLabel}>Note</Text>
        <TextInput accessibilityLabel="Note" value={note} onChangeText={setNote} multiline maxLength={2000} style={styles.input} />
        {failed && <Text accessibilityRole="alert" style={styles.error}>Could not save. Retry or refresh to check for changes.</Text>}
        {failed && <Action label="Discard draft and refresh" onPress={() => {
          setExcluded(entry.excluded_from_budget);
          setCategory(initialCategory);
          setFlow(initialFlow);
          setMerchant(entry.override ?? '');
          setNote(entry.note ?? '');
          setFailed(false);
          reload();
        }} />}
        <Action label={busy ? 'Saving…' : 'Save changes'} disabled={busy} emphasis onPress={() => apply('edit')} />
      </Card>
    </Section>
  </>;
}
