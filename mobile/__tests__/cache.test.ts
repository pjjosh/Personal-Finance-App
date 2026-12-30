/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';

import { getLinkState } from '../src/features/connect/link-service';
import { profileDate, recentPage } from '../src/lib/cache/offline';
import { FinanceSession } from '../src/lib/cache/session';
import { DiskCache } from '../src/lib/cache/storage';
import { activityKey, allActivity } from '../src/repositories/activity';
import type { Entry } from '../src/repositories/ledger';
import { getRecent, type Recent } from '../src/repositories/sync';

jest.mock('../src/lib/supabase', () => ({ supabase: null }));
jest.mock('../src/features/connect/link-service', () => ({ getLinkState: jest.fn() }));
jest.mock('../src/repositories/sync', () => ({ getRecent: jest.fn(), getDiagnostics: jest.fn(async () => []) }));

// Use real SQLite with the same statements as the Expo adapter.
const mockDb = new DatabaseSync(':memory:');
jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => ({
    getFirstAsync: async (sql: string, ...params: string[]) => mockDb.prepare(sql).get(...params),
    runAsync: async (sql: string, ...params: string[]) => mockDb.prepare(sql).run(...params),
    execAsync: async (sql: string) => mockDb.exec(sql),
    withTransactionAsync: async (write: () => Promise<void>) => {
      mockDb.exec('begin');
      try { await write(); mockDb.exec('commit'); } catch (error) { mockDb.exec('rollback'); throw error; }
    },
  }),
}));

jest.mock('expo-secure-store', () => {
  const secrets = new Map<string, string>();
  return {
    getItemAsync: async (k: string) => secrets.get(k) ?? null,
    setItemAsync: async (k: string, value: string) => secrets.set(k, value),
    deleteItemAsync: async (k: string) => secrets.delete(k),
  };
});

// Stand in for native encryption while checking key and dataset binding.
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digestStringAsync: async (_: string, value: string) => 'hash-' + value,
  AESEncryptionKey: {
    generate: async () => ({ encoded: async () => 'test-key' }),
    import: async (value: string) => ({ encoded: async () => value }),
  },
  AESSealedData: { fromCombined: (value: string) => value },
  aesEncryptAsync: async (bytes: Uint8Array, key: { encoded(): Promise<string> }, options: { additionalData: Uint8Array }) => ({
    combined: async () => JSON.stringify([await key.encoded(), Array.from(options.additionalData), Array.from(bytes)]),
  }),
  aesDecryptAsync: async (payload: string, key: { encoded(): Promise<string> }, options: { additionalData: Uint8Array }) => {
    const [secret, id, bytes] = JSON.parse(payload);
    if (secret !== await key.encoded() || String(id) !== String(options.additionalData)) throw new Error('Wrong scope');
    return new Uint8Array(bytes);
  },
}));

const sandbox = { mode: 'sandbox' as const, linked: true, busy: false, review: false, enabled: false, needsAttention: false };
const sample = { fetchedAt: 123, data: { amount: '-9007199254740993', quantity: '3.123456789012345678' } };
const pending = { id: 'pending', amount: '-200', pending: true, review: true } as Entry;
const recent: Recent = { timezone: 'America/Chicago', today: '2026-12-27', rows: [pending] };

beforeEach(() => {
  jest.mocked(getLinkState).mockResolvedValue(sandbox);
  jest.mocked(getRecent).mockResolvedValue(recent);
});
afterAll(() => mockDb.close());

test('SQLite preserves exact values across launches and separates users, projects, modes and keys', async () => {
  const disk = new DiskCache('a', 'project');
  await disk.write('production', ['account', 'one', 0], sample);
  expect(await new DiskCache('a', 'project').read('production', ['account', 'one', 0])).toEqual(sample);
  expect(await disk.read('sandbox', ['account', 'one', 0])).toBeUndefined();
  expect(await disk.read('production', ['account', 'two', 0])).toBeUndefined();
  expect(await new DiskCache('b', 'project').read('production', ['account', 'one', 0])).toBeUndefined();
  expect(await new DiskCache('a', 'other').read('production', ['account', 'one', 0])).toBeUndefined();
  await disk.destroy();
  await disk.write('production', ['account', 'one', 0], sample);
  expect(await new DiskCache('a', 'project').read('production', ['account', 'one', 0])).toBeUndefined();
});

