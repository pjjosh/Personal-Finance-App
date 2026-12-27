import { supabase } from '../lib/supabase';
import { type ConnectionMode, provider } from './connected-accounts';

export const ranges = ['1M', '3M', '6M', '1Y', 'All'] as const;
export type HistoryRange = typeof ranges[number];
export type BalancePoint = { date: string; amount: string; included: number; segment: number };
export type BalanceReport = {
  currency: string | null;
  accounts: number;
  included: number;
  total: string | null;
  assets: string | null;
  liabilities: string | null;
  oldest: string | null;
  points: BalancePoint[];
};

export async function getNetWorth(mode: ConnectionMode, signal: AbortSignal, range: HistoryRange, account?: string) {
  if (!supabase) throw new Error('Supabase unavailable');
  const { data, error } = await supabase.rpc('get_net_worth', {
    p_provider: provider(mode), p_range: range, p_account: account ?? null,
  }).abortSignal(signal);
  if (error || !data || !Array.isArray(data.points)) throw new Error('Balance history unavailable');
  return data as BalanceReport;
}
