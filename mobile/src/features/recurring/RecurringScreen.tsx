import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { pageSize } from '../../repositories/ledger';
import { getStreams, getUpcoming } from '../../repositories/recurring';
import { useConnectedData } from '../connect/use-connected-data';
import { ListRow } from '../../components/ListRow';
import { CacheNotice, Action, Section, ChoiceList, LoadingState, Screen } from '../../components/ui';
import { estimate, flowNames, frequencyLabels, type Status, statusNames } from './model';
import { ForecastRows } from './Upcoming';

const sections = { upcoming: 'Upcoming', ...statusNames };
type Filter = Status | 'upcoming';

export function RecurringScreen() {
  const { styles } = useTheme();
  const { status } = useLocalSearchParams<{ status?: string }>();
  const [filter, setFilter] = useState<Filter>(status === 'candidate' ? 'candidate' : 'upcoming');
  const [page, setPage] = useState(0);
  const read = useCallback(async (mode: ConnectionMode, signal: AbortSignal) =>
    filter === 'upcoming' ? { filter, page, ...await getUpcoming(mode, signal, page, pageSize) }
      : { filter, page, ...await getStreams(mode, signal, filter, page) }, [filter, page]);
  const { data, state, failed, reload, cached, online, fetchedAt } = useConnectedData(['streams', filter, page], read);
  const result = data?.filter === filter && data.page === page ? data : undefined;
  return (
    <Screen title="Recurring" detail subtitle={state?.mode === 'sandbox' ? 'Sandbox' : 'Connected activity'}>
      <ChoiceList label="Show" options={Object.entries(sections).map(([value, label]) => ({ value, label }))}
        selected={filter} onSelect={(value) => { setFilter(value as Filter); setPage(0); }} />
      <Section title={sections[filter] + (filter === 'upcoming' ? ' estimates' : ' schedules')}>
        {filter === 'upcoming' && <Text style={styles.muted}>Estimated dates and amounts for the next 30 days. Only confirmed streams appear here.</Text>}
        {filter === 'candidate' && <Text style={styles.muted}>Review the matching transactions before confirming a schedule.</Text>}
        <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
        {online && failed && <Text accessibilityRole="alert" style={styles.error}>Could not refresh recurring activity.</Text>}
        {!result && !failed && <LoadingState label="Loading recurring activity…" />}
        {page > 0 && <Action label="Previous page" onPress={() => setPage(page - 1)} />}
        {result && ('candidates' in result ? <ForecastRows items={result.items} /> : <>
          {!result.items.length && <Text style={styles.muted}>No streams in this section.</Text>}
          {result.items.map((s) => (
            <ListRow icon="calendar" divider key={s.id} title={s.name} subtitle={[flowNames[s.flow], frequencyLabels[s.frequency], s.account].join(' · ')}
              value={formatBalance(s.amount, s.currency)} status={s.status === 'dismissed' ? undefined : estimate(s)}
              href={{ pathname: '/recurring-stream/[id]', params: { id: s.id } }} />
          ))}
        </>)}
        {result?.more && <Action label="Next page" onPress={() => setPage(page + 1)} />}
        {online && <Action label={failed ? 'Retry' : 'Refresh'} onPress={reload} />}
      </Section>
    </Screen>
  );
}
