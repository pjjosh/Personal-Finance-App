import type { CategoryOption } from '../../repositories/categories';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { Action, Card, ChoiceList, Input, LoadingState, Section } from '../../components/ui';
import { ListRow } from '../../components/ListRow';
import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { type Entry, saveLedger } from '../../repositories/ledger';
import { type ExpenseOption, getExpenseOptions, type Portion } from '../../repositories/reimbursements';
import { useTheme } from '../../theme/ThemeProvider';
import { parseTarget, targetInput } from '../budgeting/model';
import { useFinance } from '../connect/FinanceProvider';

const labels = {
  linked_expense: 'Linked reimbursement', category_only: 'Unlinked reimbursement',
  income: 'Income', adjustment: 'Adjustment',
};
type Draft = {
  kind: Portion['kind']; input: string; category?: string; expense?: string; version?: string;
  label?: string; capacity?: string;
};
type Props = {
  entry: Entry; options: CategoryOption[]; mode: ConnectionMode;
  reload: () => void; readOnly: boolean; possibleTransfer: boolean;
  editing: boolean; setEditing: (value: boolean) => void;
};

function currentLines(entry: Entry): Draft[] {
  return (entry.portions ?? []).filter(p => p.receipt === entry.id && p.status === 'confirmed').map(p => ({
    kind: p.kind, input: targetInput(p.amount, entry.currency), category: p.category ?? undefined,
    expense: p.expense ?? undefined, version: p.otherVersion ?? undefined, label: p.otherLabel ?? undefined,
  }));
}

function Expenses({ mode, entry, choose, dismiss, lines, disabled, canDismiss }: {
  mode: ConnectionMode; entry: Entry; choose: (item: ExpenseOption) => void;
  dismiss: (item: ExpenseOption) => void; lines: Draft[]; disabled: boolean; canDismiss: boolean;
}) {
  const { styles } = useTheme();
  const [text, setText] = useState('');
  const [query, setQuery] = useState<{ search: string | null; page: number }>({ search: null, page: 0 });
  const [items, setItems] = useState<ExpenseOption[] | null>();
  const { search, page } = query;
  useEffect(() => {
    const controller = new AbortController();
    getExpenseOptions(mode, entry.id, query.search, query.page, controller.signal).then(result => {
      if (!controller.signal.aborted) setItems(result);
    }).catch(() => { if (!controller.signal.aborted) setItems(null); });
    return () => controller.abort();
  }, [entry.id, mode, query]);
  function load(search: string | null, page = 0) {
    setItems(undefined);
    setQuery({ search, page });
  }
  const money = (n: string) => formatBalance(n, entry.currency);
  const choices = items?.slice(0, 25).filter(item => !lines.some(line => line.expense === item.id));
  return <Section title={search === null ? 'Suggested expenses' : 'Expense history'}>
    <Input accessibilityLabel="Search expenses" placeholder="Merchant or leave blank for all" value={text}
      onChangeText={setText} editable={!disabled} maxLength={160} />
    <Action label="Search full history" disabled={disabled} onPress={() => load(text)} />
    {search !== null && <Action label="Back to suggestions" onPress={() => load(null)} disabled={disabled} />}
    {items === undefined ? <LoadingState label="Finding expenses…" /> : items === null ? <>
      <Text style={styles.error}>Could not load expenses.</Text>
      <Action label="Retry search" onPress={() => load(search, page)} disabled={disabled} />
    </> : !choices?.length && <Text style={styles.muted}>No more eligible expenses here. You can search all dates or assign a category.</Text>}
    {choices?.map(item => <Card key={item.id}>
      <Text style={styles.body}>{item.merchant} · {money(item.amount)}</Text>
      <Text style={styles.muted}>{item.date} · {item.category ?? 'Uncategorized'} · {money(item.capacity)} available</Text>
      {search === null && <Text style={styles.muted}>{item.ambiguous ? 'Tied score · ' : ''}{item.score}/100 · {item.reasons.join(' · ')}</Text>}
      <Action label="Add expense" disabled={disabled} onPress={() => choose(item)} />
      {search === null && canDismiss && <Action label="Dismiss suggestion" disabled={disabled} onPress={() => dismiss(item)} />}
    </Card>)}
    {page > 0 && <Action label="Newer expenses" disabled={disabled} onPress={() => load(search, page - 1)} />}
    {items && items.length > 25 && <Action label="Older expenses" disabled={disabled} onPress={() => load(search, page + 1)} />}
  </Section>;
}

