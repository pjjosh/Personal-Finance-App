import { QueryClient } from '@tanstack/react-query';

import { getLinkState, type LinkState } from '../../features/connect/link-service';
import { type BudgetMonth, getBudgetMonth } from '../../repositories/budgets';
import { type ConnectionMode, getConnectedAccounts } from '../../repositories/connected-accounts';
import { getConnectedAccountDetail } from '../../repositories/investments';
import { getNetWorth } from '../../repositories/net-worth';
import { getUpcoming } from '../../repositories/recurring';
import { getDiagnostics, getRecent, type Recent } from '../../repositories/sync';
import { restore } from './offline';
import { DiskCache, type Dataset, type Key, type Snapshot } from './storage';

type Reader<T> = (mode: ConnectionMode, signal: AbortSignal) => Promise<T>;
const affected: Record<string, Dataset[]> = {
  budget: ['budget', 'category'],
  recurring: ['upcoming', 'streams', 'stream', 'option', 'insights'],
  // Creating a label changes the choices, but not the open transaction draft.
  newCategory: ['catalog', 'rules', 'budget', 'category'],
  ledger: ['catalog', 'recent', 'activity', 'detail', 'category', 'rules', 'budget', 'upcoming', 'streams', 'stream', 'option', 'insights'],
};

export class FinanceSession {
  readonly client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 60_000 } } });
  disk: DiskCache;
  private mode?: ConnectionMode;
  private restoredMode?: ConnectionMode;
  private closed = false;
  private revisions = new Map<Dataset, number>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  revision(kind: Dataset) {
    return this.revisions.get(kind) ?? 0;
  }

  private invalidate(kinds: Dataset[]) {
    for (const kind of kinds) this.revisions.set(kind, this.revision(kind) + 1);
    for (const listener of this.listeners) listener();
  }

  constructor(readonly owner: string) {
    this.disk = new DiskCache(owner);
  }

  async cached<T>(key: Key) {
    const disk = this.disk;
    if (this.closed || key[0] === 'link') return;
    const mode = this.mode ?? (await disk.read<ConnectionMode>(null, ['link']))?.data;
    if (mode !== 'production' && mode !== 'sandbox') return;
    const snapshot = await restore(disk, mode, key);
    if (!snapshot || this.closed || disk !== this.disk || (this.mode && this.mode !== mode)) return;
    // Cached mode is a display scope only. Never restore permissions to link or edit.
    this.restoredMode = mode;
    const state: LinkState = { mode, enabled: false, linked: false, busy: false, needsAttention: false, review: false };
    return { state, data: snapshot.data as T, fetchedAt: snapshot.fetchedAt };
  }

  async status(force = false) {
    if (this.closed) throw new Error('Session changed');
    // Join a forced status check even if the previous answer is still within
    // its one-second freshness window. A provider change remounts the feed.
    const checking = this.client.isFetching({ queryKey: ['status'] });
    return this.client.fetchQuery({
      queryKey: ['status'], staleTime: force || checking ? 0 : 1000,
      queryFn: async ({ signal }) => {
        const disk = this.disk;
        const state = await getLinkState(signal);
        if (this.closed || signal.aborted || disk !== this.disk) throw new Error('Session changed');
        if (this.mode !== state.mode) {
          this.client.removeQueries({ queryKey: ['data'] });
          const previous = this.mode ?? this.restoredMode;
          this.mode = state.mode;
          if (previous && previous !== state.mode) this.invalidate(['link']);
          void this.disk.write(null, ['link'], { data: state.mode, fetchedAt: Date.now() });
        }
        return state;
      },
    });
  }

  async fetch<T>(mode: ConnectionMode, key: Key, read: Reader<T>, staleTime = 0) {
    if (this.closed || this.mode !== mode) throw new Error('Session changed');
    return this.client.fetchQuery({
      queryKey: ['data', mode, ...key], staleTime,
      queryFn: async ({ signal }): Promise<Snapshot<T>> => {
        const disk = this.disk;
        const data = await read(mode, signal);
        if (this.closed || signal.aborted || this.mode !== mode || disk !== this.disk) throw new Error('Session changed');
        const value = { data, fetchedAt: Date.now() };
        // Ledger pages and details share one atomic recent snapshot. Never
        // persist per-page copies that could resurrect a superseded entry.
        if (!['activity', 'detail', 'category', 'option', 'link'].includes(key[0])) {
          void this.disk.write(mode, key, value);
          if (key[0] === 'budget' && key[1] === null) {
            void this.disk.write(mode, ['budget', (data as BudgetMonth).month], value);
          }
          if (key[0] === 'recent') {
            void this.disk.write(mode, ['recent', 'timezone'], { ...value, data: (data as Recent).timezone });
          }
        }
        return value;
      },
    });
  }

  async refreshRecent(mode: ConnectionMode, force: boolean) {
    await this.fetch(mode, ['recent'], getRecent, force ? 0 : 30_000);
  }

  async warm(force = false) {
    const { mode } = await this.status(force);
    const age = force ? 0 : 30_000;
    const accounts = this.fetch(mode, ['accounts'], getConnectedAccounts, age).then(({ data }) =>
      Promise.allSettled(data.filter(a => a.investment).map(a => this.fetch(mode, ['account', a.id, 0],
        async (m, signal) => ({ id: a.id, page: 0, result: await getConnectedAccountDetail(m, signal, a.id, 0, data) }), age))));
    await Promise.allSettled([
      accounts, this.refreshRecent(mode, force),
      this.fetch(mode, ['budget', null], getBudgetMonth, age),
      this.fetch(mode, ['diagnostics'], getDiagnostics, age),
      this.fetch(mode, ['upcoming'], getUpcoming, age),
      this.fetch(mode, ['balance', null, '1M'], async (m, signal) =>
        ({ range: '1M', report: await getNetWorth(m, signal, '1M') }), age),
    ]);
  }

  changed(kind: 'newCategory' | 'budget' | 'ledger' | 'recurring') {
    if (this.closed) return;
    const kinds = affected[kind];
    this.client.removeQueries({ predicate: q => q.queryKey[0] === 'data' && kinds.includes(q.queryKey[2] as Dataset) });
    void this.disk.invalidate(kinds);
    this.invalidate(kinds);
    void this.warm().catch(() => undefined);
  }

  async clearCache() {
    if (this.closed) throw new Error('Session changed');
    this.client.clear();
    this.mode = undefined;
    this.restoredMode = undefined;
    const cleared = this.disk.destroy();
    this.disk = new DiskCache(this.owner);
    this.invalidate(['link']);
    await cleared;
  }

  close() {
    this.closed = true;
    this.client.clear();
    this.invalidate(['link']);
    return this.disk.destroy();
  }
}
