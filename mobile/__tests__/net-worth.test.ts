import { chartPoints, dateLabel, periodChange, staleBalance } from '../src/features/net-worth/model';

const points = [
  { date: '2026-10-31', amount: '-9007199254740994', included: 1, segment: 0 },
  { date: '2026-11-01', amount: '-9007199254740993', included: 1, segment: 0 },
  { date: '2026-11-04', amount: '-9007199254740992', included: 1, segment: 1 },
];

test('keeps adjacent cents distinct and spaces points by calendar day', () => {
  const chart = chartPoints(points);
  expect(chart.map(p => p.y)).toEqual([110, 60, 10]);
  expect(chart.map(p => p.x)).toEqual([6, 83, 314]);
  expect(periodChange(points, 1)).toBe('2');
  expect(periodChange([...points].reverse(), 1)).toBe('-2');
  expect(dateLabel(points[1].date)).toBe('Nov 1, 2026');
});

test('empty, single-day, incomplete and constant histories do not imply a gain', () => {
  expect(chartPoints([])).toEqual([]);
  expect(periodChange(points.slice(0, 1), 1)).toBeNull();
  expect(periodChange(points, 2)).toBeNull();
  const flat = points.map(p => ({ ...p, amount: '0' }));
  expect(chartPoints(flat).map(p => p.y)).toEqual([60, 60, 60]);
  expect(periodChange(flat, 1)).toBe('0');
  expect(staleBalance('2026-01-01', Date.parse('2026-01-07'))).toBe(true);
  expect(staleBalance(null, Date.parse('2026-01-07'))).toBe(false);
});