export function ReimbursementEditor({ entry, options, mode, reload, readOnly, possibleTransfer, editing, setEditing }: Props) {
  const { styles } = useTheme();
  const { store } = useFinance();
  const [lines, setLines] = useState(() => currentLines(entry));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const parts = entry.portions ?? [];
  const receipt = parts.some(p => p.receipt === entry.id);
  const incoming = BigInt(entry.amount) > 0n;
  const eligible = incoming && ['wallet_review', 'zelle_review'].includes(entry.cashflow_source) &&
    !!entry.payment_channel && !entry.pending && !entry.excluded_from_budget && !entry.transfer_group_id &&
    !entry.transfer_conflict && !possibleTransfer;
  const money = (n: string) => formatBalance(n, entry.currency);
  if (!parts.length && !eligible) {
    if (entry.payment_channel && entry.review && !entry.pending) return <Text style={styles.muted}>
      {entry.cashflow_source === 'payment_reversal' || entry.cashflow_source === 'zelle_conflict' ?
        'Payment details changed or conflict. Check the original movement before choosing a treatment.' : possibleTransfer ? 'Resolve the possible transfer before assigning this payment.' : !incoming ?
        'For a shared purchase, edit the transaction and choose Expense. For money moved between your own accounts, choose Transfer.' :
        'Check the payment details and cashflow type before including this payment in totals.'}
    </Text>;
    return null;
  }
  const recovered = entry.recovered_minor ?? '0';
  const amounts = lines.map(line => parseTarget(line.input, entry.currency));
  const remaining = BigInt(entry.amount) - amounts.reduce((total, amount) => total + BigInt(amount ?? '0'), 0n);
  const invalid = lines.some((line, index) => {
    const amount = amounts[index];
    return !amount || amount === '0' || (line.capacity && BigInt(amount) > BigInt(line.capacity)) ||
      (line.kind === 'category_only' && !line.category);
  });
  const dirty = JSON.stringify(lines) !== JSON.stringify(currentLines(entry));
  const suspended = parts.some(p => p.status === 'needs_review');
  function reset() {
    setLines(currentLines(entry));
    setEditing(false);
    setFailed(false);
  }
  async function save(item?: ExpenseOption) {
    if (busy || readOnly) return;
    setBusy(true);
    setFailed(false);
    try {
      if (item) await saveLedger(mode, 'reject_reimbursement', entry, { expense: item.id, version: item.version });
      else await saveLedger(mode, 'allocate', entry, {
        currency: entry.currency,
        lines: lines.map(({ kind, category, expense, version }, index) => ({
          kind, amount: amounts[index], ...(kind === 'linked_expense' ? { expense, version } :
            kind === 'category_only' ? { category } : {}),
        })),
      });
      store?.changed('ledger');
    } catch {
      setBusy(false);
      setFailed(true);
    }
  }
  const full = busy || lines.length >= 50;
  function add(kind: Draft['kind'], item?: ExpenseOption) {
    const value = item && BigInt(item.capacity) < remaining ? BigInt(item.capacity) : remaining;
    setLines([...lines, { kind, input: value > 0n ? targetInput(value.toString(), entry.currency) : '',
      expense: item?.id, version: item?.version, label: item?.merchant, capacity: item?.capacity }]);
  }
  function change(index: number, update: Partial<Draft>) {
    setLines(lines.map((line, i) => index === i ? { ...line, ...update } : line));
  }
  return <Section title={eligible || receipt ? 'Payment allocation' : 'Reimbursements'}>
    <Card>
      {!receipt && !eligible && !incoming && entry.flow === 'expense' &&
        <Text style={styles.body}>{money(recovered)} recovered · {money((-BigInt(entry.amount) - BigInt(recovered)).toString())} personal cost</Text>}
      {eligible && <Text style={styles.body}>{money(entry.unresolved_minor ?? entry.amount)} unassigned</Text>}
      {parts.map(p => {
        const other = p.receipt === entry.id ? p.expense : p.receipt;
        return <ListRow key={p.id} icon="activity" title={p.otherLabel ?? labels[p.kind]}
          subtitle={[p.otherDate, p.categoryName, p.otherLabel && labels[p.kind],
            p.status === 'needs_review' && 'Suspended · ' + p.reason?.replaceAll('_', ' ')].filter(Boolean).join(' · ')}
          value={formatBalance(p.amount, p.currency)}
          href={other && p.otherLabel ? { pathname: '/connected-transaction/[id]', params: { id: other } } : undefined} />;
      })}
      {suspended && <Text style={styles.muted}>Suspended amounts are excluded. Saving a new split replaces these decisions.</Text>}
      {eligible && !receipt && <Text style={styles.muted}>Assign a reimbursement or use Edit transaction for income, an adjustment or a transfer. Unassigned amounts stay in Needs review.</Text>}
      {!readOnly && !editing && (eligible || receipt) &&
        <Action label={receipt ? 'Edit allocation' : 'Assign payment'} onPress={() => setEditing(true)} />}
    </Card>
    {editing && !readOnly && <>
      {lines.map((line, index) => <Card key={index}>
        <Text style={styles.body}>{line.label ?? labels[line.kind]}</Text>
        {line.kind === 'category_only' && <ChoiceList label="Offset category" selected={line.category ?? ''}
          options={options.filter(o => !o.archived || o.value === line.category)} disabled={busy} onSelect={category => change(index, { category })} />}
        {options.some(o => o.archived && o.value === line.category) &&
          <Text style={styles.muted}>Keep this archived offset, choose an active category or remove the portion.</Text>}
        <Input accessibilityLabel={'Amount ' + (index + 1)} value={line.input}
          editable={!busy && !options.some(o => o.archived && o.value === line.category)}
          onChangeText={input => change(index, { input })} keyboardType="decimal-pad" maxLength={24} />
        <Action label="Remove portion" disabled={busy} onPress={() => setLines(lines.filter((_, i) => i !== index))} />
      </Card>)}
      <Card>
        {invalid || remaining < 0n ? <Text style={styles.error}>Check amounts, expense limits and categories.</Text> :
          <Text style={styles.body}>{money(remaining.toString())} left for review</Text>}
        {failed && <>
          <Text accessibilityRole="alert" style={styles.error}>Could not save. The payment or available amount may have changed.</Text>
          <Action label="Discard and refresh" onPress={() => { reset(); reload(); }} />
        </>}
        <Action label={busy ? 'Saving…' : !lines.length && receipt ? 'Unlink all portions' : 'Confirm allocation'} emphasis
          disabled={busy || !lines.length && !receipt || lines.length > 0 && (!eligible || invalid || remaining < 0n) || !dirty && !suspended}
          onPress={() => save()} />
        {dirty && <Action label="Undo draft changes" disabled={busy} onPress={() => setLines(currentLines(entry))} />}
        <Action label="Review later" disabled={busy} onPress={reset} />
      </Card>
      {eligible && <>
        <Text style={styles.muted}>An unlinked reimbursement reduces spending in one category. Remove that portion before linking it to a charge.</Text>
        <Action label="Add unlinked reimbursement" disabled={full} onPress={() => add('category_only')} />
        <Action label="Add income" disabled={full} onPress={() => add('income')} />
        <Action label="Add adjustment" disabled={full} onPress={() => add('adjustment')} />
        <Expenses mode={mode} entry={entry} choose={item => add('linked_expense', item)} lines={lines}
          dismiss={save} disabled={full} canDismiss={!dirty} />
      </>}
    </>}
  </Section>;
}