test('bounded retention, invalidation and corrupt data produce safe cache misses', async () => {
  const disk = new DiskCache('b');
  for (let i = 0; i < 8; i++) await disk.write('sandbox', ['budget', i], { ...sample, fetchedAt: i + 1 });
  expect(await disk.read('sandbox', ['budget', 1])).toBeUndefined();
  expect(await disk.read('sandbox', ['budget', 2])).toBeDefined();
  await disk.invalidate(['budget']);
  expect(await disk.read('sandbox', ['budget', 7])).toBeUndefined();
  await disk.write('sandbox', ['recent'], sample);
  mockDb.exec("update snapshots set payload='bad' where kind='recent'");
  expect(await disk.read('sandbox', ['recent'])).toBeUndefined();
  await disk.write('sandbox', ['recent'], sample);
  expect(await disk.read('sandbox', ['recent'])).toEqual(sample);
});

test('warming saves recent detail without opening the feed, then replaces pending and removed entries atomically', async () => {
  const store = new FinanceSession('warm');
  await store.warm();
  const restored = new FinanceSession('warm');
  expect(await restored.cached(['detail', 'pending'])).toMatchObject({ data: { entry: pending }, state: { enabled: false } });
  jest.mocked(getRecent).mockRejectedValueOnce(new Error('unavailable'));
  await expect(store.refreshRecent('sandbox', true)).rejects.toThrow();
  expect(await restored.cached(['detail', 'pending'])).toBeDefined();
  jest.mocked(getRecent).mockResolvedValueOnce({ ...recent, rows: [{ ...pending, id: 'posted', pending: false }] });
  await store.refreshRecent('sandbox', true);
  expect(await restored.cached(['detail', 'pending'])).toBeUndefined();
  expect(await restored.cached(activityKey(0))).toMatchObject({ data: { rows: [{ id: 'posted' }] } });
  jest.mocked(getRecent).mockResolvedValueOnce({ ...recent, rows: [] });
  await store.refreshRecent('sandbox', true);
  expect(await restored.cached(['detail', 'posted'])).toBeUndefined();
  store.close();
});

test('sign-out cancels a late response and never permits a late write', async () => {
  const store = new FinanceSession('late');
  await store.status();
  let resolve!: (data: string[]) => void;
  const task = store.fetch('sandbox', ['accounts'], () => new Promise<string[]>(done => { resolve = done; }));
  store.close();
  resolve(['old account']);
  await expect(task).rejects.toBeDefined();
  expect(await new DiskCache('late').read('sandbox', ['accounts'])).toBeUndefined();
});

test('calendar and review pagination use the profile date and stable saved ordering', () => {
  expect(profileDate('America/Chicago', new Date('2027-01-01T02:00:00Z'))).toBe('2026-12-31');
  const rows = Array.from({ length: 53 }, (_, n) => ({ ...pending, id: String(n), review: n % 2 === 0 }));
  expect(recentPage({ ...recent, rows }, activityKey(1, { ...allActivity, review: true }))).toMatchObject({ rows: [rows[50], rows[52]] });
});

test('a mode switch drops the previous in-memory results and never reuses its disk scope', async () => {
  const session = new FinanceSession('switch');
  await session.status();
  await session.fetch('sandbox', ['accounts'], async () => ['sandbox account']);
  expect(await session.cached(['accounts'])).toMatchObject({ data: ['sandbox account'] });
  jest.mocked(getLinkState).mockResolvedValueOnce({ ...sandbox, mode: 'production' });
  await session.status(true);
  expect(await session.cached(['accounts'])).toBeUndefined();
  await expect(session.fetch('sandbox', ['accounts'], async () => [])).rejects.toThrow('Session changed');
  expect(await new FinanceSession('switch').cached(['accounts'])).toBeUndefined();
  session.close();
});

