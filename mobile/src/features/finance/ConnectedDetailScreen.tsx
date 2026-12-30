import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import { type Entry, getDetail, saveLedger } from '../../repositories/ledger';
import { useFinance } from '../connect/FinanceProvider';
import { useConnectedData } from '../connect/use-connected-data';
import { TransactionRecurring } from '../recurring/RecurringEditor';
import { IconTile, ListRow } from '../../components/ListRow';
import { dateLabel } from '../net-worth/model';
import type { CategoryOption } from '../../repositories/categories';
import { CategoryForm } from './CategoriesScreen';
import { ReimbursementEditor } from './ReimbursementEditor';
import { EntryRow, entryIcon, flowLabel, signedAmount } from './EntryRow';
import { CacheNotice, Action, Amount, Card, ChoiceList, LoadingState, LinkText, Screen, Section, Input, Toggle } from '../../components/ui';

type Detail = NonNullable<Awaited<ReturnType<typeof getDetail>>>;
const flows = ['auto', 'expense', 'income', 'transfer', 'investment', 'adjustment'].map((value) => ({
  value, label: value === 'auto' ? 'Automatic' : value.charAt(0).toUpperCase() + value.slice(1),
}));

export function ConnectedDetailScreen() {
  const { styles, colors } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const read = useCallback((mode: ConnectionMode, signal: AbortSignal) => getDetail(mode, signal, id), [id]);
  const { data, state, failed, reload, cached, online, fetchedAt, readOnly } = useConnectedData(['detail', id], read);
  if (!data || !state || data.entry.id !== id) {
    return <Screen title="Transaction" detail>
      {failed ? <Text accessibilityRole="alert" style={styles.error}>{online ? 'Unable to load transaction.' :
        'This transaction is not saved on this device.'}</Text> : data === null ?
        <Text style={styles.muted}>This transaction is no longer available. A posted entry may have replaced it.</Text> :
        <LoadingState label="Loading transaction…" />}
      {online && (failed || data === null) && <Action label="Refresh" onPress={reload} />}
      <LinkText href="/transactions">Open Activity</LinkText>
    </Screen>;
  }
  const { entry } = data;
  return (
    <Screen title="Transaction" detail>
      <Card>
        <View style={styles.brandedHeading}>
          <IconTile name={entryIcon(entry)} />
          <View style={styles.rowLabel}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>{entry.merchant}</Text>
            <Text style={styles.muted}>{dateLabel(entry.date)}</Text>
          </View>
        </View>
        <Amount variant="heroValue" color={colors.text}>{signedAmount(entry)}</Amount>
        <View style={styles.sectionHeading}>
          <Text style={[styles.badge, !entry.pending && { backgroundColor: colors.primarySoft, color: colors.primary }]}>
            {entry.pending ? 'Pending' : 'Posted'}
          </Text>
          {entry.review && <Text style={styles.badge}>Needs review</Text>}
          <Text style={styles.muted}>{flowLabel(entry) + ' · ' + (entry.category ?? 'Uncategorized')}</Text>
        </View>
      </Card>
      <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
      {online && failed && <Text accessibilityRole="alert" style={styles.error}>Could not refresh. Check your connection.</Text>}
      {online && failed && <Action label="Retry transaction" onPress={reload} />}
      <Editor key={entry.id + entry.updated_at} detail={data} mode={state.mode} reload={reload} readOnly={readOnly} />
    </Screen>
  );
}

