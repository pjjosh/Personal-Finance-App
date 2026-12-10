import { Text, View } from 'react-native';

import { accounts, sampleMonth, upcoming } from '../fixtures/data';
import { money, netWorth, percent, shortDate, toBasisPoints } from '../fixtures/model';
import { useFixtures } from '../fixtures/session';
import { Card, HeroValue, LinkText, Metric, Progress, Row, Screen, Section, styles, TransactionRow } from './ui';

export function HomeScreen() {
  const { summary, transactions } = useFixtures();
  const committed = summary.posted + summary.pending;
  const budgetProgress = toBasisPoints(committed, summary.target);

  return (
    <Screen title="Home" subtitle={`${sampleMonth.label} · Sample data`}>
      <Card hero>
        <Text style={styles.heroLabel}>Net worth</Text>
        <HeroValue>{money(netWorth)}</HeroValue>
        <Text style={styles.heroNote}>{accounts.length} accounts</Text>
      </Card>
      <Section title="This month">
        <Card>
          <View style={styles.metrics}>
            <Metric label="Income" value={money(summary.income)} />
            <Metric label="Posted spending" value={money(summary.posted)} />
            <Metric label="Saved" value={money(summary.saved)} />
            <Metric label="Savings rate" value={summary.savingsRateBps === null ? '—' : percent(summary.savingsRateBps)} />
          </View>
        </Card>
      </Section>
      <Section title="Budget progress" action={<LinkText href="/budget">Open Budget</LinkText>}>
        <Card>
          <Text style={styles.body}>{money(committed)} of {money(summary.target)} committed</Text>
          <Progress label="Budget committed" basisPoints={budgetProgress} />
          <Text style={styles.muted}>{money(summary.pending)} pending</Text>
        </Card>
      </Section>
      <Section title="Accounts" action={<LinkText href="/accounts">All accounts</LinkText>}>
        <Card>
          {accounts.map((account) => (
            <Row key={account.id} title={account.name} subtitle={account.institution} value={money(account.balance)}
              href={{ pathname: '/account/[id]', params: { id: account.id } }} />
          ))}
        </Card>
      </Section>
      <Section title="Recent activity" action={<LinkText href="/transactions">All transactions</LinkText>}>
        <Card>
          {transactions.slice(0, 4).map((transaction) => <TransactionRow key={transaction.id} transaction={transaction} />)}
        </Card>
      </Section>
      <Section title="Upcoming">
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