test('ledger edits evict related reports and forecasts while leaving balances intact', async () => {
  const session = new FinanceSession('edit');
  jest.spyOn(session, 'warm').mockResolvedValue(undefined);
  await session.status();
  await session.disk.write('sandbox', ['budget', '2026-12-01'], sample);
  await session.disk.write('sandbox', ['catalog'], sample);
  await session.disk.write('sandbox', ['rules', null], sample);
  await session.disk.write('sandbox', ['upcoming'], sample);
  await session.disk.write('sandbox', ['balance', null, '1M'], sample);
  await session.refreshRecent('sandbox', true);
  session.changed('ledger');
  expect(await session.cached(['catalog'])).toBeUndefined();
  expect(await session.cached(['rules', null])).toBeUndefined();
  expect(await session.cached(['budget', '2026-12-01'])).toBeUndefined();
  expect(await session.cached(['detail', pending.id])).toBeUndefined();
  expect(await session.cached(['upcoming'])).toBeUndefined();
  expect(await session.cached(['balance', null, '1M'])).toMatchObject(sample);
  session.close();
});

test.each(['ledger', 'recurring'] as const)('%s edits invalidate every saved insights range', async kind => {
  const session = new FinanceSession('insights-' + kind);
  jest.spyOn(session, 'warm').mockResolvedValue(undefined);
  await session.status();
  await session.fetch('sandbox', ['insights', 6], async () => sample.data);
  await session.fetch('sandbox', ['insights', 12], async () => sample.data);
  expect(await session.cached(['insights', 6])).toMatchObject({ data: sample.data });
  expect(await session.cached(['insights', 3])).toBeUndefined();
  session.changed(kind);
  expect(await session.cached(['insights', 6])).toBeUndefined();
  expect(await session.cached(['insights', 12])).toBeUndefined();
  expect(session.revision('insights')).toBe(1);
  await session.close();
});

test('monthly cache key follows profile-local rollover and never relabels an old report', async () => {
  const session = new FinanceSession('month');
  await session.status();
  await session.disk.write('sandbox', ['recent', 'timezone'], { fetchedAt: 123, data: 'America/Chicago' });
  await session.disk.write('sandbox', ['budget', null], sample);
  const current = profileDate('America/Chicago').slice(0, 7) + '-01';
  expect(await session.cached(['budget', null])).toBeUndefined();
  await session.disk.write('sandbox', ['budget', current], sample);
  expect(await session.cached(['budget', null])).toMatchObject(sample);
  session.close();
});

test('clearing copies cancels stale work, erases all modes and allows online rebuild', async () => {
  const session = new FinanceSession('clear');
  await session.status();
  await session.disk.write('production', ['accounts'], sample);
  await session.disk.write('sandbox', ['recent'], sample);
  let resolve!: (data: string[]) => void;
  const late = session.fetch('sandbox', ['accounts'], () => new Promise<string[]>(done => { resolve = done; }));
  const rejection = expect(late).rejects.toBeDefined();
  await session.clearCache();
  await session.status();
  resolve(['obsolete']);
  await rejection;
  expect(await session.disk.read('production', ['accounts'])).toBeUndefined();
  expect(await session.disk.read('sandbox', ['recent'])).toBeUndefined();
  expect(await session.cached(['accounts'])).toBeUndefined();
  await session.fetch('sandbox', ['accounts'], async () => ['new']);
  expect(await session.cached(['accounts'])).toMatchObject({ data: ['new'] });
  await session.close();
});

test('verifying a different provider after offline startup invalidates all restored views', async () => {
  const previous = new FinanceSession('offline-switch');
  await previous.status();
  await previous.refreshRecent('sandbox', true);
  previous.client.clear();
  const session = new FinanceSession('offline-switch');
  expect(await session.cached(activityKey(0))).toMatchObject({ state: { mode: 'sandbox' }, data: { count: 1 } });
  jest.mocked(getLinkState).mockResolvedValueOnce({ ...sandbox, mode: 'production' });
  await session.status();
  expect(session.revision('link')).toBe(1);
  expect(await session.cached(activityKey(0))).toBeUndefined();
  await session.close();
});

