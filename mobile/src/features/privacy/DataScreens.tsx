import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { supabase } from '../../lib/supabase';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import { deleteData, type Format, type Preview, previewDeletion } from '../../repositories/data-actions';
import { useFinance } from '../connect/FinanceProvider';
import { ListRow } from '../../components/ListRow';
import { Action, Card, Screen, Input } from '../../components/ui';
import { clearTemporaryExports, exportData } from './export';

export function ExportScreen() {
  const { styles } = useTheme();
  const { online, store } = useFinance();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useFocusEffect(useCallback(() => () => request.current?.abort(), []));

  async function share(format: Format) {
    if (!store || !online || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage('Preparing a private copy…');
    try {
      const { mode } = await store.status(true);
      await exportData(mode, format, controller.signal);
      setMessage('Sharing closed. Check your chosen destination for the file.');
    } catch {
      setMessage(controller.signal.aborted ? 'Export cancelled.' : 'Export unavailable. Reconnect and try again.');
    } finally {
      request.current = null;
      setBusy(false);
    }
  }

  return <Screen detail title="Export data" subtitle="Download a copy of your connected data.">
    <ListRow icon="eye" title="Private, unencrypted files" subtitle="Exports contain sensitive financial information. Save only to a trusted destination." />
    <Card>
      <ListRow icon="activity" title="Transactions" subtitle="All visible connected activity, including pending entries. Signed amounts are in minor units." />
      <Action label="Export CSV" disabled={busy || !online} onPress={() => void share('csv')} />
      </Card>
    <Card>
      <ListRow icon="download" title="Full financial archive" subtitle="Includes hidden accounts, past and removed entries, owner edits, budgets, investments, balances and recurring decisions." />
      <Action label="Export JSON" disabled={busy || !online} onPress={() => void share('json')} />
    </Card>
    {busy && <Action label="Cancel export" onPress={() => request.current?.abort()} />}
    {message && <Text accessibilityRole="alert" style={styles.muted}>{message}</Text>}
  </Screen>;
}

const problems = {
  reauth: 'Sign out in Settings and sign back in by email. Return here within ten minutes of signing in.',
  busy: 'A sync is still running. Wait for it to finish and review again.',
  link: 'Finish or resolve the outstanding connection on your Mac before deleting.',
  review: 'A disconnection is unconfirmed. Check the recovery guide before continuing.',
};

export function DeleteScreen() {
  const { styles } = useTheme();
  const { store, online } = useFinance();
  const [scope, setScope] = useState<{ mode: ConnectionMode; preview: Preview }>();
  const [phrase, setPhrase] = useState('');
  const [message, setMessage] = useState('');
  const [deleted, setDeleted] = useState(false);
  const [busy, setBusy] = useState(false);
  const expected = scope ? 'DELETE ' + scope.mode.toUpperCase() : '';

  async function run(confirm: boolean) {
    if (!store || !online || busy) return;
    setBusy(true);
    setMessage('');
    try {
      if (!confirm) {
        const { mode } = await store.status(true);
        const preview = await previewDeletion(mode);
        if (preview.state === 'ready') setScope({ mode, preview });
        else setMessage(problems[preview.state]);
      } else if (scope && phrase === expected) {
        // A lost final response must not leave an old offline ledger behind.
        await store.clearCache();
        const state = await deleteData(scope.mode, scope.preview, phrase);
        setScope(undefined);
        setPhrase('');
        if (state !== 'deleted') {
          setMessage(problems[state]);
          return;
        }
        setDeleted(true);
        clearTemporaryExports();
        try {
          await store.close();
        } finally {
          await supabase!.auth.signOut({ scope: 'local' });
        }
      }
    } catch {
      setScope(undefined);
      setPhrase('');
      setMessage('Could not verify completion. Reconnect and review the current status before retrying.');
    } finally {
      setBusy(false);
    }
  }

  return <Screen detail title="Delete financial data">
    <ListRow icon="trash" title="This action cannot be undone." status="Permanent" />
    <Card>
      <Text style={styles.body}>Disconnect all institutions in the selected environment and erase their history, edits, rules, budgets, balances, investments and recurring schedules. New Production linking stays disabled.</Text>
      <Text style={styles.body}>Your login, profile, shared categories, other environments and previously shared files remain. This phone will clear its offline copies and sign out.</Text>
      {!busy && !deleted && <ListRow icon="download" title="Export a copy first" href="/export" />}
    </Card>
    <Card>
      {scope && <>
        <Text style={styles.error}>{scope.mode.toUpperCase()} · {scope.preview.items} connections · {scope.preview.accounts} accounts · {scope.preview.transactions} ledger entries</Text>
        <Text style={styles.body}>{scope.preview.institutions.join(', ') || 'No named institutions'}</Text>
        {scope.preview.resuming && <Text style={styles.error}>Deletion started earlier. Sync is paused. Confirm to resume.</Text>}
        <Text style={styles.inputLabel}>Type {expected} to continue</Text>
        <Input accessibilityLabel="Deletion confirmation" autoCorrect={false}
          autoCapitalize="characters" value={phrase} editable={!busy} onChangeText={setPhrase} />
      </>}
      {scope && <Action label="Cancel review" disabled={busy} onPress={() => {
        setPhrase('');
        setScope(undefined);
        setMessage('');
      }} />}
      {!deleted && <Action destructive={!!scope} label={busy ? 'Working…' : scope ? 'Permanently delete financial data' : 'Review deletion'}
        disabled={!online || busy || (!!scope && phrase !== expected)} onPress={() => void run(!!scope)} />}
      {deleted ? <Text accessibilityRole="alert" style={styles.body}>Server data deleted. If still signed in, reconnect and sign out in Settings.</Text>
        : !!message && <Text accessibilityRole="alert" style={styles.error}>{message}</Text>}
    </Card>
  </Screen>;
}
