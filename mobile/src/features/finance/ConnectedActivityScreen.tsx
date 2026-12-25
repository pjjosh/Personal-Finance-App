import { Text } from 'react-native';

import { formatBalance, getRecentTransactions } from '../../repositories/connected-accounts';
import { useConnectedData } from '../connect/use-connected-data';
import { Action, Card, Row, Screen, styles } from './ui';

export function ConnectedActivityScreen() {
  const { data, state, failed, reload } = useConnectedData(getRecentTransactions);
  return (
    <Screen title="Connected activity" detail
      subtitle={state && `${state.mode === 'production' ? 'Chase' : 'Sandbox'} · Latest 25 transactions · Read only`}>
      <Card>
        {failed && <Text accessibilityRole="alert" style={styles.error}>Could not refresh transactions.</Text>}
        {!data && !failed && <Text style={styles.muted}>Loading transactions…</Text>}
        {data?.length === 0 && <Text style={styles.muted}>No transactions yet. Initial imports can take a few minutes.</Text>}
        {data?.map((entry) => (
          <Row key={entry.id} title={entry.merchant} subtitle={`${entry.date} · ${entry.account}`}
            badge={entry.pending ? 'Pending' : undefined} value={formatBalance(entry.amountMinor, entry.currency)} />
        ))}
        <Action label={failed ? 'Retry' : 'Refresh activity'} onPress={reload} />
      </Card>
    </Screen>
  );
}
