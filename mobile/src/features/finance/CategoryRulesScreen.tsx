import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { getRules, previewRule, type Rule, type RulePreview, ruleKinds, saveLedger } from '../../repositories/ledger';
import { parseTarget, targetInput } from '../budgeting/model';
import { useConnectedData } from '../connect/use-connected-data';
import { CacheNotice, Action, Card, ChoiceList, LoadingState, Screen, Input, Toggle } from '../../components/ui';

type Rules = Awaited<ReturnType<typeof getRules>>;
const kinds = Object.entries(ruleKinds).map(([value, label]) => ({ value, label }));

export function CategoryRulesScreen() {
  const { styles } = useTheme();
  const { source, remember } = useLocalSearchParams<{ source?: string; remember?: string }>();
  const read = useCallback((mode: ConnectionMode, signal: AbortSignal) => getRules(mode, signal, source), [source]);
  const { data, state, failed, reload, cached, online, fetchedAt, readOnly, changed: invalidate } = useConnectedData(['rules', source ?? null], read);
  const [editing, setEditing] = useState<Rule | null | undefined>(source ? null : undefined);
  const [saved, setSaved] = useState(false);
  return <Screen title={remember && editing === null ? "Remember this payment" : "Payment rules"} detail
    subtitle="Manual choices take priority. Rules never confirm reimbursements.">
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {online && failed && <Card>
      <Text style={styles.error} accessibilityRole="alert">Unable to refresh rules.</Text>
      <Action label="Retry" onPress={reload} />
    </Card>}
    {!data && !failed && <LoadingState label="Loading rules…" />}
    {data && state && (!readOnly && editing !== undefined ?
      <RuleEditor remember={remember === '1' && editing === null && !!source} data={data} rule={editing} mode={state.mode} close={(changed) => {
        if (changed) invalidate?.('ledger');
        setEditing(undefined); setSaved(changed);
        if (!changed) reload();
      }} /> :
      <>
        {saved && <Text style={styles.muted}>Rules updated.</Text>}
        <Action disabled={readOnly} label="New rule" emphasis onPress={() => setEditing(null)} />
        {data.rules.length === 0 && <Text style={styles.muted}>No payment rules yet.</Text>}
        {data.rules.map((rule) => <Card key={rule.id}>
          <Text style={styles.inputLabel}>{ruleKinds[rule.rule_type]} {rule.match_value ??
            data.accounts.find((a) => a.value === rule.account_id)?.label ?? 'Unavailable account'}</Text>
          <Text style={styles.muted}>{[
            channels.find(c => c.value === rule.payment_channel)?.label, rule.direction,
            rule.rule_type !== 'account' && rule.account_id && (data.accounts.find(a => a.value === rule.account_id)?.label ?? 'Unavailable account'),
            rule.amount_minor && formatBalance(rule.amount_minor, rule.currency_code),
          ].filter(Boolean).join(' · ')}</Text>
          <Text style={styles.body}>{[data.options.find(o => o.value === rule.category_id)?.label,
            rule.assign_flow].filter(Boolean).join(' · ')}</Text>
          <Text style={styles.muted}>Priority {rule.priority} · {rule.applies_from ? 'From first save' : 'Includes history'}
            {!rule.is_active ? ' · Disabled' : data.options.some(o => o.value === rule.category_id && o.archived)
              ? ' · Paused for new imports' : ''}</Text>
          <Action disabled={readOnly} label="Edit rule" onPress={() => setEditing(rule)} />
        </Card>)}
      </>)}
  </Screen>;
}

