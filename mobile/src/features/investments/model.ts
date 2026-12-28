import type { ConnectedAccount, InvestmentStatus } from '../../repositories/connected-accounts';

const retirement = new Set([
  '401a', '401k', '403b', '457b', 'ira', 'roth', 'sep ira', 'simple ira', 'sarsep',
  'pension', 'keogh', 'retirement', 'profit sharing plan', 'thrift savings plan',
]);

export const accountGroups = ['Cash', 'Credit', 'Retirement', 'Investments', 'Other'] as const;
export type AccountGroup = typeof accountGroups[number];

export function accountGroup({ type, subtype }: Pick<ConnectedAccount, 'type' | 'subtype'>): AccountGroup {
  if (type === 'depository') return 'Cash';
  if (type === 'credit') return 'Credit';
  if (type !== 'investment') return 'Other';
  const kind = subtype?.toLowerCase().replace(/^roth /, '') ?? '';
  return retirement.has(kind) ? 'Retirement' : 'Investments';
}

export const healthLabel: Record<InvestmentStatus['health'], string> = {
  healthy: 'Up to date', syncing: 'Syncing', error: 'Sync failed', stale: 'Holdings may be stale',
  needs_attention: 'Renew access on Mac',
};
