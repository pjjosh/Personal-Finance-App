const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function labelMonth(month: string) {
  return monthLabel.format(new Date(month + 'T00:00:00Z'));
}

export function shiftMonth(month: string, offset: number) {
  const date = new Date(month + 'T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 10);
}

function digits(currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 0;
}

// Keep decimal input and Postgres bigint values as strings all the way through.
export function parseTarget(value: string, currency: string) {
  const places = digits(currency);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match || (match[2]?.length ?? 0) > places) return null;
  const amount = (match[1] + (match[2] ?? '').padEnd(places, '0')).replace(/^0+(?=\d)/, '');
  if (amount.length > 19 || (amount.length === 19 && amount > '9223372036854775807')) return null;
  return amount;
}

function decimal(value: string, places: number) {
  if (!places) return value;
  const absolute = value.replace(/^-/, '').padStart(places + 1, '0');
  return (value.startsWith('-') ? '−' : '') + absolute.slice(0, -places) + '.' + absolute.slice(-places);
}

export function targetInput(amount: string, currency: string) {
  return decimal(amount, digits(currency));
}

export function rateLabel(rate: string | null) {
  return rate === null ? '—' : decimal(rate, 2).replace(/\.?0+$/, '') + '%';
}
