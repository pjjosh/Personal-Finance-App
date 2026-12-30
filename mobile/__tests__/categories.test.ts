import { supabase } from '../src/lib/supabase';
import { changeCategory, DuplicateCategory, getCategories } from '../src/repositories/categories';
import { previewRule } from '../src/repositories/ledger';

jest.mock('../src/lib/supabase', () => ({ supabase: { from: jest.fn(), functions: { invoke: jest.fn() } } }));
const invoke = jest.mocked(supabase!.functions.invoke);
const id = '01000000-0000-4000-8000-000000000001';
const category = { id, name: 'Books', category_key: 'custom_books', archived_at: null, updated_at: 'v1' };

test('catalog reads include archived labels and continue beyond the first page', async () => {
  const query = { select: jest.fn().mockReturnThis(), order: jest.fn().mockReturnThis(), range: jest.fn().mockReturnThis(),
    abortSignal: jest.fn().mockReturnThis(), overrideTypes: jest.fn()
      .mockResolvedValueOnce({ data: Array(200).fill(category) })
      .mockResolvedValueOnce({ data: [{ ...category, archived_at: 'v2' }] }) };
  (supabase!.from as jest.Mock).mockReturnValue(query);
  const rows = await getCategories('sandbox', new AbortController().signal);
  expect(query.range).toHaveBeenLastCalledWith(200, 399);
  expect(rows[200].archived_at).toEqual('v2');
});

test('category edits send the original version and surface duplicate conflicts', async () => {
  invoke.mockResolvedValueOnce({ data: { category }, error: null });
  await expect(changeCategory('sandbox', 'archive_category', category)).resolves.toEqual({ id, name: 'Books' });
  expect(invoke).toHaveBeenCalledWith('ledger-actions', {
    body: { mode: 'sandbox', action: 'archive_category', id, version: 'v1', data: {} },
  });
  invoke.mockResolvedValueOnce({ data: null, error: { context: { json: async () => ({ code: 'duplicate_category' }) } } });
  await expect(changeCategory('sandbox', 'create_category', null, 'Books')).rejects.toBeInstanceOf(DuplicateCategory);
});

test('rule preview requires exact minor units even for large totals', async () => {
  const total = { currency: 'USD', entries: 1, beforeSpending: '0', afterSpending: '9007199254740993',
    beforeIncome: '0', afterIncome: '0' };
  const preview = { count: 1, unchanged: 0, stamp: 'b'.repeat(64), examples: [], totals: [total] };
  invoke.mockResolvedValueOnce({ data: { preview }, error: null });
  await expect(previewRule('sandbox', null, {})).resolves.toEqual(preview);
  invoke.mockResolvedValueOnce({ data: { preview: { ...preview, totals: [{ ...total, afterSpending: 1.5 }] } }, error: null });
  await expect(previewRule('sandbox', null, {})).rejects.toThrow();
});
