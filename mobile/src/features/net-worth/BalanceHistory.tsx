import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { minimumTouchTarget, radius, spacing } from '../../theme/styles';
import { useTheme } from '../../theme/ThemeProvider';
import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { getNetWorth, type HistoryRange, ranges } from '../../repositories/net-worth';
import { useConnectedData } from '../connect/use-connected-data';
import { CacheNotice, Action, Card, Amount, LinkText, LoadingState } from '../../components/ui';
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
  const hero = !accountId && !compact;
  const stale = staleBalance(report?.oldest, viewedAt);
  const controls = <View style={local.ranges}>
    {ranges.map(value => <Pressable key={value} accessibilityRole="button"
      accessibilityState={{ selected: range === value }} onPress={() => setRange(value)}
      style={[local.range, !hero && { borderWidth: 1, borderColor: colors.border },
        range === value && (hero ? { backgroundColor: colors.mint } : styles.selected)]}>
      <Text style={[styles.choiceText, hero && { color: range === value ? colors.hero : colors.onHeroMuted }]}>{value}</Text>
    </Pressable>)}
  </View>;
  const note = compact ? styles.muted : styles.heroNote;
  return <View style={{ gap: spacing.sm }}>
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {accountId && !online && failed && range !== '1M' && <Action label="Return to one month" onPress={() => setRange('1M')} />}
    {online && failed && <Card>
      <Text accessibilityRole="alert" style={styles.error}>Could not refresh balance history. Values may be out of date.</Text>
      <Action label="Retry balance history" onPress={reload} />
    </Card>}
    {!report && !failed && <LoadingState label="Loading balances…" />}
    {hero && failed && !report && <Card hero>{controls}</Card>}
    {!accountId && report && <View style={[styles.card, styles.hero,
      compact ? { backgroundColor: colors.primarySoft, borderColor: colors.primarySoft, padding: spacing.lg, gap: spacing.xs }
        : { padding: spacing.lg, paddingBottom: spacing.sm, gap: spacing.xs }]}>
      <Text style={compact ? styles.muted : styles.heroLabel}>{state?.mode === 'sandbox' ? 'Sandbox net worth' : 'Net worth'}</Text>
      {!report.accounts ? <Text style={note}>No visible connected accounts.</Text> : <>
        {report.total === null || !report.currency ? <Text style={note}>Balance unavailable</Text>
          : compact ? <Text style={[styles.heroValue, { color: colors.text }]}>{formatBalance(report.total, report.currency)}</Text>
          : <Amount variant="heroValue">{formatBalance(report.total, report.currency)}</Amount>}
        {report.included < report.accounts ? <Text style={note}>
          Partial total · {report.included} of {report.accounts} accounts have a known {report.currency} balance.
        </Text> : compact && <Text style={note}>{report.accounts} connected {report.accounts === 1 ? 'account' : 'accounts'}</Text>}
        {report.included > 0 && (!report.oldest || stale) && <Text style={note}>{report.oldest
          ? 'Balances may be stale · Oldest balance ' + new Date(report.oldest).toLocaleDateString()
          : 'Some balance dates are unknown.'}</Text>}
        {hero && <>
          <BalanceChart key={range} report={report} range={range} />
          {controls}
        </>}
        {compact && report.total !== null && <View style={styles.sectionHeading}>
          <Text style={styles.muted}><Text>Assets</Text> {formatBalance(report.assets, report.currency)}</Text>
          <Text style={styles.muted}><Text>Liabilities</Text> {formatBalance(report.liabilities, report.currency)}</Text>
        </View>}
      </>}
    </View>}
    {hero && report?.accounts === 0 && <LinkText href="/accounts">Check accounts and connections</LinkText>}
    {accountId && report && report.accounts > 0 && <Card>
      {controls}
      <BalanceChart key={range} report={report} />
    </Card>}
  </View>;
}

const local = StyleSheet.create({
  ranges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  range: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', minWidth: minimumTouchTarget, minHeight: minimumTouchTarget,
    borderRadius: radius.control },
});
