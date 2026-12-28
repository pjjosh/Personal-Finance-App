import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { getBudgetMonth } from '../../repositories/budgets';
import { BudgetProgress, MonthlyMetrics } from '../budgeting/Summary';
import { labelMonth } from '../budgeting/model';
import { useConnectedData } from '../connect/use-connected-data';
import { Upcoming } from '../recurring/Upcoming';
import { BalanceHistory } from '../net-worth/BalanceHistory';
import { ActivityResults } from './ActivityResults';
import { CacheNotice, Action, Card, LinkText, Row, Screen, Section } from '../../components/ui';

export function HomeScreen() {
  const { styles } = useTheme();
  const { data, failed, reload, state, cached, online, fetchedAt } = useConnectedData(['budget', null], getBudgetMonth);
  return (
    <Screen branded title="Overview" subtitle={data && labelMonth(data.month) + (state?.mode === 'production' ? ' · Connected' : ' · Sandbox')}>
      <BalanceHistory />
      <Section title={cached && data ? labelMonth(data.month) : 'This month'} action={<LinkText href="/budget">Open Budget</LinkText>}>
        <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
        {online && failed && <Card>
          <Text accessibilityRole="alert" style={styles.error}>Could not refresh this month. Amounts may be out of date.</Text>
          <Action label="Retry" onPress={reload} />
        </Card>}
        {!data && !failed && <Text style={styles.muted}>Loading this month…</Text>}
        {data && <MonthlyMetrics report={data} />}
        <Row title="Insights" subtitle="Spending, savings and payment changes" href="/insights" />
      </Section>
      {data && <Section title="Budget progress"><BudgetProgress report={data} /></Section>}
      <Upcoming />
      <Section title="Recent activity" action={<LinkText href="/transactions">All transactions</LinkText>}>
        <ActivityResults preview />
      </Section>
    </Screen>
  );
}
