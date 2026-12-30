import { z } from 'zod';

import { getCategories, type CategoryOption } from './categories';
import type { Portion } from './reimbursements';
import { supabase } from '../lib/supabase';
import { type ActivityKey, activityRequest, validDates } from './activity';
import { type ConnectionMode, getConnectedAccounts, provider } from './connected-accounts';

export type Entry = {
  id: string;
  account: string;
  account_id: string;
  date: string;
  amount: string;
  currency: string;
  pending: boolean;
  excluded_from_budget: boolean;
  merchant: string;
  original_merchant: string | null;
  override: string | null;
  description: string | null;
  note: string | null;
  category_id: string | null;
  category: string | null;
  category_source: string | null;
  flow: string;
  cashflow_source: string;
  transfer_group_id: string | null;
  transfer_conflict: boolean;
  updated_at: string;
  review: boolean;
  payment_channel?: string | null;
  portions?: Portion[];
  review_reasons?: string[];
  refunded_minor?: string;
  linked_refund_minor?: string;
  is_refund?: boolean;
  undo_refunds?: { expense: string; amount: string; version: string; label: string; category: string | null }[];
  unresolved_minor?: string;
  offset_minor?: string;
  recovered_minor?: string;
  portion_id?: string | null;
  portion_kind?: string | null;
  expense_id?: string | null;
};

export const ruleKinds = {
  merchant_exact: 'Merchant is',
  merchant_contains: 'Merchant contains',
  description_contains: 'Description contains',
  account: 'Account is',
};

export type Rule = {
  id: string;
  rule_type: keyof typeof ruleKinds;
  match_value: string | null;
  account_id: string | null;
  category_id: string | null;
  payment_channel: 'venmo' | 'zelle' | 'other' | null;
  direction: 'incoming' | 'outgoing' | null;
  amount_minor: string | null;
  currency_code: string | null;
  assign_flow: 'expense' | 'income' | 'transfer' | 'adjustment' | null;
  applies_from: string | null;
  priority: number;
  is_active: boolean;
  updated_at: string;
};

function client() {
  if (!supabase) throw new Error('Supabase unavailable');
  return supabase;
}

function entries(mode: ConnectionMode) {
  return client().from('connected_ledger').select('*').eq('provider', provider(mode));
}

