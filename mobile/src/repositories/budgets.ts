import { supabase } from '../lib/supabase';
import { type ConnectionMode, provider } from './connected-accounts';
import { type Entry, pageSize } from './ledger';

export const sections = ['Fixed', 'Flexible', 'Goals'] as const;
export type BudgetSection = typeof sections[number];
export type Allocation = { category: string; section: BudgetSection; target: string };

type Breakdown = { gross?: string; refunds?: string; offsets?: string };
export type BudgetCategory = Breakdown & {
  id: string;
  name: string;
  key: string;
  archived?: boolean;
  section: BudgetSection | null;
  target: string | null;
  posted: string;
  pending: string;
  remaining: string | null;
  progress: string | null;
  entries: number;
};

export type BudgetMonth = Breakdown & {
  unresolvedCount?: number;
  unresolved?: string;
  month: string;
  currency: string;
  version: string | null;
  canCopy: boolean;
  income: string;
  posted: string;
  pending: string;
  saved: string;
  rate: string | null;
  target: string;
  committed: string;
  unallocated: string;
  progress: string | null;
  categories: BudgetCategory[];
};

export async function getBudgetMonth(mode: ConnectionMode, signal: AbortSignal, month: string | null = null) {
  if (!supabase) throw new Error('Supabase unavailable');
  const { data, error } = await supabase.rpc('get_budget_month', { p_provider: provider(mode), p_month: month })
    .abortSignal(signal);
  if (error || !data || !Array.isArray(data.categories)) throw new Error('Budget unavailable');
  return data as BudgetMonth;
}

export async function getBudgetActivity(mode: ConnectionMode, signal: AbortSignal, month: string,
  nextMonth: string, currency: string, category: string, page: number) {
  if (!supabase) throw new Error('Supabase unavailable');
  const { data, error } = await supabase.from('budget_entries').select('*')
    .eq('provider', provider(mode)).eq('currency', currency).eq('flow', 'expense')
    .eq('budget_category_id', category).gte('date', month).lt('date', nextMonth)
    .order('date', { ascending: false }).order('id', { ascending: false }).order('portion_id')
    .range(page * pageSize, (page + 1) * pageSize).abortSignal(signal)
    .overrideTypes<Entry[], { merge: false }>();
  if (error) throw error;
  return data;
}

export async function changeBudget(mode: ConnectionMode, report: BudgetMonth,
  action: 'save_budget' | 'copy_previous_month' | 'delete_budget', lines?: Allocation[]) {
  if (!supabase) throw new Error('Supabase unavailable');
  const { month, currency, version } = report;
  const { data, error } = await supabase.functions.invoke('budget-actions', {
    body: { action, mode, month, currency, version, lines },
  });
  if (error || data?.saved !== true) throw new Error('Budget save failed');
}
