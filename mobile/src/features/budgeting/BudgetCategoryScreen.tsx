import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { getBudgetActivity, getBudgetMonth } from '../../repositories/budgets';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import { pageSize } from '../../repositories/ledger';
import { useConnectedData } from '../connect/use-connected-data';
import { EntryRow } from '../finance/EntryRow';
import { CacheNotice, Action, Card, LoadingState, Screen, Section } from '../../components/ui';
import { CategoryTotals } from './Summary';
import { labelMonth, shiftMonth } from './model';

export function BudgetCategoryScreen() {
  const { styles } = useTheme();
  const { id, month } = useLocalSearchParams<{ id: string; month: string }>();
  const [page, setPage] = useState(0);
  const read = useCallback(async (mode: ConnectionMode, signal: AbortSignal) => {
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])-01$/.test(month)) throw new Error('Invalid month');
    const report = await getBudgetMonth(mode, signal, month);
    const line = report.categories.find((item) => item.id === id);
    if (!line) throw new Error('Unknown category');
    const rows = await getBudgetActivity(mode, signal, month, shiftMonth(month, 1), report.currency, id, page);
    return { line, rows, page, month, currency: report.currency };
  }, [id, month, page]);
  const { data, failed, reload, cached, online, fetchedAt } = useConnectedData(['category', id, month, page], read);
  const result = data?.line.id === id && data.month === month && data.page === page ? data : undefined;
  return <Screen title={result?.line.name ?? 'Category'} detail subtitle={result && labelMonth(result.month)}>
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {online && failed && <Text accessibilityRole="alert" style={styles.error}>Could not refresh category activity.</Text>}
    {!result && !failed && <LoadingState label="Loading transactions…" />}
    {page > 0 && <Action label="Newer transactions" onPress={() => setPage(page - 1)} />}
    {cached && <Text style={styles.muted}>Only saved recent transactions are listed. Category totals cover the full month.</Text>}
    {result && <>
      <Card><CategoryTotals line={result.line} currency={result.currency} /></Card>
      <Section title="Contributing transactions">
        {!result.rows.length && <Text style={styles.muted}>No contributing transactions on this page.</Text>}
        {result.rows.slice(0, pageSize).map((entry) => <EntryRow key={entry.portion_id ?? entry.id} entry={entry} />)}
        {result.rows.length > pageSize && <Action label="Older transactions" onPress={() => setPage(page + 1)} />}
      </Section>
    </>}
    <Action label={failed ? 'Retry' : 'Refresh activity'} onPress={reload} />
  </Screen>;
}
