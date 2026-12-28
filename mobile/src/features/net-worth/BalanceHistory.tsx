import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { minimumTouchTarget, radius, spacing } from '../../theme/styles';
import { useTheme } from '../../theme/ThemeProvider';
import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { getNetWorth, type HistoryRange, ranges } from '../../repositories/net-worth';
import { useConnectedData } from '../connect/use-connected-data';
import { CacheNotice, Action, Card, Amount, Metric } from '../../components/ui';
import { BalanceChart } from './BalanceChart';
import { staleBalance } from './model';

export function BalanceHistory({ accountId, compact = false }: { accountId?: string; compact?: boolean }) {
  const { styles, colors } = useTheme();
  const [range, setRange] = useState<HistoryRange>('1M');
  const read = useCallback(async (mode: ConnectionMode, signal: AbortSignal) => ({
    range, accountId, report: await getNetWorth(mode, signal, range, accountId),
  }), [range, accountId]);
  const { data, failed, reload, state, fetchedAt, cached, online, viewedAt } = useConnectedData(['balance', accountId ?? null, range], read);
  const report = data?.accountId === accountId ? data?.report : undefined;
  const ready = data?.range === range && report;
  const showChart = !compact && report && report.accounts > 0;
  const stale = staleBalance(report?.oldest, viewedAt);
  return <View style={{ gap: spacing.md }}>
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {!online && failed && range !== '1M' && <Action label="Return to one month" onPress={() => setRange('1M')} />}
    {online && failed && <Card>
      <Text accessibilityRole="alert" style={styles.error}>Could not refresh balance history. Values may be out of date.</Text>
      <Action label="Retry balance history" onPress={reload} />
    </Card>}
    {!report && !failed && <Text style={styles.muted}>Loading balances…</Text>}
    {report && !accountId && <Card hero>
      <Text style={styles.heroLabel}>{state?.mode === 'sandbox' ? 'Sandbox net worth' : 'Net worth'}</Text>
      {!report.accounts ? <Text style={styles.heroNote}>No visible connected accounts.</Text> : <>
        <Amount variant="heroValue">{formatBalance(report.total, report.currency)}</Amount>
        {report.included < report.accounts && <Text style={styles.heroNote}>
          Partial total · {report.included} of {report.accounts} accounts have a known {report.currency} balance.
        </Text>}
        {report.included > 0 && <Text style={styles.heroNote}>{report.oldest
          ? (stale ? 'Balances may be stale · ' : '') + 'Oldest balance ' + new Date(report.oldest).toLocaleDateString()
          : 'Some balance dates are unknown.'}</Text>}
      </>}
    </Card>}
    {compact && report?.total != null && <View style={styles.metrics}>
      <Metric label="Assets" value={formatBalance(report.assets, report.currency)} />
      <Metric label="Liabilities" value={formatBalance(report.liabilities, report.currency)} />
    </View>}
    {showChart && <Card>
      <View style={local.ranges}>
        {ranges.map(value => <Pressable key={value} accessibilityRole="button"
          accessibilityState={{ selected: range === value }} onPress={() => setRange(value)}
          style={[local.range, { borderColor: colors.border }, range === value && styles.selected]}>
          <Text style={styles.choiceText}>{value}</Text>
        </Pressable>)}
      </View>
      {ready ? <BalanceChart key={range} report={report} /> :
        !failed && <Text style={styles.muted}>Loading history…</Text>}
    </Card>}
  </View>;
}

const local = StyleSheet.create({
  ranges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  range: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', minWidth: minimumTouchTarget, minHeight: minimumTouchTarget,
    borderRadius: radius.control, borderWidth: 1 },
});
