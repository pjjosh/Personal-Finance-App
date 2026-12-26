import { parseTarget, rateLabel, shiftMonth, targetInput } from '../src/features/budgeting/model';

test('budget targets retain every digit and reject invalid precision or overflow', () => {
  expect(parseTarget('000.1', 'USD')).toBe('10');
  expect(parseTarget('0', 'JPY')).toBe('0');
  expect(parseTarget('1.005', 'KWD')).toBe('1005');
  expect(targetInput('9007199254740993', 'USD')).toBe('90071992547409.93');
  expect(parseTarget('92233720368547758.07', 'USD')).toBe('9223372036854775807');
  for (const invalid of ['92233720368547758.08', '1.005', '-1', '', '1e5', '1,000', 'NaN']) {
    expect(parseTarget(invalid, 'USD')).toBeNull();
  }
});

test('calendar navigation and exact basis points', () => {
  expect(shiftMonth('2027-01-01', -1)).toBe('2026-12-01');
  expect(shiftMonth('2028-02-01', 1)).toBe('2028-03-01');
  expect(rateLabel(null)).toBe('—');
  expect(rateLabel('10000')).toBe('100%');
  expect(rateLabel('-101')).toBe('−1.01%');
  expect(rateLabel('0')).toBe('0%');
});
