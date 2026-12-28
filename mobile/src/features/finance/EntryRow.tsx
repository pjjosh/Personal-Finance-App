import { formatBalance } from '../../repositories/connected-accounts';
import type { Entry } from '../../repositories/ledger';
import { Row } from '../../components/ui';

export function flowLabel(entry: Entry) {
  if (entry.cashflow_source === 'card_payment') return 'Card payment';
  if (entry.flow === 'expense' && !entry.amount.startsWith('-') && entry.amount !== '0') return 'Refund';
  if (entry.flow === 'transfer') return 'Transfer';
  if (entry.flow === 'adjustment' && entry.cashflow_source === 'unclassified') return 'Unclassified';
  return entry.flow.charAt(0).toUpperCase() + entry.flow.slice(1);
}

export function EntryRow({ entry }: { entry: Entry }) {
  const badge = [entry.pending && 'Pending', entry.excluded_from_budget && 'Excluded', entry.review && 'Review'].filter(Boolean).join(' · ');
  return <Row title={entry.merchant} subtitle={[entry.date, entry.account, flowLabel(entry),
    entry.category !== 'Uncategorized' && entry.category].filter(Boolean).join(' · ')}
    badge={badge || undefined} value={formatBalance(entry.amount, entry.currency)}
    href={{ pathname: '/connected-transaction/[id]', params: { id: entry.id } }} />;
}
