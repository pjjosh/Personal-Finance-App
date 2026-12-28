import { useCallback, useState } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import type { Entry } from '../../repositories/ledger';
import { changeRecurring, getTransactionStream } from '../../repositories/recurring';
import { useFinance } from '../connect/FinanceProvider';
import { useConnectedData } from '../connect/use-connected-data';
import { Action, Card, ChoiceList, LinkText, Section } from '../../components/ui';
import { frequencies, type Frequency, statusNames } from './model';

export function useRecurringChange(mode: ConnectionMode, target: Pick<Entry, 'id' | 'updated_at'>) {
  const { styles } = useTheme();
  const { online, store } = useFinance();
  const [state, setState] = useState<'ready' | 'saving' | 'saved' | 'failed'>('ready');
  async function save(decision: Parameters<typeof changeRecurring>[2]) {
    if (!online || state !== 'ready') return;
    setState('saving');
    try {
      await changeRecurring(mode, target, decision);
      store?.changed('recurring');
      setState('saved');
    } catch {
      setState('failed');
    }
  }
  const message = state === 'failed' ? (
    <Text accessibilityRole="alert" style={styles.error}>Could not save. Refresh to check for changes.</Text>
  ) : state !== 'ready' ? <Text style={styles.muted}>{state === 'saving' ? 'Saving…' : 'Saved · Refreshing…'}</Text> : null;
  return { save, message, busy: !online || state !== 'ready' };
}

export function TransactionRecurring({ entry }: { entry: Entry }) {
  const { styles } = useTheme();
  const read = useCallback(async (mode: ConnectionMode, signal: AbortSignal) => ({
    id: entry.id, option: await getTransactionStream(mode, signal, entry.id),
  }), [entry.id]);
  const { data, state, failed, reload, fetchedAt } = useConnectedData(['option', entry.id], read);
  if (failed) return <Action label="Retry recurring details" onPress={reload} />;
  if (!state || data?.id !== entry.id || !data.option) return null;
  const { stream_id, status, is_excluded } = data.option;
  return (
    <Section title="Recurring">
      <Card>
        {stream_id && status ? <>
          <Text style={styles.muted}>{is_excluded ? 'Excluded from schedule' : statusNames[status]}</Text>
          <LinkText href={{ pathname: '/recurring-stream/[id]', params: { id: stream_id } }}>
            {status === 'candidate' ? 'Review recurring suggestion' : 'Open recurring stream'}
          </LinkText>
        </> : <CreateStream key={fetchedAt} entry={entry} mode={state.mode} reload={reload} />}
      </Card>
    </Section>
  );
}

function CreateStream({ entry, mode, reload }: { entry: Entry; mode: ConnectionMode; reload: () => void }) {
  const { styles } = useTheme();
  const [open, setOpen] = useState(false);
  const [frequency, setFrequency] = useState<Frequency>('monthly');
  const { save, message, busy } = useRecurringChange(mode, entry);
  if (!open) return <Action label="Set up recurring activity" onPress={() => setOpen(true)} />;
  return <>
    <ChoiceList label="Frequency" options={frequencies} selected={frequency}
      onSelect={(value) => setFrequency(value as Frequency)} />
    <Text style={styles.muted}>Estimate future activity from this posted transaction and matching payments.</Text>
    {message}
    <Action label="Confirm schedule" disabled={busy} emphasis
      onPress={() => save({ action: 'create_from_transaction', data: { frequency } })} />
    <Action label={busy ? 'Refresh' : 'Cancel'} onPress={() => busy ? reload() : setOpen(false)} />
  </>;
}
