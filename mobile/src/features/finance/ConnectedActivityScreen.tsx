import { useCallback, useState } from 'react';
import { Text } from 'react-native';

import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { type Entry, getActivity, pageSize } from '../../repositories/ledger';
import { useConnectedData } from '../connect/use-connected-data';
import { CacheNotice, Action, Card, ChoiceList, LinkText, Row, Screen, styles } from './ui';

export function flowLabel(entry: Entry) {
  if (entry.cashflow_source === 'card_payment') return 'Card payment';
  if (entry.flow === 'expense' && !entry.amount.startsWith('-') && entry.amount !== '0') return 'Refund';
  if (entry.flow === 'transfer') return 'Transfer';
  if (entry.flow === 'adjustment' && entry.cashflow_source === 'unclassified') return 'Unclassified';
  return entry.flow.charAt(0).toUpperCase() + entry.flow.slice(1);
}

export function EntryRow({ entry }: { entry: Entry }) {
  const badge = [entry.pending && 'Pending', entry.excluded_from_budget && 'Excluded', entry.review && 'Review'].filter(Boolean).join(' · ');
  return <Row title={entry.merchant} subtitle={[entry.date, entry.account, flowLabel(entry),
    entry.category !== 'Uncategorized' && entry.category].filter(Boolean).join(' · ')}
    badge={badge || undefined} value={formatBalance(entry.amount, entry.currency)}
    href={{ pathname: '/connected-transaction/[id]', params: { id: entry.id } }} />;
}

export function ConnectedActivityScreen() {
  const [page, setPage] = useState(0);
  const [review, setReview] = useState(false);
  const read = useCallback(async (mode: ConnectionMode, signal: AbortSignal) =>
    ({ page, review, rows: await getActivity(mode, signal, page, review) }), [page, review]);
  const { data, state, failed, reload, cached, online, fetchedAt } = useConnectedData(['activity', page, review], read);
  const rows = data?.page === page && data.review === review ? data.rows : undefined;
  return (
    <Screen title="Connected activity" detail subtitle={state && (state.mode === 'production' ? 'Chase' : 'Sandbox')}>
      <ChoiceList label="Show" selected={review ? 'review' : 'all'}
        options={[{ value: 'all', label: 'All activity' }, { value: 'review', label: 'Needs review' }]}
        onSelect={(value) => { setReview(value === 'review'); setPage(0); }} />
      <LinkText href="/recurring">Manage recurring activity</LinkText>
      <LinkText href="/category-rules">Manage category rules</LinkText>
      <Card>
        <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
        {online && failed && <Text accessibilityRole="alert" style={styles.error}>Could not refresh transactions.</Text>}
        {!rows && !failed && <Text style={styles.muted}>Loading transactions…</Text>}
        {cached && <Text style={styles.muted}>Recent activity only · Up to 90 days and 5,000 transactions. Reconnect for full history.</Text>}
        {rows?.length === 0 && <Text style={styles.muted}>{review ? 'Nothing needs review.' : 'No transactions on this page.'}</Text>}
        {page > 0 && <Action label="Newer transactions" onPress={() => setPage(page - 1)} />}
        {rows?.slice(0, pageSize).map((entry) => <EntryRow key={entry.id} entry={entry} />)}
        {rows && rows.length > pageSize && <Action label="Older transactions" onPress={() => setPage(page + 1)} />}
        <Action label={failed ? 'Retry' : 'Refresh activity'} onPress={reload} />
      </Card>
    </Screen>
  );
}
