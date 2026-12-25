import { Text } from 'react-native';

import { getConnectedAccounts, formatBalance } from '../../repositories/connected-accounts';
import { useConnectedData } from '../connect/use-connected-data';
import { accounts, type AccountGroup } from '../fixtures/data';
import { money, netWorth } from '../fixtures/model';
import { Action, Card, HeroValue, LinkText, Row, Screen, Section, styles } from './ui';

const groups: readonly AccountGroup[] = ['Cash', 'Credit', 'Retirement', 'Investments', 'Other'];

export function AccountsScreen() {
  const { state, data: connectedAccounts, failed, reload } = useConnectedData(getConnectedAccounts);
  const live = state?.mode === 'production';

  return (
    <Screen title="Accounts">
      <Section title={live ? 'Chase connection' : state ? 'Sandbox connections' : 'Connections'}>
        <Card>
          {state && (state.enabled || state.busy || state.linked) && (
            <LinkText href="/connect">{state.busy ? 'Check connection status'
              : state.needsAttention ? 'Renew access on Mac' : state.linked ? 'Manage connections on Mac'
              : live ? 'Connect Chase' : 'Connect Sandbox institution'}</LinkText>
          )}
          {live && !state.enabled && !state.busy && !state.linked &&
            <Text style={styles.muted}>New Chase connections are disabled.</Text>}
          {failed && (
            <>
              <Text accessibilityRole="alert" style={styles.error}>Could not refresh connected accounts.</Text>
              <Action label="Retry loading accounts" onPress={reload} />
            </>
          )}
          {!connectedAccounts && !failed && <Text style={styles.muted}>Loading connected accounts…</Text>}
          {connectedAccounts?.length === 0 && !failed && <Text style={styles.muted}>{live ? 'No visible Chase accounts.' : 'No Sandbox accounts connected.'}</Text>}
          {connectedAccounts?.map((account) => (
            <Row key={account.id} title={account.name} subtitle={[account.institution, account.asOf
              ? 'Balance as of ' + new Date(account.asOf).toLocaleString() : 'Balance at connection'].filter(Boolean).join(' · ')}
              value={formatBalance(account.balanceMinor, account.currency)} />
          ))}
          {Boolean(connectedAccounts?.length) && <LinkText href="/connected-activity">View connected activity</LinkText>}
        </Card>
      </Section>
      <Text style={styles.muted}>Sample accounts below are fictional and exclude connected balances.</Text>
      <Card hero>
        <Text style={styles.heroLabel}>Sample net worth</Text>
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
