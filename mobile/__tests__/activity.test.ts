import { activityKey, allActivity, validDates } from '../src/repositories/activity';
import { getActivity, type Entry } from '../src/repositories/ledger';
import { recentPage } from '../src/lib/cache/offline';

const mockRequest = jest.fn(async (_url: string, _options: RequestInit) =>
  new Response('[]', { status: 200, headers: { 'content-range': '25-49/67' } }));

// Run the actual PostgREST request builder without sending any network traffic.
jest.mock('../src/lib/supabase', () => {
  const { PostgrestClient } = jest.requireActual('@supabase/postgrest-js');
  return { supabase: new PostgrestClient('https://local.invalid', {
    fetch: (url: string, options: RequestInit) => mockRequest(url, options),
  }) };
});

beforeEach(() => mockRequest.mockClear());

test('filtered counts and ranges use the full provider ledger with literal merchant text', async () => {
  const merchant = '  A.*(b)%_\\x&or=(a,b)+?  ';
  const key = activityKey(1, { ...allActivity, merchant, review: true, account: 'a', category: 'b',
    status: 'posted', transfers: 'exclude', from: '2024-02-29', to: '2024-03-02' });
  const signal = new AbortController().signal;
  expect(await getActivity('sandbox', signal, key)).toEqual({ rows: [], count: 67 });
  const [url, options] = mockRequest.mock.calls[0];
  const request = new URL(url);
  expect(request.pathname).toBe('/connected_ledger');
  expect(Object.fromEntries(request.searchParams.entries())).toEqual({
    select: '*', provider: 'eq.plaid_sandbox', review: 'eq.true', account_id: 'eq.a', category_id: 'eq.b',
    merchant: 'imatch.a\\.\\*\\(b\\)%_\\\\x&or=\\(a,b\\)\\+\\?', pending: 'eq.false', flow: 'neq.transfer',
    date: 'lte.2024-03-02', order: 'date.desc,id.desc', limit: '25', offset: '25',
  });
  expect(request.searchParams.getAll('date')).toEqual(['gte.2024-02-29', 'lte.2024-03-02']);
  expect(new Headers(options.headers).get('prefer')).toContain('count=exact');
});

test('budget spending uses the profile currency, resolved categories and existing expense view', async () => {
  await getActivity('production', new AbortController().signal, activityKey(0, {
    ...allActivity, status: 'pending', category: 'food', budgetCurrency: 'USD',
  }));
  const request = new URL(mockRequest.mock.calls[0][0]);
  expect(request.pathname).toBe('/budget_entries');
  expect(Object.fromEntries(request.searchParams.entries())).toMatchObject({
    provider: 'eq.plaid', pending: 'eq.true', flow: 'eq.expense', budget_category_id: 'eq.food', currency: 'eq.USD',
  });
});

test('invalid or reversed dates never reach Supabase', async () => {
  for (const from of ['2025-02-29', '0000-01-01', '2024-3-1', '2024-04-31', '2024-05-02']) {
    const filters = { ...allActivity, from, to: '2024-05-01' };
    expect(validDates(filters)).toBe(false);
    await expect(getActivity('production', new AbortController().signal, activityKey(0, filters))).rejects.toThrow();
  }
  expect(mockRequest).not.toHaveBeenCalled();
});

const row = {
  id: 'a', account_id: 'card', date: '2026-12-19', merchant: 'Local A.*%_ Market', pending: false,
  category_id: 'food', flow: 'expense', amount: '122', currency: 'USD', excluded_from_budget: false, review: true,
} as Entry;
const recent = { today: '2026-12-20', timezone: 'America/Chicago' };

test('saved results include refunds, match every criterion and filter before counting and paging', () => {
  const others = [
    { review: false }, { merchant: 'Local ABC Market' }, { date: '2026-12-18' }, { date: '2026-12-20' },
    { account_id: 'other' }, { category_id: 'other' }, { pending: true }, { excluded_from_budget: true },
    { flow: 'transfer' }, { flow: 'investment' }, { currency: 'CAD' },
  ].map((patch, id) => ({ ...row, id: 'other' + id, ...patch }));
  const matches = Array.from({ length: 26 }, (_, index) => ({ ...row, id: String(26 - index) }));
  const rows = [...others, ...matches];
  const key = activityKey(1, { ...allActivity, review: true, merchant: ' A.*%_ ', account: 'card', category: 'food',
    from: row.date, to: row.date, status: 'posted', transfers: 'exclude', budgetCurrency: 'USD' });
  expect(recentPage({ ...recent, rows }, key)).toEqual({ rows: [matches[25]], count: 26 });
  expect(recentPage({ ...recent, rows }, activityKey(0, { ...allActivity, transfers: 'only' })))
    .toMatchObject({ rows: [{ flow: 'transfer' }], count: 1 });
});

test('uncategorized budget entries match null ids and the snapshot sentinel stays hidden', () => {
  const rows = Array<Entry>(4999).fill(row).concat({ ...row, category_id: null }, { ...row, category_id: null });
  const key = activityKey(0, { ...allActivity, budgetCurrency: 'USD', category: 'none', uncategorized: true });
  expect(recentPage({ ...recent, rows }, key)).toEqual({ count: 1, rows: [rows[4999]] });
});
