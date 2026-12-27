import type { Diagnostic } from '../../repositories/sync';

export const names = { transactions: 'Transactions', holdings: 'Holdings', activity: 'Investment activity' };
export const labels = { healthy: 'Up to date', needs_attention: 'Renew access on Mac', syncing: 'Syncing',
  stale: 'Sync overdue', error: 'Sync failed' };
const priority = ['needs_attention', 'error', 'stale', 'syncing', 'healthy'] as const;

export function accountHealth(rows: Diagnostic[] | undefined, id: string) {
  const status = priority.find(h => rows?.some(row => row.account_ids.includes(id) && row.health === h));
  return status && status !== 'healthy' ? labels[status] : undefined;
}
