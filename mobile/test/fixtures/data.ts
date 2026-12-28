export const sampleMonth = { key: '2026-12', label: 'December 2026', start: '2026-12-01', end: '2026-12-31' } as const;

export const categories = {
  uncategorized: 'Uncategorized',
  income: 'Income',
  housing: 'Housing',
  utilities: 'Utilities',
  groceries: 'Groceries',
  dining: 'Dining',
  transportation: 'Transportation',
  shopping: 'Shopping',
  health: 'Health',
  entertainment: 'Entertainment',
  travel: 'Travel',
} as const;

export type Category = keyof typeof categories;
export type Cashflow = 'income' | 'expense' | 'transfer' | 'investment' | 'adjustment';
export type AccountGroup = 'Cash' | 'Credit' | 'Retirement' | 'Investments' | 'Other';

export type Account = {
  id: string;
  institution: string;
  name: string;
  group: AccountGroup;
  balance: number;
  asOf: string;
  health: 'Up to date' | 'Stale';
  history: readonly { date: string; balance: number }[];
  holdings?: readonly { symbol: string; name: string; quantity: string; value: number; costBasis?: number }[];
};

export const accounts: readonly Account[] = [
  {
    id: 'chase-checking', institution: 'Chase', name: 'Total Checking', group: 'Cash',
    balance: 845_320, asOf: '2026-12-16', health: 'Up to date',
    history: [
      { date: '2026-11-30', balance: 715_320 },
      { date: '2026-12-07', balance: 752_000 },
      { date: '2026-12-16', balance: 845_320 },
    ],
  },
  {
    id: 'chase-card', institution: 'Chase', name: 'Sapphire Preferred', group: 'Credit',
    balance: -124_860, asOf: '2026-12-16', health: 'Up to date',
    history: [
      { date: '2026-11-30', balance: -151_200 },
      { date: '2026-12-07', balance: -173_920 },
      { date: '2026-12-16', balance: -124_860 },
    ],
  },
  {
    id: 'fidelity-401k', institution: 'Fidelity', name: 'Workplace 401(k)', group: 'Retirement',
    balance: 4_873_520, asOf: '2026-12-16', health: 'Up to date',
    history: [
      { date: '2026-11-30', balance: 4_745_000 },
      { date: '2026-12-07', balance: 4_821_400 },
      { date: '2026-12-16', balance: 4_873_520 },
    ],
    holdings: [
      { symbol: 'FXAIX', name: 'Fidelity 500 Index Fund', quantity: '180.250', value: 3_965_500 },
      { symbol: 'FXNAX', name: 'Fidelity U.S. Bond Index Fund', quantity: '840.750', value: 908_020 },
    ],
  },
  {
    id: 'schwab-brokerage', institution: 'Charles Schwab', name: 'Individual Brokerage', group: 'Investments',
    balance: 2_482_100, asOf: '2026-12-15', health: 'Stale',
    history: [
      { date: '2026-11-30', balance: 2_371_500 },
      { date: '2026-12-07', balance: 2_415_000 },
      { date: '2026-12-15', balance: 2_482_100 },
    ],
    holdings: [
      { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF', quantity: '64.125', value: 2_042_100, costBasis: 1_778_500 },
      { symbol: 'VXUS', name: 'Vanguard Total International Stock ETF', quantity: '55', value: 398_000, costBasis: 371_200 },
      { symbol: 'USD', name: 'Cash', quantity: '420', value: 42_000 },
    ],
  },
];

export type Transaction = {
  id: string;
  accountId: string;
  date: string;
  merchant: string;
  amount: number;
  cashflow: Cashflow;
  category: Category;
  pending?: boolean;
  replaces?: string;
  refundFor?: string;
  transferCounterpartId?: string;
  description?: string;
  excludedFromBudget?: boolean;
  recurring?: boolean;
};

const checking = 'chase-checking';
const card = 'chase-card';
const brokerage = 'schwab-brokerage';

export const transactions: readonly Transaction[] = [
  { id: 'coffee', accountId: card, date: '2026-12-16', merchant: 'Blue Bottle Coffee', amount: -640, cashflow: 'expense', category: 'dining', pending: true },
  { id: 'market-posted', accountId: card, date: '2026-12-15', merchant: 'Trader Joe’s', amount: -8_325, cashflow: 'expense', category: 'groceries', replaces: 'market-pending' },
  { id: 'paycheck', accountId: checking, date: '2026-12-15', merchant: 'Sample Employer', amount: 405_000, cashflow: 'income', category: 'income', recurring: true, description: 'Payroll deposit' },
  { id: 'market-pending', accountId: card, date: '2026-12-14', merchant: 'Trader Joe’s', amount: -8_325, cashflow: 'expense', category: 'groceries', pending: true },
  { id: 'vti', accountId: brokerage, date: '2026-12-14', merchant: 'VTI purchase', amount: -31_850, cashflow: 'investment', category: 'uncategorized' },
  { id: 'fare', accountId: card, date: '2026-12-13', merchant: 'Clipper', amount: -2_500, cashflow: 'expense', category: 'transportation' },
  { id: 'brokerage-out', accountId: checking, date: '2026-12-12', merchant: 'Brokerage contribution', amount: -50_000, cashflow: 'transfer', category: 'uncategorized', transferCounterpartId: 'brokerage-in' },
  { id: 'brokerage-in', accountId: brokerage, date: '2026-12-12', merchant: 'Brokerage contribution', amount: 50_000, cashflow: 'transfer', category: 'uncategorized', transferCounterpartId: 'brokerage-out' },
  { id: 'refund', accountId: card, date: '2026-12-11', merchant: 'REI refund', amount: 3_500, cashflow: 'expense', category: 'shopping', refundFor: 'rei' },
  { id: 'dinner', accountId: card, date: '2026-12-10', merchant: 'State Bird Provisions', amount: -12_640, cashflow: 'expense', category: 'dining' },
  { id: 'card-out', accountId: checking, date: '2026-12-08', merchant: 'Chase credit card payment', amount: -65_000, cashflow: 'transfer', category: 'uncategorized', transferCounterpartId: 'card-in' },
  { id: 'card-in', accountId: card, date: '2026-12-08', merchant: 'Chase credit card payment', amount: 65_000, cashflow: 'transfer', category: 'uncategorized', transferCounterpartId: 'card-out' },
  { id: 'rei', accountId: card, date: '2026-12-07', merchant: 'REI', amount: -11_900, cashflow: 'expense', category: 'shopping' },
  { id: 'internet', accountId: checking, date: '2026-12-06', merchant: 'Sonic Internet', amount: -5_000, cashflow: 'expense', category: 'utilities', recurring: true },
  { id: 'concert', accountId: card, date: '2026-12-04', merchant: 'The Independent', amount: -6_800, cashflow: 'expense', category: 'entertainment' },
  { id: 'market', accountId: card, date: '2026-12-03', merchant: 'Whole Foods Market', amount: -12_860, cashflow: 'expense', category: 'groceries' },
  { id: 'rent', accountId: checking, date: '2026-12-01', merchant: 'December rent', amount: -175_000, cashflow: 'expense', category: 'housing', recurring: true },
  { id: 'prior-month', accountId: checking, date: '2026-11-30', merchant: 'Sample Employer', amount: 405_000, cashflow: 'income', category: 'income', recurring: true },
];

export const budgetLines = [
  { section: 'Fixed', category: 'housing', target: 175_000 },
  { section: 'Fixed', category: 'utilities', target: 14_000 },
  { section: 'Flexible', category: 'groceries', target: 45_000 },
  { section: 'Flexible', category: 'dining', target: 32_000 },
  { section: 'Flexible', category: 'transportation', target: 12_000 },
  { section: 'Flexible', category: 'shopping', target: 20_000 },
  { section: 'Flexible', category: 'entertainment', target: 15_000 },
  { section: 'Goals', category: 'travel', target: 30_000 },
] as const;

export const upcoming = [
  { id: 'paycheck', date: '2026-12-31' },
  { id: 'rent', date: '2027-01-01' },
  { id: 'internet', date: '2027-01-06' },
] as const;
