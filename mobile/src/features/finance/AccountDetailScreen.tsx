import { useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';

import { accounts } from '../fixtures/data';
import { money, shortDate } from '../fixtures/model';
import { useFixtures } from '../fixtures/session';
import { Card, HeroValue, LinkText, Row, Screen, Section, styles, TransactionRow } from './ui';

export function AccountDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { transactions } = useFixtures();
  const account = accounts.find((account) => account.id === id);
  if (!account) return <Screen title="Account unavailable" detail><LinkText href="/accounts">Open Accounts</LinkText></Screen>;

  const activity = transactions.filter((transaction) => transaction.accountId === account.id);
  const investmentActivity = activity.filter((transaction) => transaction.cashflow === 'investment');

  return (
    <Screen title={account.name} subtitle={`${account.institution} · ${account.group}`} detail>
      <Card hero>
        <Text style={styles.heroLabel}>Current balance</Text>
        <HeroValue>{money(account.balance)}</HeroValue>
        <Text style={styles.heroNote}>As of {shortDate(account.asOf)} · {account.health}</Text>
      </Card>
      <Section title="Balance history">
        <Card>
          {[...account.history].reverse().map(({ date, balance }) => (
            <Row key={date} title={shortDate(date)} value={money(balance)} />
          ))}
        </Card>
      </Section>
      {account.holdings && (
        <>
          <Section title="Holdings">
            <Card>
              {account.holdings.map((holding) => (
                <Row key={holding.symbol} title={holding.name} value={money(holding.value)}
                  subtitle={holding.symbol === 'USD' ? holding.symbol : `${holding.symbol} · ${holding.quantity} shares${holding.costBasis === undefined ? '' : ` · Cost basis ${money(holding.costBasis)}`}`} />
              ))}
            </Card>
          </Section>
          <Section title="Investment activity">
            <Card>
              {investmentActivity.length === 0 && <Text style={styles.muted}>No sample investment activity.</Text>}
              {investmentActivity.map((transaction) => <TransactionRow key={transaction.id} transaction={transaction} />)}
            </Card>
          </Section>
        </>
      )}
      <Section title="Recent activity" action={
        <LinkText href={{ pathname: '/transactions', params: { account: account.id } }}>View all</LinkText>
      }>
        <Card>
          {activity.length === 0 && <Text style={styles.muted}>No sample transactions.</Text>}
          {activity.slice(0, 4).map((transaction) => <TransactionRow key={transaction.id} transaction={transaction} />)}
        </Card>
      </Section>
    </Screen>
  );
}
