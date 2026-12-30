import { z } from 'zod';

import { supabase } from '../lib/supabase';
import { type ConnectionMode, provider } from './connected-accounts';

const minor = z.string().regex(/^\d+$/);
const nullable = z.string().nullable();
const portion = z.object({
  id: z.uuid(), kind: z.enum(['merchant_refund', 'category_only', 'linked_expense', 'income', 'adjustment']),
  status: z.enum(['confirmed', 'needs_review']), reason: nullable, amount: minor, currency: z.string(),
  receipt: z.uuid(), expense: nullable, category: nullable, categoryName: nullable,
  otherVersion: nullable, otherLabel: nullable, otherDate: nullable,
});
export type Portion = z.infer<typeof portion>;

export const paymentFields = {
  review_reasons: z.array(z.string()).optional(), is_refund: z.boolean().optional(),
  refunded_minor: minor.optional(), linked_refund_minor: minor.optional(),
  undo_refunds: z.array(z.object({ expense: z.uuid(), amount: minor, version: z.string(), label: z.string(), category: nullable })).optional(),
  payment_channel: nullable.optional(), portions: portion.array().optional(),
  unresolved_minor: minor.optional(), recovered_minor: minor.optional(), offset_minor: minor.optional(),
};

const option = z.object({
  id: z.uuid(), version: z.string(), merchant: z.string(), date: z.iso.date(), category: nullable,
  amount: minor, capacity: minor, score: z.number().int(), reasons: z.string().array(), ambiguous: z.boolean(),
});
export type ExpenseOption = z.infer<typeof option>;

export async function getExpenseOptions(mode: ConnectionMode, id: string, search: string | null, page: number,
  signal: AbortSignal) {
  if (!supabase) throw new Error('Supabase unavailable');
  const { data, error } = await supabase.rpc('get_reimbursement_options', {
    p_provider: provider(mode), p_receipt: id, p_search: search, p_page: page,
  }).abortSignal(signal);
  if (error) throw error;
  return option.array().max(26).parse(data);
}
