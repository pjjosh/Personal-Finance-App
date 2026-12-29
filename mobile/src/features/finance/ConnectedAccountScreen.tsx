import { useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { allActivity } from '../../repositories/activity';
import { IconTile, ListRow } from '../../components/ListRow';
import { accountDisplay } from './account-display';
import { ActivityResults } from './ActivityResults';
import { useTheme } from '../../theme/ThemeProvider';
import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { activityPageSize, getConnectedAccountDetail, type Holding, type InvestmentActivity } from '../../repositories/investments';
import { getDiagnostics } from '../../repositories/sync';
import { accountHealth } from '../sync/model';
import { useConnectedData } from '../connect/use-connected-data';
import { CacheNotice, Action, Amount, Card, LoadingState, LinkText, Row, Screen, Section } from '../../components/ui';
import { accountGroup, healthLabel } from '../investments/model';
import { BalanceHistory } from '../net-worth/BalanceHistory';
import { staleBalance } from '../net-worth/model';

function HoldingRow({ position }: { position: Holding }) {
  const { securities: security, quantity, currency_code: currency, cost_basis_minor: basis } = position;
  const details = [
    security.ticker_symbol,
    !security.is_cash_equivalent && quantity + ' units',
    basis !== null && currency && 'Cost basis ' + formatBalance(basis, currency),
    position.price_as_of && 'Priced ' + position.price_as_of,
  ];
  return <Row title={security.name || security.ticker_symbol || (security.is_cash_equivalent ? 'Cash' : 'Security')}
    subtitle={details.filter(Boolean).join(' · ')}
    value={position.institution_value_minor === null || !currency ? 'Value unavailable'
      : formatBalance(position.institution_value_minor, currency)} />;
}

function ActivityRow({ item }: { item: InvestmentActivity }) {
  const label = item.activity_type.charAt(0).toUpperCase() + item.activity_type.slice(1);
  const security = item.securities?.ticker_symbol || item.securities?.name;
  const details = [
    item.transaction_date, item.description,
    item.quantity && !item.securities?.is_cash_equivalent && item.quantity + ' units',
    item.price && item.currency_code && 'Unit price ' + item.price + ' ' + item.currency_code,
    item.fees_minor && item.fees_minor !== '0' && item.currency_code && 'Fees ' + formatBalance(item.fees_minor, item.currency_code),
  ];
  return <Row title={[label, security].filter(Boolean).join(' · ')}
    subtitle={details.filter(Boolean).join(' · ')}
    value={item.amount_minor !== null && item.currency_code ? formatBalance(item.amount_minor, item.currency_code) : undefined} />;
}

export function ConnectedAccountScreen() {
  const { styles, colors } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [page, setPage] = useState(0);
  const read = useCallback(async (mode: ConnectionMode, signal: AbortSignal) => ({
    id, page, result: await getConnectedAccountDetail(mode, signal, id, page),
  }), [id, page]);
  const { data, failed, reload, fetchedAt, cached, online, viewedAt } = useConnectedData(['account', id, page], read);
  const diagnostics = useConnectedData(['diagnostics'], getDiagnostics);
  const current = data?.id === id && (!data.result || data.result.account.id === id) ? data : undefined;
  const result = current?.result;
  const account = result?.account;
  const status = result?.status;
  const rows = current?.page === page ? result?.activity : undefined;
  const timestamp = account?.asOf ?? account?.observedAt;
  const filters = useMemo(() => ({ ...allActivity, account: id }), [id]);
  const display = account && accountDisplay(account);
  return <Screen title="Account detail" detail>
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {failed && page > 0 && <Action label="Newer activity" onPress={() => setPage(page - 1)} />}
    {online && failed && <Card>
      <Text accessibilityRole="alert" style={styles.error}>Could not refresh this account.</Text>
      <Action label="Retry" onPress={reload} />
    </Card>}
    {result === undefined && !failed && <LoadingState label="Loading account…" />}
    {result === null && <Card>
      <Text style={styles.muted}>Account unavailable.</Text>
      <LinkText href="/accounts">Open Accounts</LinkText>
    </Card>}
    {result && account && display && <>
      <Card hero>
        <View style={styles.brandedHeading}>
          <IconTile name={account.type === 'investment' ? 'budget' : account.type === 'credit' ? 'accounts' : 'bank'} />
          <View style={styles.rowLabel}>
            <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.onHero }]}>{account.name}</Text>
            <Text style={styles.heroNote}>{[account.institution, accountGroup(account)].filter(Boolean).join(' · ')}</Text>
          </View>
        </View>
        <Text style={styles.heroLabel}>{display.kind}</Text>
        <Amount variant="heroValue">{display.value}</Amount>
        <Text style={styles.heroNote}>{[display.freshness, account.currency].filter(Boolean).join(' · ')}</Text>
        {staleBalance(timestamp, viewedAt) && <Text style={styles.heroNote}>Balance may be stale.</Text>}
      </Card>
      <Section title="Balance history"><BalanceHistory accountId={account.id} /></Section>
      {account.type !== 'investment' && !!id && account.id === id && <Section title="Recent activity">
        <ActivityResults key={id} preview filters={filters} />
        <LinkText href={{ pathname: '/transactions', params: { account: account.id } }}>View account transactions</LinkText>
      </Section>}
    </>}
    {result && status && <>
      <Card>
        <Text style={styles.rowTitle}>{healthLabel[status.health]}</Text>
        {status.holdings_at && <Text style={styles.muted}>Holdings synced {new Date(status.holdings_at).toLocaleString()}</Text>}
        {status.activity_at && <Text style={styles.muted}>Activity synced {new Date(status.activity_at).toLocaleString()}</Text>}
        {status.health === 'needs_attention' && <LinkText href="/connect">View renewal instructions</LinkText>}
        <Action label="Reload account" onPress={reload} />
      </Card>
      <Section title="Holdings">
        <Card>
          {!result.holdings.length && <Text style={styles.muted}>{status.holdings_at ? 'No current positions.' : 'Waiting for the first import.'}</Text>}
          {result.holdings.map(position => <HoldingRow key={position.id} position={position} />)}
        </Card>
      </Section>
      <Section title="Investment activity">
        <Card>
          {page > 0 && <Action label="Newer activity" onPress={() => setPage(page - 1)} />}
          {!rows && !failed && <Text style={styles.muted}>Loading activity…</Text>}
          {rows?.length === 0 && <Text style={styles.muted}>{status.activity_at ? 'No activity on this page.' : 'Waiting for the first import.'}</Text>}
          {rows?.slice(0, activityPageSize).map(item => <ActivityRow key={item.id} item={item} />)}
          {rows && rows.length > activityPageSize && <Action label="Older activity" onPress={() => setPage(page + 1)} />}
        </Card>
      </Section>
    </>}
    {account && <ListRow framed icon="sync" title="Connection details" href="/sync-status"
      subtitle={diagnostics.failed ? 'Status unavailable' : accountHealth(diagnostics.data, id) ?? 'View recent institution updates'} />}
  </Screen>;
}
