import { z } from 'zod';

import { paymentFields } from './reimbursements';
import { supabase } from '../lib/supabase';
import { type ConnectionMode, provider } from './connected-accounts';

const nullable = z.string().nullable();
const count = z.number().int().nonnegative().nullable();
const diagnostic = z.object({
  institution: z.string(), institution_id: z.string(), account_ids: z.array(z.string()),
  stream: z.enum(['transactions', 'holdings', 'activity']),
  health: z.enum(['healthy', 'syncing', 'stale', 'needs_attention', 'error']),
  attention: z.enum(['consent_expiring', 'login_required']).nullable(),
  last_success: nullable, last_attempt: nullable, last_finished: nullable, last_webhook: nullable,
  state: z.enum(['queued', 'running', 'scheduled', 'paused', 'idle']),
  next_attempt: nullable, error_code: nullable, pages: count, added: count, modified: count, removed: count,
});
export type Diagnostic = z.infer<typeof diagnostic>;

export async function getDiagnostics(mode: ConnectionMode, signal: AbortSignal) {
  if (!supabase) throw new Error('Supabase unavailable');
  const { data, error } = await supabase.rpc('get_sync_diagnostics', { p_provider: provider(mode) }).abortSignal(signal);
  if (error) throw error;
  return diagnostic.array().parse(data);
}

const entry = z.object({
  ...paymentFields,
  id: z.string(), account: z.string(), account_id: z.string(), date: z.iso.date(),
  amount: z.string().regex(/^-?\d+$/), currency: z.string(), pending: z.boolean(),
  excluded_from_budget: z.boolean(), merchant: z.string(), original_merchant: nullable, override: nullable,
  description: nullable, note: nullable, category_id: nullable, category: nullable, category_source: nullable,
  flow: z.string(), cashflow_source: nullable.transform(value => value ?? 'unclassified'), transfer_group_id: nullable,
  transfer_conflict: z.boolean(), updated_at: z.string(), review: z.boolean().nullable().transform(value => value === true),
});
const recent = z.object({
  today: z.iso.date(), timezone: z.string(), rows: z.array(entry).max(5001),
});
export type Recent = z.infer<typeof recent>;

export async function getRecent(mode: ConnectionMode, signal: AbortSignal) {
  if (!supabase) throw new Error('Supabase unavailable');
  const { data, error } = await supabase.rpc('get_recent_activity', { p_provider: provider(mode) }).abortSignal(signal);
  if (error) throw error;
  return recent.parse(data);
}
