import { useCallback, useMemo, useState } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { activityKey, type ActivityFilters, allActivity } from '../../repositories/activity';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import { getActivity, pageSize } from '../../repositories/ledger';
import { useConnectedData } from '../connect/use-connected-data';
import { EntryRow } from './EntryRow';
import { Action, CacheNotice, Card, EmptyState, ErrorState, LoadingState } from '../../components/ui';

export function ActivityResults({ filters = allActivity, preview = false }: {
  filters?: ActivityFilters; preview?: boolean;
}) {
  const { styles } = useTheme();
  const [page, setPage] = useState(0);
  const key = useMemo(() => activityKey(page, filters), [filters, page]);
  const read = useCallback((mode: ConnectionMode, signal: AbortSignal) => getActivity(mode, signal, key), [key]);
  const { data, state, failed, reload, cached, online, fetchedAt } = useConnectedData(key, read);
  const offset = page * pageSize;
  const filtered = Object.values(filters).some(Boolean);
  return <Card>
    {state?.mode === 'sandbox' && <Text style={styles.muted}>Sandbox activity</Text>}
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {online && failed && <ErrorState>Could not refresh transactions.</ErrorState>}
    {!data && !failed && <LoadingState label="Loading transactions…" />}
    {(cached || !online) && <Text style={styles.muted}>Recent activity only · Up to 90 days and 5,000 transactions. Reconnect for full history.</Text>}
    {data && !preview && data.rows.length > 0 && <Text style={styles.muted}>
      {data.count === 1 ? '1 transaction' : `${offset + 1}–${offset + data.rows.length} of ${data.count} transactions`}
    </Text>}
    {data?.rows.length === 0 && <EmptyState>
      {page ? 'No transactions on this page.' : filtered ? 'No transactions match your filters.' :
        cached ? 'No saved transactions.' : 'No transactions yet.'}
    </EmptyState>}
    {page > 0 && <Action label="Newer transactions" onPress={() => setPage(page - 1)} />}
    {data?.rows.slice(0, preview ? 5 : pageSize).map(entry => <EntryRow key={entry.id} entry={entry} />)}
    {!preview && data && offset + pageSize < data.count &&
      <Action label="Older transactions" onPress={() => setPage(page + 1)} />}
    {online && (!preview || failed) && <Action label={failed ? 'Retry transactions' : 'Refresh activity'} onPress={reload} />}
  </Card>;
}
