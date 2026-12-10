import { accounts, budgetLines, sampleMonth, transactions, type Category, type Transaction } from './data';

export type TransactionEdit = {
  category?: Category;
  merchantOverride?: string;
  note?: string;
  transfer?: boolean;
  linkTransfer?: boolean;
  recurring?: boolean;
};

export type DemoTransaction = Transaction & { edit?: TransactionEdit; linkedTransferId?: string };

const wholeDollars = new Intl.NumberFormat('en-US');
const dateLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function money(cents: number, showPositive = false) {
  const absolute = Math.abs(cents);
  const sign = cents < 0 ? '−' : showPositive && cents > 0 ? '+' : '';
  return `${sign}$${wholeDollars.format(Math.trunc(absolute / 100))}.${String(absolute % 100).padStart(2, '0')}`;
}

export function shortDate(date: string) {
  return dateLabel.format(new Date(`${date}T00:00:00Z`));
}

export function demoTransactions(edits: Readonly<Record<string, TransactionEdit>>): DemoTransaction[] {
  const superseded = new Set(transactions.flatMap((transaction) => transaction.replaces ? [transaction.replaces] : []));
  const active = transactions
    .filter((transaction) => !superseded.has(transaction.id))
    .sort((left, right) => right.date.localeCompare(left.date));
  const resolved = active.map((transaction): DemoTransaction => {
    const edit = edits[transaction.id];
    const cashflow = edit?.transfer === true
      ? 'transfer'
      : edit?.transfer === false && transaction.cashflow === 'transfer'
        ? 'adjustment'
        : transaction.cashflow;
    return {
      ...transaction,
      edit,
      cashflow,
      category: edit?.category ?? transaction.category,
      merchant: edit?.merchantOverride || transaction.merchant,
      recurring: edit?.recurring ?? transaction.recurring,
    };
  });
  const byId = new Map(resolved.map((transaction) => [transaction.id, transaction]));

  return resolved.map((transaction) => {
    const purchase = transaction.refundFor ? byId.get(transaction.refundFor) : undefined;
    const counterpart = transaction.transferCounterpartId ? byId.get(transaction.transferCounterpartId) : undefined;
    const linked = transaction.cashflow === 'transfer' && counterpart?.cashflow === 'transfer'
      && transaction.edit?.linkTransfer !== false && counterpart.edit?.linkTransfer !== false;
    return {
      ...transaction,
      category: transaction.edit?.category ?? purchase?.category ?? transaction.category,
      cashflow: purchase && purchase.cashflow !== 'expense' && transaction.cashflow === 'expense'
        ? 'adjustment'
        : transaction.cashflow,
      linkedTransferId: linked ? counterpart.id : undefined,
    };
  });
}

export function isBudgetExpense(transaction: DemoTransaction) {
  return transaction.cashflow === 'expense' && !transaction.excludedFromBudget;
}

export function monthSummary(transactions: readonly DemoTransaction[]) {
  const spendByCategory = new Map<Category, { posted: number; pending: number }>();
  let income = 0;
  let posted = 0;
  let pending = 0;
  for (const transaction of transactions) {
    if (!transaction.date.startsWith(sampleMonth.key)) continue;
    if (transaction.cashflow === 'income' && !transaction.pending) income += transaction.amount;
    if (!isBudgetExpense(transaction)) continue;
    const spend = spendByCategory.get(transaction.category) ?? { posted: 0, pending: 0 };
    if (transaction.pending) {
      spend.pending -= transaction.amount;
      pending -= transaction.amount;
    } else {
      spend.posted -= transaction.amount;
      posted -= transaction.amount;
    }
    spendByCategory.set(transaction.category, spend);
  }
  const target = budgetLines.reduce((total, line) => total + line.target, 0);
  const saved = income - posted;
  return {
    income, posted, pending, saved, target, spendByCategory,
    savingsRateBps: income > 0 ? Math.round(saved * 10_000 / income) : null,
    unallocated: income - target,
  };
}

export const netWorth = accounts.reduce((total, account) => total + account.balance, 0);

export function toBasisPoints(amount: number, target: number) {
  return Math.round(amount * 10_000 / target);
}

export function percent(basisPoints: number) {
  return `${Math.round(basisPoints / 100)}%`;
}
