import { activityRequest, matchesActivity } from '../../repositories/activity';
import type { BudgetMonth } from '../../repositories/budgets';
import type { ConnectedAccount, ConnectionMode } from '../../repositories/connected-accounts';
import { type Entry, pageSize } from '../../repositories/ledger';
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

// Match budget_entries for the cached expense drill-down. Keep the bank
// movement intact for ordinary Activity and detail pages.
function expenseRows(rows: Entry[]): Entry[] {
  return rows.flatMap(row => {
    if (row.is_refund && row.flow === 'expense') {
      const linked = (row.portions ?? []).filter(p => p.receipt === row.id && p.status === 'confirmed' && p.kind === 'merchant_refund');
      const remainder = BigInt(row.amount) - linked.reduce((n, p) => n + BigInt(p.amount), 0n);
      return [...linked.sort((a, b) => a.id.localeCompare(b.id)).map(p => ({
        ...row, amount: p.amount, portion_id: p.id, portion_kind: p.kind,
        expense_id: p.expense, category_id: p.category, category: p.categoryName,
      })), ...(remainder > 0n ? [{ ...row, linked_refund_minor: '0', amount: remainder.toString() }] : [])];
    }
    if (row.flow === 'expense') return [row];
    if (row.flow !== 'adjustment' || row.pending || row.excluded_from_budget) return [];
    return (row.portions ?? []).filter(p => p.receipt === row.id && p.status === 'confirmed' &&
      (p.kind === 'linked_expense' || p.kind === 'category_only'))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(p => ({ ...row, flow: 'expense', amount: p.amount, portion_id: p.id, portion_kind: p.kind,
        expense_id: p.expense, category_id: p.category, category: p.categoryName }));
  });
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
    const matches = (request.budgetCurrency ? expenseRows(rows) : rows).filter(row => matchesActivity(row, request));
    return { rows: matches.slice(offset, offset + pageSize), count: matches.length };
  }
  if (kind === 'category' && report && report.month === second) {
    const line = report.categories.find(c => c.id === first);
    if (!line) return;
    const offset = Number(third) * pageSize;
    const matches = expenseRows(rows).filter(row => row.date.slice(0, 7) === report.month.slice(0, 7) &&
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