test('offline Activity keeps one receipt and projects only active offsets for budget drill-down', () => {
  const part = { id: 'a', receipt: 'r', kind: 'linked_expense', amount: '100', category: 'food',
    categoryName: 'Dining', status: 'confirmed' };
  const entry = { ...pending, id: 'r', currency: 'USD', amount: '500', pending: false, flow: 'adjustment',
    portions: [part, { ...part, id: 'b', kind: 'category_only' }, { ...part, id: 'c', status: 'needs_review' },
      { ...part, id: 'd', kind: 'income' }] } as Entry;
  const data = { ...recent, rows: [entry] };
  expect(recentPage(data, activityKey(0))).toEqual({ rows: [entry], count: 1 });
  expect(recentPage(data, activityKey(0, { ...allActivity, budgetCurrency: 'USD', category: 'food' })))
    .toMatchObject({ rows: [{ portion_id: 'a', amount: '100' }, { portion_id: 'b', amount: '100' }], count: 2 });
});

test('receipt refresh retires a suspended offset from saved spending and sign-out removes the split', async () => {
  const store = new FinanceSession('payment-history');
  const part = { id: 'link', kind: 'linked_expense', receipt: 'r', expense: 'dinner', category: 'dining',
    categoryName: 'Dining', amount: '2500', status: 'confirmed', otherLabel: 'Group dinner' };
  const entry = { ...pending, id: 'r', pending: false, amount: '4000', currency: 'USD', payment_channel: 'zelle',
    flow: 'adjustment', unresolved_minor: '1500', portions: [part] } as Entry;
  const spending = activityKey(0, { ...allActivity, budgetCurrency: 'USD', category: 'dining' });
  await store.status();
  jest.mocked(getRecent).mockResolvedValueOnce({ ...recent, rows: [entry] });
  await store.refreshRecent('sandbox', true);
  const restored = new FinanceSession('payment-history');
  expect(await restored.cached(spending)).toMatchObject({ data: { count: 1, rows: [{ amount: '2500' }] } });
  jest.mocked(getRecent).mockResolvedValueOnce({ ...recent, rows: [{ ...entry, unresolved_minor: '4000',
    portions: [{ ...entry.portions![0], status: 'needs_review', reason: 'ineligible' }] }] });
  await store.refreshRecent('sandbox', true);
  expect(await restored.cached(spending)).toMatchObject({ data: { count: 0 } });
  expect(await restored.cached(['detail', 'r'])).toMatchObject({ data: { entry: {
    unresolved_minor: '4000', portions: [{ status: 'needs_review' }],
  } } });
  await store.close();
  expect(await restored.cached(['detail', 'r'])).toBeUndefined();
  expect(await new DiskCache('payment-history').read('sandbox', ['recent'])).toBeUndefined();
  await restored.close();
});

test('offline drill-down projects refund links and only the remaining standalone credit', () => {
  const row = { ...pending, pending: false, amount: '5000', is_refund: true, flow: 'expense', currency: 'USD',
    category_id: 'original', portions: [{ id: 'part', receipt: pending.id, amount: '3000', kind: 'merchant_refund',
      status: 'confirmed', expense: 'e', category: 'food', categoryName: 'Food' }] } as Entry;
  const data = { ...recent, rows: [row] };
  const filter = (category: string) => activityKey(0, { ...allActivity, budgetCurrency: 'USD', category });
  expect(recentPage(data, filter('food'))).toMatchObject({ count: 1, rows: [{ amount: '3000', expense_id: 'e' }] });
  expect(recentPage(data, filter('original'))).toMatchObject({ count: 1, rows: [{ amount: '2000' }] });
  expect(recentPage(data, activityKey(0))).toMatchObject({ count: 1, rows: [{ amount: '5000' }] });
});
