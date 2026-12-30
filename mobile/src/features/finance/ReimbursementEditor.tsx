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
  merchant_refund: 'Merchant refund', linked_expense: 'Linked reimbursement', category_only: 'Unlinked reimbursement',
  income: 'Income', adjustment: 'Adjustment',
};
type Draft = {
  kind: Portion['kind']; input: string; category?: string; expense?: string; version?: string;
  label?: string; capacity?: string; inherited?: string;
};
type Props = {
  entry: Entry; options: CategoryOption[]; mode: ConnectionMode;
  reload: () => void; readOnly: boolean; possibleTransfer: boolean;
  editing: boolean; setEditing: (value: boolean) => void;
};

function currentLines(entry: Entry): Draft[] {
  return (entry.portions ?? []).filter(p => p.receipt === entry.id && p.status === 'confirmed').map(p => ({
    kind: p.kind, input: targetInput(p.amount, entry.currency), category: p.kind === 'category_only' ? p.category ?? undefined : undefined,
    inherited: p.expense ? p.categoryName ?? 'Uncategorized' : undefined,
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
    </> : !choices?.length && <Text style={styles.muted}>No more eligible expenses here. Search the full history for another purchase.</Text>}
    {choices?.map(item => <Card key={item.id}>
      <Text style={styles.body}>{item.merchant} · {money(item.amount)}</Text>
      <Text style={styles.muted}>{item.date} · {item.category ?? 'Uncategorized'} · {money(item.capacity)} available</Text>
      {search === null && <Text style={styles.muted}>{item.ambiguous ? 'Several possible matches · ' : ''}{item.reasons.join(' · ')}</Text>}
      {BigInt(item.capacity) < BigInt(entry.amount) && <Text style={styles.muted}>
        {item.capacity === '0' ? 'Already fully recovered. Review earlier refunds and repayments on the purchase.' :
          'Only ' + money(item.capacity) + ' can be linked after earlier refunds and repayments.'}
      </Text>}
      <Action label="Add expense" disabled={disabled || item.capacity === '0'} onPress={() => choose(item)} />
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
  const refund = !!entry.is_refund;
  const assignedRefund = BigInt(entry.linked_refund_minor ?? '0');
  const eligible = incoming && (refund || (!!entry.payment_channel && ['wallet_review', 'zelle_review'].includes(entry.cashflow_source))) && !entry.pending && !entry.excluded_from_budget && !entry.transfer_group_id &&
    !entry.transfer_conflict && !possibleTransfer;
  const money = (n: string) => formatBalance(n, entry.currency);
  if (!parts.length && !eligible && !(entry.flow === 'expense' && !incoming && !entry.pending)) {
    if (entry.payment_channel && entry.review && !entry.pending) return <Text style={styles.muted}>
      {entry.cashflow_source === 'payment_reversal' || entry.cashflow_source === 'zelle_conflict' ?
        'Payment details changed or conflict. Check the original movement before choosing a treatment.' : possibleTransfer ? 'Resolve the possible transfer before assigning this payment.' : !incoming ?
        'For a shared purchase, edit the transaction and choose Expense. For money moved between your own accounts, choose Transfer.' :
        'Check the payment details and cashflow type before including this payment in totals.'}
    </Text>;
    return null;
  }
  const recovered = entry.recovered_minor ?? '0';
  const refunded = entry.refunded_minor ?? '0';
  const reimbursements = (BigInt(recovered) - BigInt(refunded)).toString();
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
          kind, amount: amounts[index], ...(kind === 'linked_expense' || kind === 'merchant_refund' ? { expense, version } :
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
      inherited: item ? item.category ?? 'Uncategorized' : undefined, expense: item?.id, version: item?.version, label: item?.merchant, capacity: item?.capacity }]);
  }
  function change(index: number, update: Partial<Draft>) {
    setLines(lines.map((line, i) => index === i ? { ...line, ...update } : line));
  }
  return <Section title={refund ? 'Merchant refund' : eligible || receipt ? 'Payment allocation' : 'Personal cost'}>
    <Card>
      {!receipt && !eligible && !incoming && entry.flow === 'expense' && <>
        <Text style={styles.muted}>Original purchase {money((-BigInt(entry.amount)).toString())}</Text>
        <Text style={styles.muted}>Refunds {money(refunded)} · Reimbursements {money(reimbursements)}</Text>
        <Text style={styles.body}>{money(recovered)} recovered · {money((-BigInt(entry.amount) - BigInt(recovered)).toString())} personal cost</Text>
      </>}
      {refund && eligible && <Text style={styles.muted}>This credit already reduces spending. Link it to use the purchase category. Any remainder stays in the refund’s own category.</Text>}
      {refund && assignedRefund > 0n && <Text style={styles.body}>{money(assignedRefund.toString())} linked · {money((BigInt(entry.amount) - assignedRefund).toString())} unlinked</Text>}
      {eligible && !refund && <Text style={styles.body}>{entry.unresolved_minor === '0' ? 'Fully assigned' :
        money(entry.unresolved_minor ?? entry.amount) + ' unassigned'}</Text>}
      {parts.map(p => {
        const other = p.receipt === entry.id ? p.expense : p.receipt;
        return <ListRow key={p.id} icon="activity" title={p.otherLabel ?? labels[p.kind]}
          subtitle={[p.otherDate, p.categoryName, p.otherLabel && labels[p.kind],
            p.status === 'needs_review' && 'Suspended · ' + p.reason?.replaceAll('_', ' ')].filter(Boolean).join(' · ')}
          value={formatBalance(p.amount, p.currency)}
          href={other && p.otherLabel ? { pathname: '/connected-transaction/[id]', params: { id: other } } : undefined} />;
      })}
      {suspended && <Text style={styles.muted}>Check these links before saving. A paused link no longer reduces the original purchase cost. Merchant credits still count separately when eligible.</Text>}
      {eligible && !refund && !receipt && <Text style={styles.muted}>Choose a purchase you were paid back for, or decide how to count the money. Any unassigned amount stays in Needs review.</Text>}
      {!readOnly && !editing && (eligible || receipt) &&
        <Action label={refund ? receipt ? 'Edit refund links' : 'Link refund' : receipt ? 'Edit allocation' : 'Assign payment'} onPress={() => setEditing(true)} />}
      {!readOnly && !editing && refund && eligible && !!entry.undo_refunds?.length &&
        <Action label="Undo last refund change" onPress={() => {
          setLines((entry.undo_refunds ?? []).map(p => ({ kind: 'merchant_refund', expense: p.expense,
            version: p.version, label: p.label, inherited: p.category ?? 'Uncategorized', input: targetInput(p.amount, entry.currency) })));
          setEditing(true);
        }} />}
    </Card>
    {editing && !readOnly && <>
      <Text style={styles.muted}>Select a purchase and check the amount. Linked amounts use the original category automatically.</Text>
      {lines.map((line, index) => <Card key={index}>
        <Text style={styles.body}>{line.label ?? labels[line.kind]}</Text>
        {line.inherited && <Text style={styles.muted}>Uses {line.inherited} from the purchase</Text>}
        {line.kind === 'category_only' && <ChoiceList label="Offset category · Required" selected={line.category ?? ''}
          options={options.filter(o => !o.archived || o.value === line.category)} disabled={busy} onSelect={category => change(index, { category })} />}
        {options.some(o => o.archived && o.value === line.category) &&
          <Text style={styles.muted}>Keep this archived offset, choose an active category or remove the portion.</Text>}
        <Text style={styles.inputLabel}>Amount · Required</Text>
        <Input accessibilityLabel={'Amount ' + (index + 1)} value={line.input}
          editable={!busy && !options.some(o => o.archived && o.value === line.category)}
          onChangeText={input => change(index, { input })} keyboardType="decimal-pad" maxLength={24} />
        <Action label="Remove portion" disabled={busy} onPress={() => setLines(lines.filter((_, i) => i !== index))} />
      </Card>)}
      <Card>
        {invalid || remaining < 0n ? <Text style={styles.error}>Check required amounts and categories. Refunds and repayments together cannot exceed the purchase.</Text> :
          <Text style={styles.body}>{money(remaining.toString())}{refund ? ' kept in the refund category' : ' left for review'}</Text>}
        {failed && <>
          <Text accessibilityRole="alert" style={styles.error}>Could not save. Refresh and check whether refunds and repayments exceed the purchase.</Text>
          <Action label="Discard and refresh" onPress={() => { reset(); reload(); }} />
        </>}
        <Action label={busy ? 'Saving…' : !lines.length && receipt ? refund ? 'Unlink refund' : 'Unlink all portions' :
          refund ? 'Confirm refund links' : 'Confirm allocation'} emphasis
          disabled={busy || !lines.length && !receipt || lines.length > 0 && (!eligible || invalid || remaining < 0n) || !dirty && !suspended}
          onPress={() => save()} />
        {dirty && <Action label="Undo draft changes" disabled={busy} onPress={() => setLines(currentLines(entry))} />}
        <Action label="Review later" disabled={busy} onPress={reset} />
      </Card>
      {eligible && <>
        {!refund && <>
        <Text style={styles.muted}>An unlinked reimbursement reduces spending in one category. Remove that portion before linking it to a charge.</Text>
        <Action label="Add unlinked reimbursement" disabled={full} onPress={() => add('category_only')} />
        <Action label="Count as income" disabled={full} onPress={() => add('income')} />
        <Action label="Neither income nor spending" disabled={full} onPress={() => add('adjustment')} />
        </>}
        <Expenses mode={mode} entry={entry} choose={item => add(refund ? 'merchant_refund' : 'linked_expense', item)} lines={lines}
          dismiss={save} disabled={full} canDismiss={!dirty} />
      </>}
    </>}
  </Section>;
}
