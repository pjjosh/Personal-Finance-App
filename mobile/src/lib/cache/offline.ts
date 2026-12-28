import { activityRequest, matchesActivity } from '../../repositories/activity';
import type { BudgetMonth } from '../../repositories/budgets';
import type { ConnectedAccount, ConnectionMode } from '../../repositories/connected-accounts';
import { pageSize } from '../../repositories/ledger';
import type { Recent } from '../../repositories/sync';
import type { DiskCache, Key, Snapshot } from './storage';

export function profileDate(timeZone: string, date = new Date()) {
  // Use the profile's calendar, including on Hermes without formatToParts.
  const value = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
  const [month, day, year] = value.split('/');
  return [year, month, day].join('-');
}

export function recentPage(recent: Recent, key: Key, report?: BudgetMonth) {
  const [kind, first, second, third] = key;
  const rows = recent.rows.slice(0, 5000);
  if (kind === 'detail') {
    const entry = rows.find(row => row.id === first);
    return entry && { entry, related: [], options: [] };
  }
  if (kind === 'activity') {
    const request = activityRequest(key);
    const offset = request.page * pageSize;
    const matches = rows.filter(row => matchesActivity(row, request));
    return { rows: matches.slice(offset, offset + pageSize), count: matches.length };
  }
  if (kind === 'category' && report && report.month === second) {
    const line = report.categories.find(c => c.id === first);
    if (!line) return;
    const offset = Number(third) * pageSize;
    const matches = rows.filter(row => row.date.slice(0, 7) === report.month.slice(0, 7) &&
      row.currency === report.currency && row.flow === 'expense' && !row.excluded_from_budget &&
      (row.category_id ? row.category_id === first : line.key === 'uncategorized'));
    return { line, page: third, month: second, currency: report.currency,
      rows: matches.slice(offset, offset + pageSize + 1) };
  }
}

export async function restore(cache: DiskCache, mode: ConnectionMode, key: Key): Promise<Snapshot<unknown> | undefined> {
  if (['activity', 'detail', 'category'].includes(key[0])) {
    const recent = await cache.read<Recent>(mode, ['recent']);
    if (!recent) return;
    const report = key[0] === 'category' ? await cache.read<BudgetMonth>(mode, ['budget', key[2]]) : undefined;
    const data = recentPage(recent.data, key, report?.data);
    if (data) return { data, fetchedAt: Math.min(recent.fetchedAt, report?.fetchedAt ?? Infinity) };
    return;
  }
  if (key[0] === 'account') {
    const accounts = await cache.read<ConnectedAccount[]>(mode, ['accounts']);
    const account = accounts?.data.find(a => a.id === key[1]);
    if (!account || !accounts) return;
    if (!account.investment) return { fetchedAt: accounts.fetchedAt, data: {
      id: account.id, page: 0, result: { account, status: null, holdings: [], activity: [] },
    } };
  }
  if (key[0] === 'budget' && key[1] === null) {
    const zone = await cache.read<string>(mode, ['recent', 'timezone']);
    if (zone) return cache.read(mode, ['budget', profileDate(zone.data).slice(0, 7) + '-01']);
  }
  return cache.read(mode, key);
}
