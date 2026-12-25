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

function provider(mode: ConnectionMode) {
  return mode === 'production' ? 'plaid' : 'plaid_sandbox';
}

type TransactionRow = {
  id: string;
  transaction_date: string;
  amount_minor: string;
  currency_code: string;
  pending: boolean;
  merchant_name_override: string | null;
  merchant_name_raw: string | null;
  description_raw: string | null;
  accounts: { name: string; nickname: string | null };
};

export async function getRecentTransactions(mode: ConnectionMode, signal: AbortSignal) {
  if (!supabase) throw new Error('Supabase is unavailable');
  const source = provider(mode);
  const { data, error } = await supabase
    .from('transactions')
    .select('id, transaction_date, amount_minor::text, currency_code, pending, merchant_name_override, merchant_name_raw, description_raw, accounts!inner(name,nickname)')
    .eq('provider', source)
    .eq('accounts.provider', source)
    .eq('accounts.is_active', true)
    .eq('accounts.is_hidden', false)
    .is('removed_at', null)
    .order('transaction_date', { ascending: false })
    .order('id', { ascending: false })
    .limit(25)
    .abortSignal(signal)
    .overrideTypes<TransactionRow[], { merge: false }>();
  if (error) throw error;
  return data.map((row) => ({
    id: row.id,
    date: row.transaction_date,
    merchant: row.merchant_name_override || row.merchant_name_raw || row.description_raw || 'Transaction',
    pending: row.pending,
    account: row.accounts.nickname || row.accounts.name,
    amountMinor: row.amount_minor,
    currency: row.currency_code,
  }));
}
