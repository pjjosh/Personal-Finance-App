import { Link } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '../../components/Brand';
import { AppText, CacheNotice, ErrorState, LinkText, LoadingState, Screen } from '../../components/ui';
import { getBudgetMonth } from '../../repositories/budgets';
import { minimumTouchTarget, spacing, typography } from '../../theme/styles';
import { useTheme } from '../../theme/ThemeProvider';
import { BudgetProgress, MonthlyMetrics } from '../budgeting/Summary';
import { labelMonth, rateLabel } from '../budgeting/model';
import { useConnectedData } from '../connect/use-connected-data';
import { BalanceHistory } from '../net-worth/BalanceHistory';
import { Upcoming } from '../recurring/Upcoming';
import { useSyncSummary } from '../sync/use-sync-summary';
import { ActivityResults } from './ActivityResults';

export function HomeScreen() {
  const { styles, colors } = useTheme();
  const { data, failed, reload, state, cached, online, fetchedAt } = useConnectedData(['budget', null], getBudgetMonth);
  const sync = useSyncSummary();
  const status = <Link href="/sync-status" asChild>
    <Pressable accessibilityRole="link" accessibilityLabel={['Sync status', sync.title, sync.detail].filter(Boolean).join(', ')}
      style={{ ...styles.brandedHeading, minHeight: minimumTouchTarget }}>
      <Icon name={sync.healthy ? 'check' : 'sync'} size={16} />
      <Text style={[styles.choiceText, { color: colors.primary, flexShrink: 1 }]}>{sync.title}</Text>
    </Pressable>
  </Link>;
  return <Screen core branded title="Overview" action={status}
    subtitle={data && labelMonth(data.month) + (state?.mode === 'sandbox' ? ' · Sandbox' : '')}>
    <BalanceHistory />
    <View style={{ gap: spacing.xs }}>
      <View style={styles.sectionHeading}>
        <AppText variant="sectionTitle" accessibilityRole="header">{cached && data ? labelMonth(data.month) : 'This month'}</AppText>
        <LinkText href="/insights">Insights</LinkText>
      </View>
      <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
      {online && failed && <ErrorState retry={reload}>Could not refresh this month. Amounts may be out of date.</ErrorState>}
      {!data && !failed && <LoadingState label="Loading this month…" />}
      {data && <>
        <MonthlyMetrics report={data} />
        <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>
          Posted activity · Savings rate {rateLabel(data.rate)}
        </Text>
        <BudgetProgress report={data} preview />
      </>}
    </View>
    <View>
      <View style={styles.sectionHeading}>
        <AppText variant="sectionTitle" accessibilityRole="header">Recent activity</AppText>
        <LinkText href="/transactions">View all</LinkText>
      </View>
      <ActivityResults preview />
    </View>
    <Upcoming />
  </Screen>;
}
