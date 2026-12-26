import { supabase } from '../lib/supabase';

export type ConnectionMode = 'sandbox' | 'production';

type ConnectedAccount = {
  id: string;
  name: string;
  institution: string | undefined;
  balanceMinor: string | null;
  currency: string | null;
  asOf: string | null;
};

type AccountRow = {
  id: string;
  name: string;
  nickname: string | null;
  institutions: { name: string } | null;
  current_balance_minor: string | null;
  currency_code: string | null;
  balance_as_of: string | null;
};

export async function getConnectedAccounts(mode: ConnectionMode, signal: AbortSignal): Promise<ConnectedAccount[]> {
  if (!supabase) throw new Error('Supabase is unavailable');
  const { data, error } = await supabase
    .from('accounts')
    .select('id, name, nickname, current_balance_minor::text, currency_code, balance_as_of, institutions(name)')
    .eq('provider', provider(mode))
    .eq('is_active', true)
    .eq('is_hidden', false)
    .order('name')
    .abortSignal(signal)
    .overrideTypes<AccountRow[], { merge: false }>();
  if (error) throw error;

  return data.map((account) => ({
    id: account.id,
    name: account.nickname || account.name,
    institution: account.institutions?.name,
    balanceMinor: account.current_balance_minor,
    currency: account.currency_code,
    asOf: account.balance_as_of,
  }));
}

export function formatBalance(minor: string | null, currency: string | null) {
  if (minor === null || currency === null) return 'Balance unavailable';
  const formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency });
  // Hermes lacks formatToParts and cannot format BigInt. Use a small integer
  // for the en-US currency layout and substitute the exact Postgres digits.
  const template = formatter.format(minor.startsWith('-') ? -1 : 1);
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 0;
  const absolute = minor.replace(/^-/, '').padStart(digits + 1, '0');
  const split = absolute.length - digits;
  const whole = absolute.slice(0, split).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = absolute.slice(split);
  return template.replace(/1(?:\.0+)?/, digits ? `${whole}.${fraction}` : whole);
}

export function provider(mode: ConnectionMode) {
  return mode === 'production' ? 'plaid' : 'plaid_sandbox';
}
