import { Text } from 'react-native';

import { accounts, type AccountGroup } from '../fixtures/data';
import { money, netWorth } from '../fixtures/model';
import { Card, HeroValue, Row, Screen, Section, styles } from './ui';

const groups: readonly AccountGroup[] = ['Cash', 'Credit', 'Retirement', 'Investments', 'Other'];

export function AccountsScreen() {
  return (
    <Screen title="Accounts" subtitle="Chase, Fidelity, and Charles Schwab">
      <Card hero>
        <Text style={styles.heroLabel}>Net worth</Text>
        <HeroValue>{money(netWorth)}</HeroValue>
      </Card>
      {groups.map((group) => {
        const matching = accounts.filter((account) => account.group === group);
        if (matching.length === 0) return null;
        return (
          <Section key={group} title={group}>
            <Card>
              {matching.map((account) => (
                <Row key={account.id} title={account.name} subtitle={account.institution} value={money(account.balance)}
                  badge={account.health === 'Stale' ? account.health : undefined}
                  href={{ pathname: '/account/[id]', params: { id: account.id } }} />
              ))}
            </Card>
          </Section>
        );
      })}
    </Screen>
  );
}
