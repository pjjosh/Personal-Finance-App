import { z } from 'zod';

import { supabase } from '../lib/supabase';
import { type ConnectionMode, provider } from './connected-accounts';

export const ranges = [3, 6, 12] as const;
export type Range = typeof ranges[number];

const amount = z.string().regex(/^-?\d+$/);
const change = z.object({ id: z.uuid(), name: z.string(), previous: amount, latest: amount });
const report = z.object({
  today: z.iso.date(), offsets: amount.optional(), unresolvedCount: z.number().int().nonnegative().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  months: z.array(z.object({
    month: z.iso.date(),
    totals: z.object({ income: amount, posted: amount, saved: amount, rate: amount.nullable() }).nullable(),
  })),
  categories: z.array(change).nullable(),
  recurring: z.array(change.extend({ account: z.string(), previousDate: z.iso.date(), latestDate: z.iso.date() })),
});
export type Insights = z.infer<typeof report>;
export type Month = Insights['months'][number];

export async function getInsights(mode: ConnectionMode, signal: AbortSignal, months: Range) {
  if (!supabase) throw new Error('Supabase unavailable');
  const { data, error } = await supabase.rpc('get_insights', {
    p_provider: provider(mode), p_months: months,
  }).abortSignal(signal);
  const result = report.safeParse(data);
  if (error || !result.success || result.data.months.length !== months) throw new Error('Insights unavailable');
  return result.data;
}