const channels = [
  { value: '', label: 'Any channel' }, { value: 'zelle', label: 'Zelle' },
  { value: 'venmo', label: 'Venmo' }, { value: 'other', label: 'Other' },
];
const directions = [
  { value: '', label: 'Either' }, { value: 'outgoing', label: 'Outgoing' }, { value: 'incoming', label: 'Incoming' },
];
const flows = [
  { value: '', label: 'Keep automatic type' }, { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' }, { value: 'transfer', label: 'Transfer' },
  { value: 'adjustment', label: 'Adjustment' },
];

type Review = { result: RulePreview; payload: Record<string, unknown>; remove: boolean };

function RuleEditor({ data, rule, mode, close, remember }: {
  remember: boolean;
  data: Rules; rule: Rule | null; mode: ConnectionMode; close: (changed: boolean) => void;
}) {
  const { styles } = useTheme();
  const source = rule ? null : data.source;
  const peer = source?.payment_channel === 'zelle' || source?.payment_channel === 'venmo';
  const [advanced, setAdvanced] = useState(!remember);
  const [kind, setKind] = useState<string>(rule?.rule_type ??
    (source && ((peer && source.description) || !source.original_merchant) ? 'description_contains' : 'merchant_exact'));
  const [term, setTerm] = useState(rule?.match_value ??
    (kind === 'description_contains' ? source?.description : source?.original_merchant) ?? '');
  const [channel, setChannel] = useState<string>(rule?.payment_channel ?? (peer ? source.payment_channel : remember ? 'other' : '') ?? '');
  const [direction, setDirection] = useState<string>(rule?.direction ??
    (source ? source.amount.startsWith('-') ? 'outgoing' : 'incoming' : ''));
  const [account, setAccount] = useState(rule?.account_id ?? (peer || remember ? source?.account_id : '') ?? '');
  const available = data.options.filter(o => !o.archived);
  const suggested = source?.category_source === 'fallback' ? undefined : available.find(o => o.value === source?.category_id);
  const [category, setCategory] = useState(rule?.category_id ?? suggested?.value ?? '');
  const archived = data.options.find(o => o.archived && o.value === category);
  const [flow, setFlow] = useState<string>(rule?.assign_flow ??
    (remember && (source?.flow === 'expense' || source?.flow === 'income') ? source.flow : ''));
  const [currency, setCurrency] = useState(rule?.currency_code ?? source?.currency ?? 'USD');
  const [exact, setExact] = useState(!!rule?.amount_minor);
  const [amount, setAmount] = useState(rule?.amount_minor ? targetInput(rule.amount_minor, currency)
    : source ? targetInput(source.amount.replace(/^-/, ''), currency) : '');
  const [priority, setPriority] = useState(String(rule?.priority ?? 100));
  const [active, setActive] = useState(rule?.is_active ?? true);
  const [history, setHistory] = useState(!!rule && !rule.applies_from);
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const accountOnly = kind === 'account';
  const limit = !accountOnly && exact;
  const minor = limit && /^[A-Z]{3}$/.test(currency) ? parseTarget(amount, currency) : null;
  const specific = term.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(word =>
    word.length >= 2 && /\p{L}/u.test(word) && !'venmo'.includes(word) && !'zelle'.includes(word) &&
    !'plaid chase schwab fidelity bank payment payments to from for transfer received sent debit credit online purchase transaction ach p2p usd'.split(' ').includes(word));
  const evidence = kind === 'description_contains' ? source?.description : source?.original_merchant;
  const supported = !remember || (!!evidence && (kind === 'merchant_exact' ?
    evidence.trim().toLowerCase() === term.trim().toLowerCase() : evidence.toLowerCase().includes(term.trim().toLowerCase())));
  const valid = supported && !(archived && active) && /^\d{1,4}$/.test(priority) && (accountOnly ? category && account :
    specific && term.trim().length <= 160 && (category || flow) && (!flow || direction) &&
    (!limit || (minor && minor !== '0')));
  const needsPreview = history || !!rule || remember;
  const trial = remember && !history;
  const fields = {
    kind, term: accountOnly ? null : term.trim(), account: account || null, category: category || null,
    priority: Number(priority), active, history, channel: accountOnly ? null : channel || null,
    direction: accountOnly ? null : direction || null, flow: accountOnly ? null : flow || null,
    currency: limit ? currency : null, amount: minor,
  };

  async function submit(remove = false) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      if (!review && (remove || needsPreview)) {
        const result = await previewRule(mode, rule, remove ? { remove: true } : trial ? { ...fields, history: true } : fields);
        setReview({ result, remove, payload: remove ? {} : fields });
        setBusy(false);
        return;
      }
      await saveLedger(mode, review?.remove ? 'delete_rule' : 'save_rule', rule,
        review && !trial ? { ...review.payload, stamp: review.result.stamp } : fields);
      close(true);
    } catch {
      setReview(undefined);
      setFailed(true);
      setBusy(false);
    }
  }

  if (review) {
    const { result, remove } = review;
    return <Card>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{remove ? 'Delete rule?' : 'Review changes'}</Text>
      {trial && <Text style={styles.body}>Future payments only. These examples show how the rule would have worked. Saving changes no earlier transactions.</Text>}
      {remember && <Text style={styles.inputLabel}>{term} · {available.find(o => o.value === category)?.label ?? 'Automatic category'} · {flow || 'Automatic type'}</Text>}
      <Text style={styles.body}>{result.count} existing transactions would change · {result.unchanged} unchanged</Text>
      <Text style={styles.muted}>Protected payments and higher priority matches can stay unchanged. Check the recipient and dates before confirming.</Text>
      {result.totals.length > 0 && <Text style={styles.inputLabel}>Totals for changed transactions</Text>}
      {result.totals.map(t => <View key={t.currency}>
        <Text style={styles.inputLabel}>{t.currency} · {t.entries} {t.entries === 1 ? 'transaction' : 'transactions'}</Text>
        <Text style={styles.body}>Spending {formatBalance(t.beforeSpending, t.currency)} → {formatBalance(t.afterSpending, t.currency)}</Text>
        <Text style={styles.body}>Income {formatBalance(t.beforeIncome, t.currency)} → {formatBalance(t.afterIncome, t.currency)}</Text>
      </View>)}
      {result.unchangedExamples?.map((row, i) => <Text style={styles.muted} key={'kept' + i}>
        {row.date} · {row.label} · {formatBalance(row.amount, row.currency)} · Unchanged
      </Text>)}
      {result.examples.map((row, i) => <View key={i}>
        <Text style={styles.inputLabel}>{row.label}</Text>
        <Text style={styles.body}>{row.date} · {formatBalance(row.amount, row.currency)}</Text>
        <Text style={styles.muted}>{row.beforeCategory ?? 'Uncategorized'} · {row.beforeFlow} → {row.afterCategory ?? 'Uncategorized'} · {row.afterFlow}</Text>
      </View>)}
      {result.count > result.examples.length && <Text style={styles.muted}>Showing the most recent {result.examples.length}. {!trial && 'Confirmation applies to all ' + result.count + ' changes.'}</Text>}
      <Action disabled={busy} emphasis={!remove} destructive={remove} label={remove ? 'Confirm deletion' : trial ? 'Save for future payments' : 'Confirm and save rule'}
        onPress={() => submit()} />
      <Action disabled={busy} label="Back to rule" onPress={() => setReview(undefined)} />
    </Card>;
  }

  return <>
    <Card>
      {remember && <>
        <Text style={styles.inputLabel}>{kind === 'merchant_exact' ? 'Same merchant' :
          peer && source?.payment_channel === 'zelle' && source.amount.startsWith('-') ? 'Same recipient' : 'Same payment description'}</Text>
        <Text style={styles.muted}>{[direction, channels.find(c => c.value === channel)?.label,
          data.accounts.find(a => a.value === account)?.label ?? source?.account].filter(Boolean).join(' · ')}</Text>
        {!evidence && <Text style={styles.error}>No usable name or description for this match. A payment service or amount alone is not enough.</Text>}
        {!!evidence && !supported && <Text style={styles.error}>Use wording from the original payment.</Text>}
        <Action label={advanced ? 'Hide advanced options' : 'Advanced options'} disabled={busy} onPress={() => setAdvanced(!advanced)} />
      </>}
      {advanced && <ChoiceList disabled={busy} label="Match" options={remember ? kinds.filter(o => o.value !== 'account') : kinds} selected={kind} onSelect={(value) => {
        setKind(value);
        if (value === 'account' && !account && source) setAccount(source.account_id);
        if (source) setTerm((value === 'description_contains' ? source.description : source.original_merchant) ?? '');
      }} />}
      {!accountOnly && <>
        <Input editable={!busy} accessibilityLabel="Match text" placeholder="Recipient, merchant or description"
          value={term} maxLength={160} onChangeText={setTerm} />
        <Text style={styles.muted}>{kind === 'merchant_exact' ? 'Match the original merchant name exactly.' :
          'Use a distinctive name or phrase from the original payment. Remove changing dates and reference numbers.'}</Text>
        {!!term && !specific && <Text style={styles.error}>Include more than a payment service or amount.</Text>}
        {advanced && <>
        <ChoiceList disabled={busy} label="Payment channel" options={channels} selected={channel} onSelect={setChannel} />
        <ChoiceList disabled={busy} label="Direction" options={directions} selected={direction} onSelect={value => {
          setDirection(value);
          if (!value || (value === 'outgoing' && flow === 'income') || (value === 'incoming' && flow === 'expense')) setFlow('');
        }} />
        </>}
      </>}
      {advanced && <>
      <ChoiceList disabled={busy} label="Account" selected={account} onSelect={setAccount}
        options={accountOnly ? data.accounts : [{ value: '', label: 'Any account' }, ...data.accounts]} />
      {!accountOnly && <>
        <View style={styles.row}>
          <Text style={[styles.rowLabel, styles.inputLabel]}>Match exact amount</Text>
          <Toggle disabled={busy} accessibilityLabel="Match exact amount" value={exact} onValueChange={setExact} />
        </View>
        {exact && <>
          <Input accessibilityLabel="Amount" editable={!busy} keyboardType="decimal-pad" maxLength={24}
            placeholder="Positive amount" value={amount} onChangeText={setAmount} />
          <Input accessibilityLabel="Currency" editable={!busy} autoCapitalize="characters" maxLength={3}
            placeholder="Currency code" value={currency} onChangeText={value => setCurrency(value.toUpperCase())} />
          {(!minor || minor === '0') && <Text style={styles.error}>Enter a positive amount and three-letter currency.</Text>}
        </>}
      </>}
      </>}
    </Card>
    <Card>
      {archived && <Text style={styles.muted}>{archived.label}. Choose another category, disable this rule or restore the category in Settings.</Text>}
      <ChoiceList disabled={busy} label="Assign category" options={accountOnly ? available :
        [{ value: '', label: 'Keep automatic category' }, ...available]} selected={category} onSelect={setCategory} />
      {!advanced && direction === 'outgoing' && <ChoiceList label="Count as" disabled={busy} selected={flow} onSelect={setFlow}
        options={[{ value: 'expense', label: 'Purchase or shared expense' }, { value: '', label: 'Category only' }]} />}
      {advanced && !accountOnly && (direction ? <ChoiceList disabled={busy} label="Cashflow type"
        options={flows.filter(f => f.value !== (direction === 'outgoing' ? 'income' : 'expense'))} selected={flow} onSelect={setFlow} />
        : <Text style={styles.muted}>Choose a direction to assign a cashflow type.</Text>)}
      {!accountOnly && direction === 'outgoing' && channel && channel !== 'other' && !flow && <Text style={styles.muted}>
        A category alone leaves an unclassified payment in review. Choose a purchase to count it toward spending.
      </Text>}
      {!accountOnly && flow === 'income' && <Text style={styles.muted}>Only use Income for genuine earnings. Leave reimbursements for review.</Text>}
      {advanced && <>
      <Text style={styles.inputLabel}>Priority (0–9999) · Lower numbers run first</Text>
      <Input editable={!busy} accessibilityLabel="Priority" keyboardType="number-pad" maxLength={4}
        value={priority} onChangeText={setPriority} />
      <View style={styles.row}>
        <Text style={[styles.rowLabel, styles.inputLabel]}>Enabled</Text>
        <Toggle disabled={busy} accessibilityLabel="Enabled" value={active} onValueChange={setActive} />
      </View>
      </>}
      {(!rule || rule.applies_from) && <View style={styles.row}>
        <Text style={[styles.rowLabel, styles.inputLabel]}>Include earlier transactions</Text>
        <Toggle disabled={busy} accessibilityLabel="Include earlier transactions" value={history} onValueChange={setHistory} />
      </View>}
      <Text style={styles.muted}>{history ? 'Preview changes to existing payments before saving.' : rule ?
        'Applies from the original save date. Preview any changes before saving.' :
        'Only future imports will use this rule. Include earlier transactions to update existing payments.'}</Text>
      {failed && <Text style={styles.error} accessibilityRole="alert">Could not verify this rule. Check the match or refresh and preview changes again.</Text>}
      <Action label={needsPreview ? 'Preview changes' : 'Save rule'} emphasis disabled={busy || !valid} onPress={() => submit()} />
      {rule && <Action destructive label="Delete rule" disabled={busy} onPress={() => submit(true)} />}
      <Action label="Cancel" disabled={busy} onPress={() => close(false)} />
    </Card>
  </>;
}
