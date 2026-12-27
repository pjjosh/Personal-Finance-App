import type { BalancePoint } from '../../repositories/net-worth';

export function staleBalance(timestamp?: string | null, fetchedAt?: number) {
  return !!timestamp && !!fetchedAt && Date.parse(timestamp) < fetchedAt - 5 * 86400000;
}

export function periodChange(points: BalancePoint[], accounts: number) {
  if (points.length < 2 || points.some(p => p.included !== accounts)) return null;
  return (BigInt(points[points.length - 1].amount) - BigInt(points[0].amount)).toString();
}

// Convert only the bounded drawing coordinates to Number. Adjacent cents can
// remain distinct even when both amounts exceed Number.MAX_SAFE_INTEGER.
export function chartPoints(points: BalancePoint[]) {
  if (!points.length) return [];
  const amounts = points.map(p => BigInt(p.amount));
  const low = amounts.reduce((a, b) => a < b ? a : b);
  const high = amounts.reduce((a, b) => a > b ? a : b);
  const times = points.map(p => Date.parse(p.date));
  const span = times[times.length - 1] - times[0];
  return points.map((point, i) => ({
    ...point,
    x: span ? 6 + 308 * (times[i] - times[0]) / span : 160,
    y: low === high ? 60 : 110 - Number((amounts[i] - low) * 10000n / (high - low)) / 100,
  }));
}

export function dateLabel(day: string) {
  return new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}
