import { demoTransactions, monthSummary, netWorth } from '../test/fixtures/model';

test('sample totals count a refund once and separate pending, transfers, and investments', () => {
  const transactions = demoTransactions({});
  expect(transactions.filter((transaction) => transaction.merchant === 'Trader Joe’s')).toHaveLength(1);
  const summary = monthSummary(transactions);
  expect(summary).toMatchObject({
    income: 405_000,
    posted: 231_525,
    pending: 640,
    saved: 173_475,
    savingsRateBps: 4_283,
    unallocated: 62_000,
  });
  expect(summary.spendByCategory.get('shopping')).toEqual({ posted: 8_400, pending: 0 });
  expect(summary.spendByCategory.get('groceries')).toEqual({ posted: 21_185, pending: 0 });
  expect(netWorth).toBe(8_076_080);
});

test('edits update the monthly totals and a linked refund follows the purchase category', () => {
  const summary = monthSummary(demoTransactions({
    rei: { category: 'travel' },
    dinner: { transfer: true },
    coffee: { category: 'groceries' },
  }));
  expect(summary.posted).toBe(218_885);
  expect(summary.spendByCategory.get('travel')).toEqual({ posted: 8_400, pending: 0 });
  expect(summary.spendByCategory.get('shopping')).toBeUndefined();
  expect(summary.spendByCategory.get('groceries')).toEqual({ posted: 21_185, pending: 640 });
  expect(summary.spendByCategory.get('dining')).toBeUndefined();
});

test('a refund cannot reduce spending for a purchase reclassified outside the budget', () => {
  const summary = monthSummary(demoTransactions({ rei: { transfer: true } }));
  expect(summary.posted).toBe(223_125);
  expect(summary.spendByCategory.get('shopping')).toBeUndefined();
});

test('fixture-only edits and transfer links stay isolated from a fresh sample set', () => {
  const edited = demoTransactions({
    coffee: { merchantOverride: 'Corner Coffee', note: 'Morning meeting' },
    'card-out': { linkTransfer: false },
  });
  expect(edited.find(row => row.id === 'coffee')).toMatchObject({ merchant: 'Corner Coffee', edit: { note: 'Morning meeting' } });
  for (const id of ['card-out', 'card-in']) {
    expect(edited.find(row => row.id === id)?.linkedTransferId).toBeUndefined();
  }
  const fresh = demoTransactions({});
  expect(fresh.find(row => row.id === 'coffee')?.merchant).toBe('Blue Bottle Coffee');
  expect(fresh.find(row => row.id === 'card-in')?.linkedTransferId).toBe('card-out');
});
