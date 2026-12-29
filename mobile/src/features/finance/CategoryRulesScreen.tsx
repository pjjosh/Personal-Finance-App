import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import { getRules, type Rule, ruleKinds, saveLedger } from '../../repositories/ledger';
import { useConnectedData } from '../connect/use-connected-data';
import { CacheNotice, Action, Card, ChoiceList, LoadingState, Screen, Input, Toggle } from '../../components/ui';

type Rules = Awaited<ReturnType<typeof getRules>>;
const kinds = Object.entries(ruleKinds).map(([value, label]) => ({ value, label }));

export function CategoryRulesScreen() {
  const { styles } = useTheme();
  const { source } = useLocalSearchParams<{ source?: string }>();
  const read = useCallback((mode: ConnectionMode, signal: AbortSignal) => getRules(mode, signal, source), [source]);
  const { data, state, failed, reload, cached, online, fetchedAt, readOnly, changed: invalidate } = useConnectedData(['rules', source ?? null], read);
  const [editing, setEditing] = useState<Rule | null | undefined>(source ? null : undefined);
  const [saved, setSaved] = useState(false);
  return <Screen title="Category rules" detail
    subtitle="Lower numbers run first. Changes apply to past and future activity. Manual categories always win.">
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {online && failed && <Card>
      <Text style={styles.error} accessibilityRole="alert">Unable to refresh rules.</Text>
      <Action label="Retry" onPress={reload} />
    </Card>}
    {!data && !failed && <LoadingState label="Loading rules…" />}
    {data && state && (!readOnly && editing !== undefined ?
      <RuleEditor data={data} rule={editing} mode={state.mode} close={(changed) => {
        if (changed) invalidate?.('ledger');
        setEditing(undefined); setSaved(changed);
        if (!changed) reload();
      }} /> :
      <>
        {saved && <Text style={styles.muted}>Rules updated.</Text>}
        <Action disabled={readOnly} label="New rule" emphasis onPress={() => setEditing(null)} />
        {data.rules.length === 0 && <Text style={styles.muted}>No category rules yet.</Text>}
        {data.rules.map((rule) => <Card key={rule.id}>
          <Text style={styles.inputLabel}>{ruleKinds[rule.rule_type]} {rule.match_value ??
            data.accounts.find((a) => a.value === rule.account_id)?.label ?? 'Unavailable account'}</Text>
          <Text style={styles.muted}>{data.options.find((o) => o.value === rule.category_id)?.label} · Priority {rule.priority}
            {rule.is_active ? '' : ' · Disabled'}</Text>
          <Action disabled={readOnly} label="Edit rule" onPress={() => setEditing(rule)} />
        </Card>)}
      </>)}
  </Screen>;
}

function RuleEditor({ data, rule, mode, close }: {
  data: Rules; rule: Rule | null; mode: ConnectionMode; close: (changed: boolean) => void;
}) {
  const { styles } = useTheme();
  const source = rule ? null : data.source;
  const [kind, setKind] = useState<string>(rule?.rule_type ?? (source && !source.original_merchant ? 'description_contains' : 'merchant_exact'));
  const [term, setTerm] = useState(rule?.match_value ?? source?.original_merchant ?? source?.description ?? '');
  const [account, setAccount] = useState(rule?.account_id ?? source?.account_id ?? '');
  const [category, setCategory] = useState(rule?.category_id ?? source?.category_id ?? '');
  const [priority, setPriority] = useState(String(rule?.priority ?? 100));
  const [active, setActive] = useState(rule?.is_active ?? true);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const valid = category && /^\d{1,4}$/.test(priority) && (kind === 'account' ? account : term.trim() && term.length <= 160);
  async function save(remove: boolean) {
    setBusy(true);
    setFailed(false);
    try {
      await saveLedger(mode, remove ? 'delete_rule' : 'save_rule', rule, remove ? {} : {
        kind, term: kind === 'account' ? null : term.trim(), account: kind === 'account' ? account : null,
        category, priority: Number(priority), active,
      });
      close(true);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }
  return <Card>
    <ChoiceList disabled={busy} label="Match" options={kinds} selected={kind} onSelect={(value) => {
      setKind(value);
      if (source) setTerm((value === 'description_contains' ? source.description : source.original_merchant) ?? '');
    }} />
    {kind === 'account' ? <ChoiceList disabled={busy} label="Account" options={data.accounts} selected={account} onSelect={setAccount} /> :
      <Input editable={!busy} accessibilityLabel="Match text" placeholder="Match text"
        value={term} maxLength={160} onChangeText={setTerm} />}
    <ChoiceList disabled={busy} label="Assign category" options={data.options} selected={category} onSelect={setCategory} />
    <Text style={styles.inputLabel}>Priority (0–9999)</Text>
    <Input editable={!busy} accessibilityLabel="Priority" keyboardType="number-pad" maxLength={4} value={priority}
      onChangeText={setPriority} />
    <View style={styles.row}>
      <Text style={[styles.rowLabel, styles.inputLabel]}>Enabled</Text>
      <Toggle disabled={busy} accessibilityLabel="Enabled" value={active} onValueChange={setActive} />
    </View>
    {failed && <Text style={styles.error} accessibilityRole="alert">Could not save. Retry or cancel to refresh.</Text>}
    <Action label="Save rule" emphasis disabled={busy || !valid} onPress={() => save(false)} />
    {rule && <Action destructive label={confirm ? 'Confirm deletion' : 'Delete rule'} disabled={busy}
      onPress={() => confirm ? save(true) : setConfirm(true)} />}
    <Action label="Cancel" disabled={busy} onPress={() => close(false)} />
  </Card>;
}
