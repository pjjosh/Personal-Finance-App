import { formatBalance } from '../../repositories/connected-accounts';
import { reviewReasons, displayCategory } from './review';
import type { Entry } from '../../repositories/ledger';
import { categoryIcon, ListRow } from '../../components/ListRow';

export function flowLabel(entry: Entry) {
  if (entry.portion_kind === 'linked_expense') return 'Reimbursement';
  if (entry.portion_kind === 'category_only') return 'Unlinked reimbursement';
  if (entry.cashflow_source === 'payment_reversal') return 'Check reversal';
  if (entry.cashflow_source === 'zelle_conflict') return 'Check Zelle payment';
  if (entry.cashflow_source === 'wallet_review' || entry.cashflow_source === 'zelle_review') {
    const channel = entry.cashflow_source === 'wallet_review' ? 'Venmo' : 'Zelle';
    if (entry.offset_minor && entry.offset_minor !== '0') return channel + ' · Reimbursement';
    if (entry.portions?.some(p => p.status === 'confirmed')) return channel + ' · Assigned';
    return channel + (entry.amount.startsWith('-') ? ' sent' : ' received');
  }
  if (entry.cashflow_source === 'card_payment') return 'Card payment';
  if (entry.flow === 'expense' && !entry.amount.startsWith('-') && entry.amount !== '0') return 'Refund';
  if (entry.flow === 'transfer') return 'Transfer';
  if (entry.flow === 'adjustment' && entry.cashflow_source === 'unclassified') return 'Unclassified';
  return entry.flow.charAt(0).toUpperCase() + entry.flow.slice(1);
}

export function entryIcon(entry: Entry) {
  return entry.flow === 'transfer' ? 'activity' : entry.flow === 'income' ? 'income'
    : entry.flow === 'investment' ? 'budget' : categoryIcon(entry.category);
}

export function signedAmount(entry: Entry) {
  return (BigInt(entry.amount) > 0n ? '+' : '') + formatBalance(entry.amount, entry.currency);
}

export function EntryRow({ entry, divider = false, preview = true }: { entry: Entry; divider?: boolean; preview?: boolean }) {
  const flow = flowLabel(entry);
  const category = displayCategory(entry);
  const status = [entry.pending && 'Pending', entry.excluded_from_budget && 'Excluded', entry.review && 'Review']
    .filter(Boolean).join(' · ');
  const subtitle = [flow !== 'Expense' && flow, category !== flow && category, entry.account, ...reviewReasons(entry)].filter(Boolean).join(' · ');
  const positive = BigInt(entry.amount) > 0n;
  const value = signedAmount(entry);
  return <ListRow icon={entryIcon(entry)} title={entry.merchant} divider={divider} value={value} positive={positive}
    subtitle={preview ? subtitle + ' · ' + entry.date : subtitle} status={status}
    label={[entry.merchant, entry.date, subtitle, !entry.pending && 'Posted', status, value].filter(Boolean).join(', ')}
    href={{ pathname: '/connected-transaction/[id]', params: { id: entry.id } }} />;
}
