import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { getConnectedAccounts, formatBalance } from '../../repositories/connected-accounts';
import { getDiagnostics } from '../../repositories/sync';
import { accountHealth } from '../sync/model';
import { useConnectedData } from '../connect/use-connected-data';
import { accountGroup, accountGroups, healthLabel } from '../investments/model';
import { BalanceHistory } from '../net-worth/BalanceHistory';
import { CacheNotice, Action, Card, LinkText, Row, Screen, Section } from '../../components/ui';

export function AccountsScreen() {
  const { styles } = useTheme();
  const { state, data: connectedAccounts, failed, reload, cached, online, fetchedAt } = useConnectedData(['accounts'], getConnectedAccounts);
  const live = state?.mode === 'production';

  const { data: diagnostics } = useConnectedData(['diagnostics'], getDiagnostics);
  return (
    <Screen title="Accounts">
      <BalanceHistory compact />
      <Section title={live ? 'Connected accounts' : state ? 'Sandbox connections' : 'Connections'}>
        <Card>
          {state && (state.enabled || state.busy || state.linked) && (
            <LinkText href="/connect">{state.busy ? 'Check connection status'
              : state.needsAttention ? 'Renew access on Mac' : state.linked ? 'Manage connections on Mac'
              : live ? 'Connect an institution' : 'Connect Sandbox institution'}</LinkText>
          )}
          {!cached && live && !state.enabled && !state.busy && !state.linked &&
            <Text style={styles.muted}>New connections are disabled.</Text>}
          <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
          {online && failed && (
            <>
              <Text accessibilityRole="alert" style={styles.error}>Could not refresh connected accounts.</Text>
              <Action label="Retry loading accounts" onPress={reload} />
            </>
          )}
          {!connectedAccounts && !failed && <Text style={styles.muted}>Loading connected accounts…</Text>}
          {connectedAccounts?.length === 0 && !failed && <Text style={styles.muted}>{live ? 'No visible accounts.' : 'No Sandbox accounts connected.'}</Text>}
          {connectedAccounts?.some(a => !a.investment) && <LinkText href="/transactions">View transactions</LinkText>}
        </Card>
        {accountGroups.map(group => {
          const matching = connectedAccounts?.filter(account => accountGroup(account) === group);
          if (!matching?.length) return null;
          return <Card key={group}>
            <Text style={styles.rowTitle}>{group}</Text>
            {matching.map(account => {
              const status = account.investment;
              const freshness = account.asOf ? 'Balance as of ' + new Date(account.asOf).toLocaleString()
                : account.observedAt ? 'Observed ' + new Date(account.observedAt).toLocaleString()
                : status?.holdings_at ? 'Synced ' + new Date(status.holdings_at).toLocaleString() : 'Balance date unknown';
              return <Row key={account.id} title={account.name}
                subtitle={[account.institution, freshness].filter(Boolean).join(' · ')}
                badge={accountHealth(diagnostics, account.id) ?? (status && status.health !== 'healthy' ? healthLabel[status.health] : undefined)}
                value={formatBalance(account.balanceMinor, account.currency)}
                href={{ pathname: '/connected-account/[id]', params: { id: account.id } }} />;
            })}
          </Card>;
        })}
      </Section>
    </Screen>
  );
}
