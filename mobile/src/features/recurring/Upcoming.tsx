import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { formatBalance } from '../../repositories/connected-accounts';
import { getUpcoming } from '../../repositories/recurring';
import { useConnectedData } from '../connect/use-connected-data';
import { CacheNotice, Action, Card, LinkText, Row, Section } from '../../components/ui';
import { flowNames, type Forecast, frequencyLabels } from './model';

export function ForecastRows({ items }: { items: Forecast[] }) {
  const { styles } = useTheme();
  if (!items.length) return <Text style={styles.muted}>No confirmed activity expected in the next 30 days.</Text>;
  return items.map((item) => (
    <Row key={item.id + item.due} title={item.name}
      subtitle={[item.due, flowNames[item.flow], frequencyLabels[item.frequency], item.account].join(' · ')}
      badge={item.pending ? 'Pending' : undefined} value={formatBalance(item.amount, item.currency)}
      href={{ pathname: '/recurring-stream/[id]', params: { id: item.id } }} />
  ));
}

export function Upcoming() {
  const { styles } = useTheme();
  const { data, failed, reload, state, cached, online, fetchedAt } = useConnectedData(['upcoming'], getUpcoming);
  return (
    <Section title="Upcoming" action={<LinkText href="/recurring">View recurring</LinkText>}>
      <Card>
        <Text style={styles.muted}>{state?.mode === 'sandbox' ? 'Sandbox · ' : ''}Estimates for the next 30 days</Text>
        <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
        {online && failed && <>
          <Text accessibilityRole="alert" style={styles.error}>Could not refresh upcoming activity.</Text>
          <Action label="Retry forecast" onPress={reload} />
        </>}
        {!failed && !data && <Text style={styles.muted}>Loading upcoming activity…</Text>}
        {data && <ForecastRows items={data.items} />}
        {!!data?.candidates && <LinkText href="/recurring?status=candidate">
          {'Review recurring suggestions (' + data.candidates + ')'}
        </LinkText>}
      </Card>
    </Section>
  );
}
