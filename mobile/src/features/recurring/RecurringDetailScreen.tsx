import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { getStream } from '../../repositories/recurring';
import { useConnectedData } from '../connect/use-connected-data';
import { EntryRow } from '../finance/EntryRow';
import { CacheNotice, Action, Card, ChoiceList, LoadingState, AmountCard, Screen, Section, Input } from '../../components/ui';
import { estimate, flowNames, frequencies, type Frequency, frequencyLabels, type Stream, statusNames } from './model';
import { useRecurringChange } from './RecurringEditor';

type Detail = Awaited<ReturnType<typeof getStream>>;

export function RecurringDetailScreen() {
  const { styles } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [page, setPage] = useState(0);
  const read = useCallback(async (mode: ConnectionMode, signal: AbortSignal) =>
    ({ ...await getStream(mode, signal, id, page), page }), [id, page]);
  const { data, state, failed, reload, fetchedAt, cached, online, readOnly } = useConnectedData(['stream', id, page], read);
  const stream = data?.stream;
  if (!state || !stream || stream.id !== id || data.page !== page) {
    return <Screen title="Recurring activity" detail>
      {failed ? <Text accessibilityRole="alert" style={styles.error}>{online ? 'Could not load recurring activity.' :
        'No saved schedule. Reconnect to load it.'}</Text> : stream === null ?
        <Text style={styles.muted}>This stream is unavailable.</Text> : <LoadingState label="Loading schedule…" />}
      {page > 0 && <Action label="Newer matches" onPress={() => setPage(page - 1)} />}
      {online && <Action label="Refresh" onPress={reload} />}
    </Screen>;
  }
  return (
    <Screen title={stream.name} detail subtitle={stream.account + ' · ' + statusNames[stream.status]}>
      <AmountCard label={flowNames[stream.flow] + ' · ' + frequencyLabels[stream.frequency]}
        value={formatBalance(stream.amount, stream.currency)}
        note={stream.status === 'dismissed' ? 'Removed from upcoming activity' : estimate(stream)} />
      <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
      {online && failed && <Text style={styles.error} accessibilityRole="alert">Could not refresh. Check your connection.</Text>}
      {online && failed && <Action label="Retry schedule" onPress={reload} />}
      {!data.entries.length && <Text style={styles.muted}>No matching transactions on this page.</Text>}
      {readOnly ? <Section title="Transaction history">
        {data.entries.map(entry => <EntryRow key={entry.id} entry={entry} />)}
      </Section> : <Editor key={fetchedAt} stream={stream} mode={state.mode} reload={reload} entries={data.entries} />}
      {page > 0 && <Action label="Newer matches" onPress={() => setPage(page - 1)} />}
      {data.more && <Action label="Older matches" onPress={() => setPage(page + 1)} />}
    </Screen>
  );
}

function Editor({ stream, mode, reload, entries }: {
  stream: Stream; mode: ConnectionMode; reload: () => void; entries: Detail['entries'];
}) {
  const { styles } = useTheme();
  const [name, setName] = useState(stream.name_override ?? '');
  const [frequency, setFrequency] = useState<Frequency | null>(stream.frequency_override);
  const { save, message, busy } = useRecurringChange(mode, stream);
  const dirty = name.trim() !== (stream.name_override ?? '') || frequency !== stream.frequency_override;
  const options = stream.detected_frequency
    ? [{ value: 'auto', label: 'Automatic · ' + frequencyLabels[stream.detected_frequency] }, ...frequencies]
    : frequencies;
  return <>
    <Card>
      <Text style={styles.body}>{stream.occurrence_count} posted matches{stream.last_observed_date && ' · Last ' + stream.last_observed_date}</Text>
      <Text style={styles.muted}>Estimates only. Changes here leave transactions and budget totals unchanged.</Text>
      {message}
      {stream.status === 'candidate' && <Action label="Confirm recurring" disabled={busy || dirty || !stream.occurrence_count}
        emphasis onPress={() => save({ action: 'confirm' })} />}
      {stream.status === 'dismissed'
        ? <Action label="Restore for review" disabled={busy || dirty} onPress={() => save({ action: 'restore' })} />
        : <Action label="Dismiss stream" disabled={busy || dirty} onPress={() => save({ action: 'dismiss' })} />}
      <Action label={dirty ? 'Discard draft and refresh' : 'Refresh stream'} onPress={reload} />
    </Card>
    <Section title="Schedule">
      <Card>
        <Text style={styles.inputLabel}>Display name</Text>
        <Input editable={!busy} accessibilityLabel="Stream name" value={name} placeholder={stream.detected_name} maxLength={160}
          onChangeText={setName} />
        <ChoiceList disabled={busy} label="Frequency" options={options} selected={frequency ?? 'auto'}
          onSelect={(value) => setFrequency(value === 'auto' ? null : value as Frequency)} />
        <Action label="Save schedule" emphasis disabled={!dirty || busy}
          onPress={() => save({ action: 'edit', data: { name: name.trim(), frequency } })} />
      </Card>
    </Section>
    <Section title="Transaction history">
      {entries.map((entry) => (
        <Card key={entry.id}>
          <EntryRow entry={entry} />
          <Action label={entry.is_excluded ? 'Restore to schedule' : 'Exclude from schedule'} disabled={dirty || busy}
            onPress={() => save({ action: entry.is_excluded ? 'restore_transaction' : 'exclude_transaction',
              data: { transaction: entry.id } })} />
        </Card>
      ))}
    </Section>
  </>;
}
