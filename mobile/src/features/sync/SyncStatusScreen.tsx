import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import type { Key } from '../../lib/cache/storage';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import { getDiagnostics } from '../../repositories/sync';
import { useFinance } from '../connect/FinanceProvider';
import { useConnectedData } from '../connect/use-connected-data';
import { ListRow } from '../../components/ListRow';
import { LoadingState, Action, CacheNotice, Card, LinkText, Row, Screen, Section } from '../../components/ui';
import { labels, names, syncSummary } from './model';

const date = (value: string | null) => value ? new Date(value).toLocaleString() : 'None recorded';

const copies: { title: string; key: Key }[] = [
  { title: 'Accounts', key: ['accounts'] },
  { title: 'Net worth', key: ['balance', null, '1M'] },
  { title: 'Current budget', key: ['budget', null] },
  { title: 'Recent transactions', key: ['recent'] },
  { title: 'Upcoming estimates', key: ['upcoming'] },
];

function OfflineCopies({ mode, checked }: { mode: ConnectionMode; checked: number }) {
  const { styles } = useTheme();
  const { store } = useFinance();
  const [timestamps, setTimestamps] = useState<(number | undefined)[]>();
  useEffect(() => {
    if (!store) return;
    let active = true;
    // Read back the encrypted copies so a successful HTTP request alone
    // cannot make an unavailable or unreadable dataset look ready offline.
    void Promise.all(copies.map(async ({ key }) => {
      const saved = await store.cached(key).catch(() => undefined);
      return saved?.state.mode === mode ? saved.fetchedAt : undefined;
    })).then(times => { if (active) setTimestamps(times); });
    return () => { active = false; };
  }, [checked, mode, store]);
  return <Section title="Offline copies">
    <Card>
      <Text style={styles.muted}>When each view was saved on this phone</Text>
      {copies.map(({ title }, index) => {
        const time = timestamps?.[index];
        return <Row key={title} title={title}
          subtitle={!timestamps ? 'Checking…' : time ? new Date(time).toLocaleString() : 'Not saved yet'} />;
      })}
    </Card>
  </Section>;
}

export function SyncStatusScreen() {
  const { styles } = useTheme();
  const { data, failed, reload, cached, online, fetchedAt, state } = useConnectedData(['diagnostics'], getDiagnostics);
  const summary = syncSummary(data, { online, cached, failed, busy: state?.busy, attention: state?.needsAttention });
  return <Screen title="Sync status" detail subtitle={state?.mode === 'sandbox' ? 'Sandbox' : 'Connected institutions'}>
    <Card>
      <ListRow icon={summary.healthy ? 'check' : 'sync'} title={summary.title} subtitle={summary.detail} />
      <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
      {!cached && fetchedAt != null && <Text style={styles.muted}>Device checked {new Date(fetchedAt).toLocaleString()}</Text>}
      <Text style={styles.body}>Supabase checks for updates even when your phone is offline. Refreshing this page only checks status.</Text>
      {online && failed && <Text accessibilityRole="alert" style={styles.error}>Could not refresh sync status.</Text>}
      {!data && !failed && <LoadingState label="Checking sync status…" />}
      {data?.length === 0 && <Text style={styles.muted}>No visible connected accounts.</Text>}
      <Action label="Refresh status" disabled={!online} onPress={reload} />
    </Card>
    {data?.map(row => <Section key={row.institution_id + row.stream} title={row.institution + ' · ' + names[row.stream]}>
      <Card>
        <ListRow icon="bank" title={labels[row.health]} subtitle={'Worker · ' + row.state} divider />
        {row.attention && <>
          <Text style={styles.body}>{row.attention === 'login_required'
            ? 'Updates are paused until you sign in again.' : 'Access expires soon. Updates can still arrive.'}</Text>
          <LinkText href="/connect">View renewal instructions</LinkText>
        </>}
        <ListRow icon="sync" title="Last successful sync" subtitle={date(row.last_success)} />
        <ListRow icon="activity" title="Last webhook" subtitle={date(row.last_webhook)} />
        <ListRow icon="calendar" title="Last attempt" subtitle={date(row.last_attempt)} />
        {row.last_finished && <Row title="Finished" subtitle={date(row.last_finished)} />}
        {row.error_code && <Text style={styles.error}>Last issue · {row.error_code.replaceAll('_', ' ')}</Text>}
        {row.next_attempt && <Row title="Next eligible attempt" subtitle={date(row.next_attempt)} />}
        {row.last_finished && <Text style={styles.muted}>{row.pages} pages · {row.added} added · {row.modified} updated · {row.removed} removed</Text>}
      </Card>
    </Section>)}
    {state && fetchedAt && <OfflineCopies key={state.mode} mode={state.mode} checked={fetchedAt} />}
  </Screen>;
}