export const pageSize = 25;
export async function getActivity(mode: ConnectionMode, signal: AbortSignal, key: ActivityKey) {
  const filters = activityRequest(key);
  const { page, review, merchant, account, category, status, transfers, from, to, budgetCurrency } = filters;
  if (!validDates(filters) || !Number.isSafeInteger(page) || page < 0) throw new Error('Invalid activity request');
  // Both views run under caller RLS. Budget entries also resolve missing categories.
  let query = client().from(budgetCurrency ? 'budget_entries' : 'connected_ledger')
    .select('*', { count: 'exact' }).eq('provider', provider(mode));
  if (budgetCurrency) query = query.eq('flow', 'expense').eq('currency', budgetCurrency);
  if (review) query = query.eq('review', true);
  if (merchant) {
    // Literal substring, including PostgREST LIKE wildcards (*, %, _) and regex operators.
    query = query.regexIMatch('merchant', merchant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }
  if (account) query = query.eq('account_id', account);
  if (category) query = query.eq(budgetCurrency ? 'budget_category_id' : 'category_id', category);
  if (status) query = query.eq('pending', status === 'pending');
  if (transfers === 'only') query = query.eq('flow', 'transfer');
  if (transfers === 'exclude') query = query.neq('flow', 'transfer');
  if (from) query = query.gte('date', from);
  if (to) query = query.lte('date', to);
  query = query.order('date', { ascending: false }).order('id', { ascending: false });
  if (budgetCurrency) query = query.order('portion_id');
  const { data, count, error } = await query
    .range(page * pageSize, (page + 1) * pageSize - 1).abortSignal(signal)
    .overrideTypes<Entry[], { merge: false }>();
  if (error) throw error;
  if (count === null) throw new Error('Transaction count unavailable');
  return { rows: data, count };
}

async function categories(mode: ConnectionMode, signal: AbortSignal): Promise<CategoryOption[]> {
  const data = await getCategories(mode, signal);
  return data.map(({ id, name, archived_at, category_key }) => ({
    value: id, key: category_key, label: archived_at ? name + ' · Archived' : name, archived: !!archived_at,
  }));
}

async function entryById(mode: ConnectionMode, signal: AbortSignal, id: string) {
  const { data, error } = await entries(mode).eq('id', id).abortSignal(signal).maybeSingle<Entry>();
  if (error) throw error;
  return data;
}

export async function getDetail(mode: ConnectionMode, signal: AbortSignal, id: string) {
  const entry = await entryById(mode, signal, id);
  if (!entry) return null;
  const options = await categories(mode, signal);
  let related: Entry[] = [];
  if (entry.transfer_group_id) {
    const { data, error } = await entries(mode).eq('transfer_group_id', entry.transfer_group_id)
      .neq('id', id).abortSignal(signal).overrideTypes<Entry[], { merge: false }>();
    if (error) throw error;
    related = data;
  } else {
    const { data, error } = await client().from('transfer_candidates').select('incoming_id,outgoing_id')
      .eq('provider', provider(mode)).or(`outgoing_id.eq.${entry.id},incoming_id.eq.${entry.id}`)
      .abortSignal(signal).overrideTypes<{ incoming_id: string; outgoing_id: string }[], { merge: false }>();
    if (error) throw error;
    if (data.length) {
      const ids = data.map((pair) => pair.incoming_id === id ? pair.outgoing_id : pair.incoming_id);
      const result = await entries(mode).in('id', ids).abortSignal(signal).overrideTypes<Entry[], { merge: false }>();
      if (result.error) throw result.error;
      related = result.data;
    }
  }
  return { entry, options, related };
}

export async function getRules(mode: ConnectionMode, signal: AbortSignal, id?: string) {
  const [options, accounts, result, source] = await Promise.all([
    categories(mode, signal), getConnectedAccounts(mode, signal),
    client().from('category_rules').select('*').eq('provider', provider(mode))
      .order('priority').order('created_at').order('id').abortSignal(signal).overrideTypes<Rule[], { merge: false }>(),
    id ? entryById(mode, signal, id) : null,
  ]);
  if (result.error) throw result.error;
  return { options, accounts: accounts.filter(a => a.type !== 'investment').map((a) => ({ value: a.id, label: a.name })), rules: result.data, source };
}

const preview = z.object({
  stamp: z.string().regex(/^[0-9a-f]{64}$/), count: z.number().int().nonnegative(), unchanged: z.number().int().nonnegative(),
  totals: z.array(z.object({
    currency: z.string().regex(/^[A-Z]{3}$/), entries: z.number().int().positive(),
    beforeSpending: z.string().regex(/^-?\d+$/), afterSpending: z.string().regex(/^-?\d+$/),
    beforeIncome: z.string().regex(/^-?\d+$/), afterIncome: z.string().regex(/^-?\d+$/),
  })),
  unchangedExamples: z.array(z.object({
    date: z.iso.date(), label: z.string(), amount: z.string().regex(/^-?\d+$/), currency: z.string().regex(/^[A-Z]{3}$/),
  })).max(10).optional(),
  examples: z.array(z.object({
    date: z.iso.date(), label: z.string(), amount: z.string().regex(/^-?\d+$/), currency: z.string().regex(/^[A-Z]{3}$/),
    beforeCategory: z.string().nullable(), afterCategory: z.string().nullable(), beforeFlow: z.string(), afterFlow: z.string(),
  })).max(10),
});
export type RulePreview = z.infer<typeof preview>;

// Keep the preview in the open editor only. The server checks the same
// proposed changes and transaction versions again on confirmation.
export async function previewRule(mode: ConnectionMode, rule: Rule | null, data: Record<string, unknown>) {
  const result = await client().functions.invoke('ledger-actions', {
    body: { action: 'preview_rule', mode, id: rule?.id ?? null, version: rule?.updated_at ?? null, data },
  });
  if (result.error) throw new Error('Preview failed');
  return preview.parse(result.data?.preview);
}

export async function saveLedger(mode: ConnectionMode, action: 'purchase' | 'allocate' | 'reject_reimbursement' | 'edit' | 'confirm' | 'reject' | 'unlink' | 'save_rule' | 'delete_rule',
  target: Entry | Rule | null, data: Record<string, unknown> = {}) {
  const result = await client().functions.invoke('ledger-actions', {
    body: { action, mode, id: target?.id ?? null, version: target?.updated_at ?? null, data },
  });
  if (result.error || result.data?.saved !== true) throw new Error('Save failed');
}
