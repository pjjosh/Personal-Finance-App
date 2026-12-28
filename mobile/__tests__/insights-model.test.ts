import { average, bars, changeLabel, difference } from '../src/features/insights/model';
import { supabase } from '../src/lib/supabase';
import { getInsights, type Month } from '../src/repositories/insights';

jest.mock('../src/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

const months: Month[] = [
  { month: '2026-10-01', totals: { posted: '9007199254740993', income: '0', saved: '-9007199254740993', rate: null } },
  { month: '2026-11-01', totals: null },
  { month: '2026-12-01', totals: { posted: '0', income: '100', saved: '100', rate: '10000' } },
  { month: '2027-01-01', totals: { posted: '999', income: '1000', saved: '1', rate: '10' } },
];

test('repository scopes the RPC, verifies range length and rejects inexact amounts', async () => {
  const data = { today: '2026-12-25', currency: 'USD', months: months.slice(0, 3), categories: null, recurring: [] };
  const abortSignal = jest.fn().mockResolvedValue({ data });
  (supabase!.rpc as jest.Mock).mockReturnValue({ abortSignal });
  const signal = new AbortController().signal;
  await expect(getInsights('sandbox', signal, 3)).resolves.toEqual(data);
  expect(supabase!.rpc).toHaveBeenCalledWith('get_insights', { p_provider: 'plaid_sandbox', p_months: 3 });
  expect(abortSignal).toHaveBeenCalledWith(signal);
  await expect(getInsights('production', signal, 12)).rejects.toThrow('Insights unavailable');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('get_insights', { p_provider: 'plaid', p_months: 12 });
  abortSignal.mockResolvedValue({ data: { ...data, categories: [{
    id: '718a8cbe-e8c8-4717-97b2-a95ec6f981ca', name: 'Dining', previous: '123', latest: 1.5,
  }] } });
  await expect(getInsights('sandbox', signal, 3)).rejects.toThrow('Insights unavailable');
});

test('averages omit open months, missing months and unavailable rates, retaining zeros and rounding exactly', () => {
  expect(average(months, 'posted')).toEqual({ count: 2, value: '4503599627370497' });
  expect(average(months, 'saved')).toEqual({ count: 2, value: '-4503599627370447' });
  expect(average(months, 'rate')).toEqual({ count: 1, value: '10000' });
  expect(average(months.slice(-1), 'posted')).toBeNull();
});

test('changes keep signs, compare rates in points and require positive percentage baselines', () => {
  expect(difference('9007199254740994', '9007199254740993')).toEqual({ amount: '1', percent: '0' });
  expect(difference('1', '0').percent).toBeNull();
  expect(difference('1', '-1').percent).toBeNull();
  expect(changeLabel('2', '3', 'USD')).toBe('-$0.01 (−33.33%)');
  expect(changeLabel('150', '100', 'USD')).toBe('+$0.50 (50%)');
  expect(changeLabel('12', '0', 'USD')).toBe('+$0.12');
  expect(changeLabel('4025', '3000', 'USD', true)).toBe('+10.25 pp');
});

test('bar coordinates preserve gaps, zeros and the sign around the baseline', () => {
  expect(bars([null, '0'])).toEqual({ zero: 60, points: [null, 60] });
  expect(bars(['-9007199254740993', '0', '9007199254740993'])).toEqual({ zero: 60, points: [110, 60, 10] });
});
