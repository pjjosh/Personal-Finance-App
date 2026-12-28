import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { categoryIcon, ListRow } from '../../components/ListRow';
import { Action, AppText, CacheNotice, EmptyState, ErrorState, LoadingState } from '../../components/ui';
import { activityKey, type ActivityFilters, allActivity } from '../../repositories/activity';
import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { type Entry, getActivity, pageSize } from '../../repositories/ledger';
import { spacing, typography } from '../../theme/styles';
import { useTheme } from '../../theme/ThemeProvider';
import { useConnectedData } from '../connect/use-connected-data';
import { flowLabel } from './EntryRow';

const day = new Intl.DateTimeFormat('en-US', {
  weekday: 'long', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});

function LedgerRow({ entry, divider, preview }: { entry: Entry; divider: boolean; preview: boolean }) {
  const flow = flowLabel(entry);
  const category = entry.category || 'Uncategorized';
  const icon = entry.flow === 'transfer' ? 'activity' : entry.flow === 'income' ? 'income'
    : entry.flow === 'investment' ? 'budget' : categoryIcon(category);
  const status = [entry.pending && 'Pending', entry.excluded_from_budget && 'Excluded', entry.review && 'Review']
    .filter(Boolean).join(' · ');
  const subtitle = [flow !== 'Expense' && flow, category !== flow && category, entry.account].filter(Boolean).join(' · ');
  const positive = BigInt(entry.amount) > 0n;
  const value = (positive ? '+' : '') + formatBalance(entry.amount, entry.currency);
  return <ListRow icon={icon} title={entry.merchant} divider={divider} value={value} positive={positive}
    subtitle={preview ? subtitle + ' · ' + entry.date : subtitle} status={status}
    label={[entry.merchant, entry.date, subtitle, !entry.pending && 'Posted', status, value].filter(Boolean).join(', ')}
    href={{ pathname: '/connected-transaction/[id]', params: { id: entry.id } }} />;
}

// The review query returns the full filtered count, even beyond the current
// page. Reuse its normal cache key so offline counts cover the saved window.
function ReviewCount({ filters }: { filters: ActivityFilters }) {
  const key = useMemo(() => activityKey(0, { ...filters, review: true }), [filters]);
  const read = useCallback((mode: ConnectionMode, signal: AbortSignal) => getActivity(mode, signal, key), [key]);
  const { data, failed, cached, online } = useConnectedData(key, read);
  return data && !failed && (!cached || !online) ? ' · ' + data.count : null;
}

export function FeedSelector({ filters, onReview, result }: {
  filters: ActivityFilters; onReview: (review: boolean) => void; result?: { rows: Entry[]; count: number };
}) {
  const { styles, colors } = useTheme();
  const count = !result ? null : filters.review ? result.count :
    result.rows.length === result.count ? result.rows.filter(row => row.review).length : undefined;
  return <View style={{ flexDirection: 'row', gap: spacing.sm }}>
    {[false, true].map(review => {
      const selected = filters.review === review;
      const label = review ? 'Needs review' : 'All activity';
      return <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected }}
        onPress={() => onReview(review)} style={[styles.action, { flex: 1, paddingHorizontal: spacing.xs,
          backgroundColor: colors.surface }, selected && styles.actionPrimary]}>
        <Text style={[styles.choiceText, { textAlign: 'center' }, selected && styles.actionPrimaryText]}>
          {label}{review && (count === undefined ? <ReviewCount filters={filters} /> : count !== null && ' · ' + count)}
        </Text>
      </Pressable>;
    })}
  </View>;
}

export function ActivityResults({ filters = allActivity, preview = false, onReview }: {
  filters?: ActivityFilters; preview?: boolean; onReview?: (review: boolean) => void;
}) {
  const { colors } = useTheme();
  const [page, setPage] = useState(0);
  const key = useMemo(() => activityKey(page, filters), [filters, page]);
  const read = useCallback((mode: ConnectionMode, signal: AbortSignal) => getActivity(mode, signal, key), [key]);
  const { data, state, failed, reload, cached, online, fetchedAt } = useConnectedData(key, read);
  const offset = page * pageSize;
  const filtered = Object.values(filters).some(Boolean);
  const rows = data?.rows.slice(0, preview ? 5 : pageSize);
  const empty = page ? 'No transactions on this page.' : filters.review ? 'No transactions need review in this view.' :
    filtered ? 'No transactions match your filters.' : cached ? 'No saved transactions.' : 'No transactions yet.';
  return <View style={{ gap: preview ? 0 : spacing.md }}>
    {onReview && <FeedSelector filters={filters} onReview={onReview} result={failed ? undefined : data} />}
    {state?.mode === 'sandbox' && <AppText variant="muted">Sandbox activity</AppText>}
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {online && failed && <ErrorState>Could not refresh transactions.</ErrorState>}
    {!data && !failed && <LoadingState label="Loading transactions…" />}
    {(cached || !online) && <AppText variant="muted">Recent activity only · Up to 90 days and 5,000 transactions. Reconnect for full history.</AppText>}
    {page > 0 && <Action label="Newer transactions" onPress={() => setPage(page - 1)} />}
    {rows?.length === 0 && !failed && <EmptyState>{empty}</EmptyState>}
    {!!rows?.length && <View>
      {rows.map((entry, index) => <View key={entry.id}>
        {!preview && entry.date !== rows[index - 1]?.date &&
          <Text accessibilityRole="header" style={{ fontWeight: '600', color: colors.textMuted,
            fontSize: typography.support, marginTop: index ? spacing.lg : spacing.xs, marginBottom: spacing.xs }}>
            {day.format(new Date(entry.date + 'T12:00:00Z'))}
          </Text>}
        <LedgerRow entry={entry} preview={preview}
          divider={preview ? index < rows.length - 1 : rows[index + 1]?.date === entry.date} />
      </View>)}
    </View>}
    {data && !preview && data.rows.length > 0 && <AppText variant="muted">
      {data.count === 1 ? '1 transaction' : `${offset + 1}–${offset + data.rows.length} of ${data.count} transactions`}
    </AppText>}
    {!preview && data && offset + data.rows.length < data.count &&
      <Action label="Older transactions" onPress={() => setPage(page + 1)} />}
    {online && (!preview || failed) && <Action label={failed ? 'Retry transactions' : 'Refresh activity'} onPress={reload} />}
  </View>;
}
