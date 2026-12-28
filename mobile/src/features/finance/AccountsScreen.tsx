import { View } from 'react-native';

import { ListRow } from '../../components/ListRow';
import { AppText, CacheNotice, EmptyState, ErrorState, LinkText, LoadingState, Screen } from '../../components/ui';
import { getConnectedAccounts, formatBalance, type ConnectedAccount } from '../../repositories/connected-accounts';
import { spacing } from '../../theme/styles';
import { useConnectedData } from '../connect/use-connected-data';
import { accountGroup, healthLabel } from '../investments/model';
import { BalanceHistory } from '../net-worth/BalanceHistory';
import { staleBalance } from '../net-worth/model';
import { accountHealth } from '../sync/model';
import { useSyncSummary } from '../sync/use-sync-summary';

const groups = [
  { title: 'Cash', kinds: ['Cash'], icon: 'bank' },
  { title: 'Retirement & investments', kinds: ['Retirement', 'Investments'], icon: 'budget' },
  { title: 'Credit', kinds: ['Credit'], icon: 'accounts' },
  { title: 'Other', kinds: ['Other'], icon: 'bank' },
] as const;

function accountDisplay(account: ConnectedAccount) {
  const { balanceMinor, currency, type, asOf, observedAt, investment } = account;
  const credit = type === 'credit' || type === 'loan';
  const owed = credit && balanceMinor?.startsWith('-');
  const kind = credit ? (owed || balanceMinor === '0' ? 'Amount owed' : 'Credit balance')
    : type === 'investment' ? (accountGroup(account) === 'Retirement' ? 'Retirement' : 'Investment') : 'Current balance';
  const time = asOf ?? observedAt ?? investment?.holdings_at;
  const freshness = time ? (asOf ? 'As of ' : observedAt ? 'Observed ' : 'Holdings synced ') +
    new Date(time).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : 'Balance date unknown';
  return {
    value: formatBalance(owed && balanceMinor ? balanceMinor.slice(1) : balanceMinor, currency),
    subtitle: [account.institution, balanceMinor !== null && currency && kind, freshness].filter(Boolean).join(' · '),
  };
}

export function AccountsScreen() {
  const { state, data, failed, reload, cached, online, fetchedAt, viewedAt } = useConnectedData(['accounts'], getConnectedAccounts);
  const live = state?.mode === 'production';
  const sync = useSyncSummary();
  const accounts = data?.map(account => ({ account, issue: accountHealth(sync.diagnostics, account.id) ??
    (account.investment && account.investment.health !== 'healthy' ? healthLabel[account.investment.health] :
      staleBalance(account.asOf ?? account.observedAt, viewedAt) ? 'Balance may be stale' : undefined) }));
  const partial = failed || cached || accounts?.some(({ account, issue }) =>
    issue || account.balanceMinor === null || !account.currency || (!account.asOf && !account.observedAt));
  const healthy = sync.healthy && !partial;
  return <Screen core title="Accounts">
    <BalanceHistory compact />
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {online && failed && <ErrorState retryLabel="Retry loading accounts" retry={reload}>Could not refresh connected accounts.</ErrorState>}
    {!data && !failed && <LoadingState label="Loading connected accounts…" />}
    {data?.length === 0 && !failed && <EmptyState>{live ? 'No visible accounts.' : 'No Sandbox accounts connected.'}</EmptyState>}
    {groups.map(({ title, kinds, icon }) => {
      const matches = accounts?.filter(({ account }) => kinds.some(kind => accountGroup(account) === kind));
      if (!matches?.length) return null;
      return <View key={title} style={{ gap: spacing.xs }}>
        <AppText accessibilityRole="header" variant="sectionTitle">{title}</AppText>
        {matches.map(({ account, issue }, index) => <ListRow key={account.id} icon={icon} title={account.name}
          {...accountDisplay(account)} status={issue} divider={index < matches.length - 1}
          href={{ pathname: '/connected-account/[id]', params: { id: account.id } }} />)}
      </View>;
    })}
    <ListRow framed icon={healthy ? 'check' : 'sync'} href="/sync-status"
      title={sync.healthy && partial ? 'Check account balances' : sync.title} subtitle={sync.detail ?? 'View sync status'} />
    {state && (state.enabled || state.busy || state.linked || state.needsAttention) &&
      <ListRow framed icon="bank" href="/connect" title={state.busy ? 'Check connection status'
        : state.needsAttention ? 'Renew access on Mac' : state.linked ? 'Manage connections on Mac'
        : live ? 'Connect an institution' : 'Connect Sandbox institution'} />}
    {!cached && live && !state.enabled && !state.busy && !state.linked &&
      <EmptyState>New connections are disabled.</EmptyState>}
    {data?.some(a => !a.investment) && <LinkText href="/transactions">View transactions</LinkText>}
  </Screen>;
}
