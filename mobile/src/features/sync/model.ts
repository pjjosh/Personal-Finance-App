import type { Diagnostic } from '../../repositories/sync';

export const names = { transactions: 'Transactions', holdings: 'Holdings', activity: 'Investment activity' };
export const labels = { healthy: 'Up to date', needs_attention: 'Renew access on Mac', syncing: 'Syncing',
  stale: 'Sync overdue', error: 'Sync failed' };
const priority = ['needs_attention', 'error', 'stale', 'syncing', 'healthy'] as const;

export function accountHealth(rows: Diagnostic[] | undefined, id: string) {
  const status = priority.find(h => rows?.some(row => row.account_ids.includes(id) && row.health === h));
  return status && status !== 'healthy' ? labels[status] : undefined;
}

export function syncSummary(rows: Diagnostic[] | undefined, {
  online, cached, failed, busy, attention,
}: { online: boolean; cached?: boolean; failed: boolean; busy?: boolean; attention?: boolean }) {
  const health = priority.find(h => rows?.some(row => row.health === h));
  const times = rows?.map(row => Date.parse(row.last_success ?? '')) ?? [];
  const complete = times.length > 0 && times.every(Number.isFinite);
  // Use the oldest stream so a recent refresh cannot hide a lagging institution.
  const last = complete ? new Date(Math.min(...times)).toLocaleString() : undefined;
  const detail = last ? (times.length > 1 ? 'Oldest sync · ' : 'Last sync · ') + last : undefined;
  if (!online) return { title: 'Offline', detail };
  if (attention) return { title: 'Needs attention', detail };
  if (failed) return { title: 'Status unavailable', detail };
  if (cached) return { title: 'Saved status', detail };
  if (!rows) return { title: 'Checking…' };
  if (health && health !== 'healthy') return { title: labels[health], detail };
  if (busy) return { title: 'Connecting', detail };
  if (rows.some(row => row.state === 'running')) return { title: 'Syncing', detail };
  if (!complete) return { title: 'No sync recorded' };
  return { title: 'Synced', detail, healthy: true };
}