function Editor({ detail: { entry, options, related }, mode, reload, readOnly }: {
  detail: Detail; mode: ConnectionMode; reload: () => void; readOnly: boolean;
}) {
  const { styles } = useTheme();
  const { store } = useFinance();
  const initialCategory = entry.category_source === 'manual' ? entry.category_id ?? '' : '';
  const initialFlow = entry.cashflow_source === 'manual' ? entry.flow : 'auto';
  const [category, setCategory] = useState(initialCategory);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CategoryOption[]>([]);
  const choices = [...options, ...created.filter(c => !options.some(o => o.value === c.value))];
  const [flow, setFlow] = useState(initialFlow);
  const [merchant, setMerchant] = useState(entry.override ?? '');
  const [note, setNote] = useState(entry.note ?? '');
  const [excluded, setExcluded] = useState(entry.excluded_from_budget);
  const dirty = excluded !== entry.excluded_from_budget || category !== initialCategory || flow !== initialFlow ||
    merchant !== (entry.override ?? '') || note !== (entry.note ?? '');
  const [assigning, setAssigning] = useState(false);
  const [editing, setEditing] = useState(false);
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
  function discard() {
    setExcluded(entry.excluded_from_budget);
    setCategory(initialCategory);
    setFlow(initialFlow);
    setMerchant(entry.override ?? '');
    setNote(entry.note ?? '');
    setFailed(false);
    setEditing(false);
  }

  const edit = readOnly || busy ? undefined : () => setEditing(true);
  const summary = <>
    <View>
      <Text accessibilityRole="header" style={styles.sectionTitle}>Details</Text>
      <ListRow icon="accounts" title="Account" subtitle={entry.account} divider
        href={{ pathname: '/connected-account/[id]', params: { id: entry.account_id } }} />
      <ListRow icon="target" title="Category" subtitle={entry.category ?? 'Uncategorized'} divider onPress={edit} />
      <ListRow icon="other" title={entry.original_merchant ? 'Original merchant' : 'Merchant'} subtitle={entry.original_merchant ?? entry.merchant} divider onPress={edit} />
      <ListRow icon="note" title="Notes" subtitle={entry.note || 'No notes'} onPress={edit} />
      {!!entry.description && <Text style={styles.muted}>{entry.description}</Text>}
    </View>
    <View>
      <Text accessibilityRole="header" style={styles.sectionTitle}>Rules &amp; treatment</Text>
      <ListRow icon="activity" title={flowLabel(entry)} divider onPress={edit}
        subtitle={'Type source · ' + entry.cashflow_source.replaceAll('_', ' ')} />
      <ListRow icon="budget" title="Exclude from budget and savings" value={entry.excluded_from_budget ? 'Yes' : 'No'}
        subtitle={'Category source · ' + (entry.category_source ?? 'Unknown')} onPress={edit} />
      {!readOnly && <ListRow icon="filters" title="Create rule from transaction"
        href={{ pathname: '/category-rules', params: { source: entry.id } }} />}
    </View>
  </>;
  const allocation = <ReimbursementEditor key="payment" entry={entry} options={choices} mode={mode} reload={reload}
    readOnly={readOnly || busy} possibleTransfer={related.length > 0} editing={assigning} setEditing={setAssigning} />;
  if (assigning) return <>
    {allocation}
    {readOnly && <Text style={styles.muted}>Read only · Reconnect to continue editing.</Text>}
  </>;
  // The draft survives temporary read-only states for this entry version.
  if (readOnly) return <>
    <Text style={styles.muted}>Read only · Refresh online to edit this transaction.</Text>
    {dirty && <Text style={styles.muted}>You have unsaved changes. Stay on this page to keep your draft.</Text>}
    {allocation}
    {summary}
  </>;
  if (creating) return <Card>
    <CategoryForm item={null} mode={mode} inline cancel={() => setCreating(false)} saved={option => {
      setCreated(previous => [...previous, option]);
      setCategory(option.value);
      setCreating(false);
      reload();
    }} />
  </Card>;
  return <>
    {!editing && allocation}
    {!editing && summary}
    {failed && <>
      <Text accessibilityRole="alert" style={styles.error}>Could not save. Retry or refresh to check for changes.</Text>
      <Action label="Discard draft and refresh" onPress={() => { discard(); reload(); }} />
    </>}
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
    {editing ? <Section title="Edit transaction">
      <Card>
        <ChoiceList disabled={busy} label="Category" selected={category} onSelect={setCategory}
          options={[{ value: '', label: 'Automatic' }, ...choices.filter(o => !o.archived || o.value === initialCategory)]} />
        <Action disabled={busy} label="New category" onPress={() => setCreating(true)} />
        {!entry.transfer_group_id && <ChoiceList disabled={busy} label="Cashflow type" options={flows} selected={flow} onSelect={setFlow} />}
        {!!entry.portions?.length && (flow !== initialFlow || excluded) &&
          <Text style={styles.muted}>Changing treatment or excluding this entry can suspend linked reimbursements.</Text>}
        <Text style={styles.inputLabel}>Exclude from budget and savings</Text>
        <Toggle accessibilityLabel="Exclude from budget and savings" value={excluded} onValueChange={setExcluded} disabled={busy} />
        <Text style={styles.inputLabel}>Merchant override</Text>
        <Input editable={!busy} accessibilityLabel="Merchant override" value={merchant} onChangeText={setMerchant}
          maxLength={160} placeholder={entry.original_merchant ?? 'Original merchant'} />
        <Text style={styles.inputLabel}>Note</Text>
        <Input editable={!busy} accessibilityLabel="Note" value={note} onChangeText={setNote} multiline maxLength={2000} />
        <Action label={busy ? 'Saving…' : 'Save changes'} disabled={busy} emphasis onPress={() => apply('edit')} />
        <Action label="Cancel" disabled={busy} onPress={discard} />
      </Card>
    </Section> : <Action label="Edit transaction" emphasis disabled={busy} onPress={() => setEditing(true)} />}
    {!entry.pending && <TransactionRecurring entry={entry} />}
  </>;
}
