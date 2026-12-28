import { Text } from 'react-native';

import { getBudgetMonth } from '../../repositories/budgets';
import { BudgetProgress, MonthlyMetrics } from '../budgeting/Summary';
import { labelMonth } from '../budgeting/model';
import { useConnectedData } from '../connect/use-connected-data';
import { accounts, sampleMonth, upcoming } from '../fixtures/data';
import { money, shortDate } from '../fixtures/model';
import { Upcoming } from '../recurring/Upcoming';
import { BalanceHistory } from '../net-worth/BalanceHistory';
import { useFixtures } from '../fixtures/session';
import { CacheNotice, Action, Card, LinkText, Row, Screen, Section, styles, TransactionRow } from './ui';

export function HomeScreen() {
  const { transactions } = useFixtures();
  const { data, failed, reload, state, cached, online, fetchedAt } = useConnectedData(['budget', null], getBudgetMonth);
  return (
    <Screen title="Home" subtitle={data && labelMonth(data.month) + (state?.mode === 'production' ? ' · Connected' : ' · Sandbox')}>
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
      <Text style={styles.muted}>Sample data below · {sampleMonth.label} · Excludes connected accounts</Text>
      <Section title="Sample accounts" action={<LinkText href="/accounts">All accounts</LinkText>}>
        <Card>
          {accounts.map((account) => (
            <Row key={account.id} title={account.name} subtitle={account.institution} value={money(account.balance)}
              href={{ pathname: '/account/[id]', params: { id: account.id } }} />
          ))}
        </Card>
      </Section>
      <Section title="Sample recent activity" action={<LinkText href="/transactions">All transactions</LinkText>}>
        <Card>
          {transactions.slice(0, 4).map((transaction) => <TransactionRow key={transaction.id} transaction={transaction} />)}
        </Card>
      </Section>
      <Section title="Sample upcoming">
        <Card>
          {upcoming.map(({ id, date }) => {
            const transaction = transactions.find((entry) => entry.id === id && entry.recurring);
            return transaction && (
              <Row key={id} title={transaction.merchant} subtitle={shortDate(date)} value={money(transaction.amount, true)}
                href={{ pathname: '/transaction/[id]', params: { id } }} />
            );
          })}
          {upcoming.every(({ id }) => !transactions.some((entry) => entry.id === id && entry.recurring)) && (
            <Text style={styles.muted}>No upcoming items.</Text>
          )}
        </Card>
      </Section>
    </Screen>
  );
}
