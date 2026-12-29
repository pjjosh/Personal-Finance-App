import { formatBalance, type ConnectedAccount } from '../../repositories/connected-accounts';
import { accountGroup } from '../investments/model';

export function accountDisplay(account: ConnectedAccount) {
  const { balanceMinor, currency, type, asOf, observedAt, investment } = account;
  const credit = type === 'credit' || type === 'loan';
  const owed = credit && balanceMinor?.startsWith('-');
  const kind = credit ? (owed || balanceMinor === '0' ? 'Amount owed' : 'Credit balance')
    : type === 'investment' ? (accountGroup(account) === 'Retirement' ? 'Retirement' : 'Investment') : 'Current balance';
  const time = asOf ?? observedAt ?? investment?.holdings_at;
  const freshness = time ? (asOf ? 'As of ' : observedAt ? 'Observed ' : 'Holdings synced ') +
    new Date(time).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : 'Balance date unknown';
  return {
    kind: balanceMinor === null || !currency ? 'Balance' : kind, freshness,
    value: formatBalance(owed && balanceMinor ? balanceMinor.slice(1) : balanceMinor, currency),
    subtitle: [account.institution, balanceMinor !== null && currency && kind, freshness].filter(Boolean).join(' · '),
  };
}
