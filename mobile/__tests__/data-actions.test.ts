import { AppState } from 'react-native';
import * as Sharing from 'expo-sharing';

import { csvRow, exportData } from '../src/features/privacy/export';
import { supabase } from '../src/lib/supabase';
import { deleteData, type Preview } from '../src/repositories/data-actions';

const mockDelete = jest.fn();
const mockClose = jest.fn();
let mockOutput = '';
jest.mock('../src/lib/supabase', () => ({ supabase: { functions: { invoke: jest.fn() } } }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' }, FileMode: { WriteOnly: 'write' },
  Directory: class { create() {} },
  File: class {
    uri = 'cache/test'; exists = true; delete = mockDelete;
    create() { mockOutput = ''; }
    open() {
      return { close: mockClose, writeBytes: async (bytes: Uint8Array) => { mockOutput += new TextDecoder().decode(bytes); } };
    }
  },
}));

const id = '01000000-0000-4000-8000-000000000001';
const invoke = jest.mocked(supabase!.functions.invoke);
const preview: Preview = { state: 'ready', request: id, items: 1, accounts: 1, institutions: [], resuming: false, transactions: 2 };
beforeEach(() => {
  jest.clearAllMocks();
  AppState.currentState = 'active';
});

test('CSV quotes notes, neutralizes formulas and retains signed integer minor units', () => {
  const row = csvRow({ merchant: ' =2+2', note: 'a,b"c\nline', amount: '-9007199254740993', pending: false });
  expect(row).toContain('"\' =2+2",-9007199254740993,');
  expect(row).toContain('"a,b""c\nline"\r\n');
  expect(csvRow({ amount: '4000', payment_channel: 'zelle', offset_minor: '2500',
    recovered_minor: '0', unresolved_minor: '1500' })).toContain('"zelle","2500","0","1500"');
  expect(() => csvRow({ amount: '-3+99' })).toThrow();
});

test('writes exact paged JSON then cleans up on share dismissal', async () => {
  invoke.mockResolvedValueOnce({ data: { data: { id, count: 2, created: 'today' } }, error: null });
  for (const i of ['1', '2']) {
    invoke.mockResolvedValueOnce({ data: { data: [{ ordinal: i, dataset: 'holdings', data: { quantity: '1.123456789012345678' } }] }, error: null });
  }
  invoke.mockResolvedValueOnce({ data: { data: true }, error: null });
  await exportData('sandbox', 'json', new AbortController().signal);
  const output = JSON.parse(mockOutput);
  expect(output.version).toBe(2);
  expect(output.records).toHaveLength(2);
  expect(output.records[1].data.quantity).toBe('1.123456789012345678');
  expect(mockDelete).toHaveBeenCalled();
  expect(mockClose).toHaveBeenCalled();
  expect(Sharing.shareAsync).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls[3][1]?.body).toMatchObject({ action: 'release' });
});

test('never shares a partial export', async () => {
  invoke.mockResolvedValueOnce({ data: { data: { id, count: 1, created: 'today' } }, error: null })
    .mockResolvedValueOnce({ data: { data: [] }, error: null });
  await expect(exportData('sandbox', 'csv', new AbortController().signal)).rejects.toThrow();
  expect(Sharing.shareAsync).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalled();
});

test('deletion requires exact environment confirmation and stops on review', async () => {
  await expect(deleteData('sandbox', preview, 'DELETE PRODUCTION')).rejects.toThrow();
  expect(invoke).not.toHaveBeenCalled();
  invoke.mockResolvedValueOnce({ data: { state: 'review' }, error: null });
  expect(await deleteData('sandbox', preview, 'DELETE SANDBOX')).toBe('review');
  expect(invoke).toHaveBeenCalledTimes(1);
  invoke.mockResolvedValueOnce({ data: { state: 'next' }, error: null })
    .mockResolvedValueOnce({ data: { state: 'deleted' }, error: null });
  expect(await deleteData('sandbox', preview, 'DELETE SANDBOX')).toBe('deleted');
  expect(invoke).toHaveBeenCalledTimes(3);
});
