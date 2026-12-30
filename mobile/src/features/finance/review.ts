import type { Entry } from '../../repositories/ledger';

const reasons: Record<string, string> = {
  transfer_changed: 'The linked transfer no longer balances',
  check_transfer: 'Check a possible transfer between your accounts',
  check_links: 'A linked payment changed. Check the amounts and links',
  possible_transfer: 'Confirm whether this moved between your accounts',
  funding: 'Check whether this funded or withdrew from your Venmo wallet',
  zelle_conflict: 'The Zelle description and payment direction disagree',
  payment_reversal: 'Check the original payment before treating this reversal as spending',
  purpose: 'Choose what this transaction was for',
  sent: 'Choose what you paid for',
  received: 'Decide how to count this payment',
  remainder: 'Part of this payment is still unassigned',
  category: 'Choose a spending category',
};

export function reviewReasons(entry: Entry) {
  if (!entry.review) return [];
  const codes = entry.review_reasons?.length ? entry.review_reasons :
    [entry.transfer_conflict ? 'transfer_changed' : entry.payment_channel ?
      entry.amount.startsWith('-') ? 'sent' : 'received' : entry.flow === 'expense' ? 'category' : 'purpose'];
  return codes.map(code => reasons[code] ?? reasons.purpose);
}

export function displayCategory(entry: Entry) {
  const standalone = entry.category || 'Uncategorized';
  if (entry.portion_id || !entry.is_refund || entry.linked_refund_minor === '0') return standalone;
  const categories = new Set(entry.portions?.filter(p => p.kind === 'merchant_refund' && p.status === 'confirmed')
    .map(p => p.categoryName ?? 'Uncategorized'));
  if (entry.linked_refund_minor !== entry.amount) categories.add(standalone);
  return [...categories].join(' · ') || standalone;
}

export function purchaseAvailable(entry: Entry, hasMatch: boolean) {
  return entry.review && !entry.pending && !entry.excluded_from_budget && !entry.transfer_group_id &&
    !entry.transfer_conflict && !hasMatch && entry.amount.startsWith('-') &&
    (['wallet_review', 'zelle_review', 'unclassified'].includes(entry.cashflow_source) ||
      (entry.flow === 'expense' && ['manual', 'rule', 'provider'].includes(entry.cashflow_source)));
}

export function canRemember(entry: Entry) {
  return !entry.pending && !entry.transfer_group_id && !entry.transfer_conflict && !entry.excluded_from_budget &&
    !entry.is_refund && !entry.portions?.length && entry.payment_channel !== 'zelle_conflict' &&
    !['payment_reversal', 'wallet_bank_review', 'possible_transfer', 'account_candidate', 'card_payment', 'refund'].includes(entry.cashflow_source) &&
    (entry.amount.startsWith('-') || entry.flow === 'income') && !['investment', 'transfer'].includes(entry.flow);
}
