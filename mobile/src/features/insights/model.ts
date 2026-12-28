import { formatBalance } from '../../repositories/connected-accounts';
import type { Month } from '../../repositories/insights';
import { rateLabel } from '../budgeting/model';

export type Metric = keyof NonNullable<Month['totals']>;

// Match Postgres numeric rounding at half a minor unit, including negative savings.
function rounded(value: bigint, divisor: bigint) {
  const magnitude = value < 0n ? -value : value;
  return ((magnitude + divisor / 2n) / divisor * (value < 0n ? -1n : 1n)).toString();
}

export function average(months: Month[], metric: Metric) {
  const values = months.slice(0, -1).flatMap(m => {
    const value = m.totals?.[metric];
    return value == null ? [] : [BigInt(value)];
  });
  if (!values.length) return null;
  return { count: values.length, value: rounded(values.reduce((a, b) => a + b), BigInt(values.length)) };
}

export function difference(latest: string, previous: string) {
  const base = BigInt(previous);
  const delta = BigInt(latest) - base;
  return { amount: delta.toString(), percent: base > 0n ? rounded(delta * 10000n, base) : null };
}

export function changeLabel(latest: string, previous: string, currency: string, rate = false) {
  const { amount, percent } = difference(latest, previous);
  const sign = BigInt(amount) > 0n ? '+' : '';
  if (rate) return sign + rateLabel(amount).replace('%', ' pp');
  return sign + formatBalance(amount, currency) + (percent === null ? '' : ' (' + rateLabel(percent) + ')');
}

// Keep actual values exact. Only the normalized drawing coordinates are numbers.
export function bars(values: (string | null)[]) {
  const amounts = values.map(value => value === null ? null : BigInt(value));
  let low = 0n, high = 0n;
  for (const n of amounts) {
    if (n !== null && n < low) low = n;
    if (n !== null && n > high) high = n;
  }
  const y = (n: bigint) => high === low ? 60 : 10 + Number((high - n) * 10000n / (high - low)) / 100;
  const zero = y(0n);
  return { zero, points: amounts.map(n => n === null ? null : y(n)) };
}
