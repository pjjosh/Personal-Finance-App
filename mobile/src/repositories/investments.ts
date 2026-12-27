import { supabase } from '../lib/supabase';
import { type ConnectedAccount, type ConnectionMode, getConnectedAccounts, provider } from './connected-accounts';

type Security = { name: string | null; ticker_symbol: string | null; is_cash_equivalent: boolean };
export type Holding = {
  id: string;
  quantity: string;
  currency_code: string | null;
  institution_value_minor: string | null;
  cost_basis_minor: string | null;
  price_as_of: string | null;
  securities: Security;
};

export type InvestmentActivity = {
  id: string;
  transaction_date: string;
  activity_type: string;
  description: string | null;
  quantity: string | null;
  price: string | null;
  fees_minor: string | null;
  amount_minor: string | null;
  currency_code: string | null;
  securities: Security | null;
};

export const activityPageSize = 25;
export async function getConnectedAccountDetail(mode: ConnectionMode, signal: AbortSignal, id: string, page: number,
  visibleAccounts?: ConnectedAccount[]) {
  if (!supabase) throw new Error('Supabase unavailable');
  const account = (visibleAccounts ?? await getConnectedAccounts(mode, signal)).find(a => a.id === id);
  if (!account) return null;
  if (!account.investment) return { account, status: null, holdings: [], activity: [] };
  const offset = page * activityPageSize;
  const [positions, activity] = await Promise.all([
    supabase.from('holdings')
      .select('id, quantity::text, currency_code, institution_value_minor::text, cost_basis_minor::text, price_as_of, securities(name,ticker_symbol,is_cash_equivalent)')
      .eq('account_id', id).eq('provider', provider(mode))
      .order('currency_code').order('institution_value_minor', { ascending: false, nullsFirst: false }).order('id')
      .abortSignal(signal).overrideTypes<Holding[], { merge: false }>(),
    supabase.from('investment_transactions')
      .select('id, transaction_date, activity_type, description, quantity::text, price::text, fees_minor::text, amount_minor::text, currency_code, securities(name,ticker_symbol,is_cash_equivalent)')
      .eq('account_id', id).eq('provider', provider(mode)).is('removed_at', null)
      .order('transaction_date', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + activityPageSize).abortSignal(signal)
      .overrideTypes<InvestmentActivity[], { merge: false }>(),
  ]);
  if (positions.error || activity.error) throw new Error('Investment data unavailable');
  return { account, status: account.investment, holdings: positions.data, activity: activity.data };
}
