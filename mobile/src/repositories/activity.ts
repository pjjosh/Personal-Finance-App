import type { Entry } from './ledger';

export type ActivityFilters = {
  merchant: string;
  account: string;
  category: string;
  status: '' | 'pending' | 'posted';
  transfers: '' | 'only' | 'exclude';
  from: string;
  to: string;
  review: boolean;
  budgetCurrency: string;
  uncategorized: boolean;
};

export const allActivity: ActivityFilters = {
  merchant: '', account: '', category: '', status: '', transfers: '', from: '', to: '',
  review: false, budgetCurrency: '', uncategorized: false,
};

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function validDates({ from, to }: Pick<ActivityFilters, 'from' | 'to'>) {
  return (!from || isDate(from)) && (!to || isDate(to)) && (!from || !to || from <= to);
}

// Online and saved pages use the same normalized criteria, never a page-local search.
export function activityKey(page: number, filters: ActivityFilters = allActivity) {
  const { review, merchant, account, category, status, transfers, from, to, budgetCurrency, uncategorized } = filters;
  return ['activity', page, review, merchant.trim().toLowerCase(), account, category, status, transfers,
    from, to, budgetCurrency, uncategorized] as const;
}

export type ActivityKey = ReturnType<typeof activityKey>;

export function activityRequest(key: ActivityKey) {
  const [, page, review, merchant, account, category, status, transfers, from, to, budgetCurrency, uncategorized] = key;
  return { page, review, merchant, account, category, status, transfers, from, to, budgetCurrency, uncategorized };
}

export function matchesActivity(row: Entry, filters: ActivityFilters) {
  const { review, merchant, account, category, status, transfers, from, to, budgetCurrency, uncategorized } = filters;
  if (review && !row.review) return false;
  if (merchant && !row.merchant.toLowerCase().includes(merchant)) return false;
  if (account && row.account_id !== account) return false;
  if (category && row.category_id !== category && !(budgetCurrency && uncategorized && row.category_id === null)) return false;
  if (status && row.pending !== (status === 'pending')) return false;
  if (transfers && (row.flow === 'transfer') !== (transfers === 'only')) return false;
  if ((from && row.date < from) || (to && row.date > to)) return false;
  return !budgetCurrency || (row.currency === budgetCurrency && row.flow === 'expense' && !row.excluded_from_budget);
}
