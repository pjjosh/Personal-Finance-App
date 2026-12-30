import AsyncStorage from '@react-native-async-storage/async-storage';
import tokens from '../src/theme/tokens.json';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { type Category, changeCategory, DuplicateCategory, getCategories } from '../src/repositories/categories';
import { getExpenseOptions } from '../src/repositories/reimbursements';
import { getDiagnostics } from '../src/repositories/sync';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { act, fireEvent, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';

import { deleteData, previewDeletion } from '../src/repositories/data-actions';
import { FinanceSession } from '../src/lib/cache/session';
import { getLinkState } from '../src/features/connect/link-service';
import { authCallbackUrl, supabase } from '../src/lib/supabase';
import { type BudgetMonth, getBudgetMonth, getBudgetActivity, changeBudget } from '../src/repositories/budgets';
import { getNetWorth, type BalanceReport } from '../src/repositories/net-worth';
import { getInsights, type Insights } from '../src/repositories/insights';
import { getConnectedAccounts } from '../src/repositories/connected-accounts';
import { getConnectedAccountDetail } from '../src/repositories/investments';
import type { Stream } from '../src/features/recurring/model';
import { getUpcoming, getStream, getStreams, getTransactionStream, changeRecurring } from '../src/repositories/recurring';
import { activityKey, allActivity } from '../src/repositories/activity';
import { type Entry, getActivity, getDetail, getRules, previewRule, saveLedger } from '../src/repositories/ledger';

jest.mock('@react-native-community/netinfo', () => require('@react-native-community/netinfo/jest/netinfo-mock'));
jest.mock('expo-sqlite', () => ({}));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null) }));
jest.mock('expo-local-authentication', () => ({ authenticateAsync: jest.fn() }));
jest.mock('expo-screen-capture', () => ({
  enableAppSwitcherProtectionAsync: async () => {}, disableAppSwitcherProtectionAsync: async () => {},
}));
jest.mock('../src/repositories/data-actions', () => ({ previewDeletion: jest.fn(), deleteData: jest.fn() }));
jest.mock('../src/repositories/reimbursements', () => ({ getExpenseOptions: jest.fn() }));
jest.mock('../src/repositories/sync', () => ({ getDiagnostics: jest.fn(async () => []) }));
jest.mock('../src/repositories/insights', () => ({
  ...jest.requireActual('../src/repositories/insights'), getInsights: jest.fn(),
}));

jest.mock('../src/repositories/recurring', () => ({
  getUpcoming: jest.fn(), getStream: jest.fn(), getStreams: jest.fn(), getTransactionStream: jest.fn(), changeRecurring: jest.fn(),
}));

jest.mock('../src/repositories/net-worth', () => ({
  ...jest.requireActual('../src/repositories/net-worth'), getNetWorth: jest.fn(),
}));

const report: BalanceReport = {
  currency: 'USD', accounts: 2, included: 2, total: '65000', assets: '72000', liabilities: '-7000',
  oldest: '2026-10-01T00:00:00Z', points: [
    { date: '2026-12-01', amount: '64000', included: 2, segment: 0 },
    { date: '2026-12-02', amount: '65000', included: 2, segment: 0 },
  ],
};

jest.mock('../src/repositories/budgets', () => ({
  ...jest.requireActual('../src/repositories/budgets'),
  getBudgetMonth: jest.fn(), getBudgetActivity: jest.fn(), changeBudget: jest.fn(),
}));

const december: BudgetMonth = {
  month: '2026-12-01', currency: 'USD', version: null, canCopy: false,
  income: '400000', posted: '0', pending: '1234', saved: '400000', rate: '10000',
  target: '0', committed: '1234', unallocated: '400000', progress: null,
  categories: [{ id: 'dining', key: 'dining', name: 'Dining', section: null, target: null,
    posted: '0', pending: '1234', remaining: null, progress: null, entries: 1 }],
};

jest.mock('../src/repositories/categories', () => ({
  ...jest.requireActual('../src/repositories/categories'), getCategories: jest.fn(), changeCategory: jest.fn(),
}));

jest.mock('../src/repositories/ledger', () => ({
  ...jest.requireActual('../src/repositories/ledger'),
  getActivity: jest.fn(), getDetail: jest.fn(), getRules: jest.fn(), previewRule: jest.fn(), saveLedger: jest.fn(),
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../src/features/connect/link-service', () => ({
  getLinkState: jest.fn(),
}));
jest.mock('../src/repositories/connected-accounts', () => ({
  ...jest.requireActual('../src/repositories/connected-accounts'),
  getConnectedAccounts: jest.fn(),
}));
jest.mock('../src/repositories/investments', () => ({
  ...jest.requireActual('../src/repositories/investments'),
  getConnectedAccountDetail: jest.fn(),
}));

jest.mock('../src/lib/supabase', () => ({
  authCallbackUrl: 'personalfinance://auth-callback',
  supabase: {
    auth: {
      getSession: jest.fn(),
      onAuthStateChange: jest.fn(),
      startAutoRefresh: jest.fn(),
      stopAutoRefresh: jest.fn(),
      signInWithOtp: jest.fn(),
      exchangeCodeForSession: jest.fn(),
      signOut: jest.fn(),
    },
  },
}));

const auth = supabase!.auth;
const session = {
  access_token: 'test-access-token',
  refresh_token: 'test-refresh-token',
  expires_in: 3600,
  token_type: 'bearer',
  user: { id: 'owner', email: 'signed-in@example.test', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' },
} satisfies Session;
let emitAuth: (event: AuthChangeEvent, session: Session | null) => void;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getDiagnostics).mockResolvedValue([]);
  // Isolate navigation requests from background prefetches. Session tests cover warming.
  jest.spyOn(FinanceSession.prototype, 'warm').mockResolvedValue(undefined);
  jest.mocked(getUpcoming).mockResolvedValue({ items: [], candidates: 0, more: false });
  jest.mocked(getTransactionStream).mockResolvedValue(null);
  jest.mocked(changeRecurring).mockResolvedValue(undefined);
  jest.mocked(getNetWorth).mockResolvedValue(report);
  jest.mocked(getBudgetMonth).mockResolvedValue(december);
  jest.mocked(getBudgetActivity).mockResolvedValue([connected]);
  jest.mocked(changeBudget).mockResolvedValue(undefined);
  jest.mocked(auth.getSession).mockResolvedValue({ data: { session }, error: null });
  jest.mocked(getLinkState).mockResolvedValue({ mode: 'sandbox', enabled: true, linked: false, busy: false, review: false, needsAttention: false });
  jest.mocked(getConnectedAccounts).mockResolvedValue([]);
  jest.mocked(getActivity).mockResolvedValue({ rows: [], count: 0 });
  jest.mocked(auth.onAuthStateChange).mockImplementation((callback) => {
    emitAuth = callback;
    return { data: { subscription: { id: 'test', callback, unsubscribe: jest.fn() } } };
  });
});

test('protects the Sandbox connect route when signed out', async () => {
  await renderRouter('./app', { initialUrl: '/connect' });
  await act(() => emitAuth('INITIAL_SESSION', null));
  expect(await screen.findByRole('header', { name: 'Welcome back' })).toBeVisible();
  expect(getLinkState).not.toHaveBeenCalled();
});

test('shows Mac instructions and reloads discovered accounts on return', async () => {
  jest.mocked(getConnectedAccounts).mockResolvedValueOnce([]).mockResolvedValue([
    { id: 'checking', type: 'depository', subtype: 'checking', name: 'Sandbox Checking', institution: 'First Platypus Bank', balanceMinor: '1234', currency: 'USD', asOf: null },
    { id: 'card', type: 'credit', subtype: null, name: 'Sandbox Credit Card', institution: 'First Platypus Bank', balanceMinor: '-4567', currency: 'USD', asOf: null },
  ]);

  await renderRouter('./app', { initialUrl: '/accounts' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();
  expect(await screen.findByText('No Sandbox accounts connected.')).toBeVisible();
  await user.press(screen.getByText('Connect Sandbox institution'));
  expect(await screen.findByText('node scripts/link.mjs connect')).toBeVisible();
  await user.press(screen.getByRole('button', { name: 'Return to Accounts' }));

  expect(await screen.findByText('Sandbox Checking')).toBeVisible();
  expect(screen.getByText('Sandbox Credit Card')).toBeVisible();
  expect(screen.getByText('$45.67')).toBeVisible();
  expect(screen.queryByText('Sample net worth')).toBeNull();
  expect(await screen.findByText('Sandbox net worth')).toBeVisible();
});

test.each(['light', 'dark'] as const)('opens Home and switches all five tabs in %s mode', async mode => {
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce(mode);
  await renderRouter('./app');
  expect(screen.getByLabelText('Restoring session')).toBeVisible();
  expect(screen.queryByTestId('tab-index')).toBeNull();
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();

  expect(screen).toHavePathname('/');
  expect(screen.getByRole('header', { name: 'Overview' })).toBeVisible();

  const destinations = [
    { tab: 'transactions', path: '/transactions', heading: 'Activity' },
    { tab: 'budget', path: '/budget', heading: 'Budget' },
    { tab: 'accounts', path: '/accounts', heading: 'Accounts' },
    { tab: 'settings', path: '/settings', heading: 'Settings' },
    { tab: 'index', path: '/', heading: 'Overview' },
  ];

  for (const { tab, path, heading } of destinations) {
    await user.press(screen.getByTestId(`tab-${tab}`));
    expect(screen).toHavePathname(path);
    expect(screen.getByRole('header', { name: heading })).toBeVisible();
    expect(screen.getByRole('header', { name: heading })).toHaveStyle({ color: tokens[mode].text });
  }
});

test('redirects a signed-out deep link to sign-in and requests a link for an existing user', async () => {
  jest.mocked(auth.signInWithOtp).mockResolvedValue({ data: { session: null, user: null }, error: null });
  await renderRouter('./app', { initialUrl: '/transactions' });
  await act(() => emitAuth('INITIAL_SESSION', null));

  expect(await screen.findByRole('header', { name: 'Welcome back' })).toBeVisible();
  expect(screen).toHavePathname('/sign-in');
  expect(screen.queryByTestId('tab-index')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Email address'), ' owner@example.test ');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Send sign-in link' }));

  expect(auth.signInWithOtp).toHaveBeenCalledWith({
    email: 'owner@example.test',
    options: { emailRedirectTo: authCallbackUrl, shouldCreateUser: false },
  });
  expect(await screen.findByText('Open the sign-in link on this device.')).toBeVisible();
  jest.mocked(auth.signInWithOtp).mockRejectedValueOnce(new Error('private provider detail'));
  await fireEvent.press(screen.getByText('Resend sign-in link'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not send a sign-in link. Check the email address and try again.');
  expect(screen.queryByText(/private provider detail/)).toBeNull();
  expect(screen.queryByTestId('tab-index')).toBeNull();
});

test('exchanges the callback code, opens the tabs, and signs out', async () => {
  jest.mocked(auth.exchangeCodeForSession).mockImplementation(async () => {
    emitAuth('SIGNED_IN', session);
    return { data: { session, user: session.user, redirectType: null }, error: null };
  });
  jest.mocked(auth.signOut).mockImplementation(async () => {
    emitAuth('SIGNED_OUT', null);
    return { error: null };
  });
  await renderRouter('./app', { initialUrl: '/auth-callback?code=auth-code&sb_flow_id=flow-id' });
  await act(() => emitAuth('INITIAL_SESSION', null));

  expect(await screen.findByRole('header', { name: 'Overview' })).toBeVisible();
  expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('auth-code', { flowId: 'flow-id' });
  expect(screen).toHavePathname('/');

  const user = userEvent.setup();
  await user.press(screen.getByTestId('tab-settings'));
  await user.press(screen.getByRole('button', { name: 'Sign out' }));
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(await screen.findByRole('header', { name: 'Welcome back' })).toBeVisible();
  expect(screen.queryByTestId('tab-index')).toBeNull();
});

test('offers a way back to sign-in when a callback is expired', async () => {
  await renderRouter('./app', { initialUrl: '/auth-callback?error=access_denied&error_code=otp_expired' });
  await act(() => emitAuth('INITIAL_SESSION', null));

  expect(await screen.findByRole('header', { name: 'Sign-in link unavailable' })).toBeVisible();
  expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getByText('Back to sign in'));
  expect(await screen.findByRole('header', { name: 'Welcome back' })).toBeVisible();
});

test('pages the ledger and resets to the first page when filters change', async () => {
  const rows = Array.from({ length: 25 }, (_, n) => ({ ...connected, id: String(n), merchant: 'Shop ' + n }));
  jest.mocked(getConnectedAccounts).mockResolvedValue([{
    id: 'card', type: 'credit', subtype: null, name: 'Connected card', institution: 'Local Bank',
    balanceMinor: null, currency: 'USD', asOf: null,
  }]);
  jest.mocked(getActivity).mockImplementation(async (_mode, _signal, key) => {
    if (key[2]) return { rows: [{ ...connected, review: true }], count: 1 };
    if (key[4]) return { rows: [], count: 0 };
    return { rows: key[1] ? [connected] : rows, count: 26 };
  });
  await renderRouter('./app', { initialUrl: '/transactions' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();
  expect(await screen.findByText('1–25 of 26 transactions')).toBeVisible();
  await user.press(screen.getByText('Older transactions'));
  expect(await screen.findByText('26–26 of 26 transactions')).toBeVisible();
  expect(getActivity).toHaveBeenCalledWith('sandbox', expect.anything(), activityKey(1));
  expect(await screen.findByRole('button', { name: 'Needs review · 1' })).toBeVisible();
  expect(getActivity).toHaveBeenCalledWith('sandbox', expect.anything(), activityKey(0, { ...allActivity, review: true }));
  await user.press(screen.getByRole('button', { name: 'Show filters' }));
  await user.press(screen.getByRole('button', { name: 'Account, All accounts' }));
  await user.press(screen.getByRole('button', { name: 'Connected card' }));
  await user.press(screen.getByRole('button', { name: 'Cancel filters' }));
  expect(screen.getByText('26–26 of 26 transactions')).toBeVisible();
  await user.press(screen.getByRole('button', { name: 'Show filters' }));
  await user.press(screen.getByRole('button', { name: 'Account, All accounts' }));
  await user.press(screen.getByRole('button', { name: 'Connected card' }));
  await user.press(screen.getByRole('button', { name: 'Category, All categories' }));
  await user.press(screen.getByRole('button', { name: 'Dining' }));
  await user.press(screen.getByRole('button', { name: 'Pending' }));
  await user.press(screen.getByRole('button', { name: 'Hide transfers' }));
  await user.press(screen.getByRole('button', { name: 'Budget spending' }));
  await fireEvent.changeText(screen.getByLabelText('From date'), '2026-02-30');
  expect(screen.getByRole('alert')).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('From date'), '2026-12-16');
  await fireEvent.changeText(screen.getByLabelText('Through date'), '2026-12-15');
  expect(screen.getByRole('alert')).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('Through date'), '2026-12-16');
  await fireEvent.changeText(screen.getByLabelText('Filter by merchant'), '  SHOP  ');
  await user.press(screen.getByText('Show transactions'));
  expect(screen.queryByText('Newer transactions')).toBeNull();
  expect(await screen.findByText('No transactions match your filters.')).toBeVisible();
  expect(getActivity).toHaveBeenLastCalledWith('sandbox', expect.anything(), activityKey(0, {
    ...allActivity, account: 'card', category: 'dining', status: 'pending', merchant: 'shop', transfers: 'exclude',
    from: '2026-12-16', to: '2026-12-16', budgetCurrency: 'USD',
  }));
  await user.press(screen.getByText('Clear filters'));
  expect(await screen.findByText('1–25 of 26 transactions')).toBeVisible();
  expect(getActivity).toHaveBeenCalledWith('sandbox', expect.anything(), activityKey(0));
});

test('Home previews five real rows and links to the same transaction and full ledger', async () => {
  jest.mocked(getLinkState).mockResolvedValue({ mode: 'production', enabled: false, linked: true, busy: false, review: false, needsAttention: false });
  const rows = [connected, { ...connected, id: 'refund', amount: '200', merchant: 'Return', pending: false },
    { ...connected, id: 'payment', merchant: 'Payment', flow: 'transfer', cashflow_source: 'card_payment', pending: false },
    ...['four', 'five', 'six'].map(id => ({ ...connected, id, merchant: id }))];
  jest.mocked(getActivity).mockResolvedValue({ rows, count: rows.length });
  jest.mocked(getDetail).mockResolvedValue({ entry: { ...connected, pending: false }, related: [], options });
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();
  expect(await screen.findByText('five')).toBeVisible();
  expect(screen.queryByText('six')).toBeNull();
  expect(screen.queryByText(/sample|\bChase\b|Blue Bottle/i)).toBeNull();
  expect(screen.getByRole('link', { name: /Return, .*Refund.*\$2.00/ })).toBeVisible();
  expect(screen.getByRole('link', { name: /Payment, .*Card payment/ })).toBeVisible();
  await user.press(screen.getByText('Linked purchase'));
  expect(screen).toHavePathname('/connected-transaction/live-1');
  expect(await screen.findByText('Remember this payment')).toBeVisible();
  await act(() => router.back());
  await user.press(await screen.findByText('View all'));
  expect(screen).toHavePathname('/transactions');
  expect(await screen.findByText('six')).toBeVisible();
  expect(getActivity).toHaveBeenLastCalledWith('production', expect.anything(), activityKey(0));
});

test('empty Home, Accounts, Transactions and Settings use only the signed-in account', async () => {
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();
  expect(await screen.findByText('No transactions yet.')).toBeVisible();
  expect(screen.queryByText(/sample|Blue Bottle/i)).toBeNull();
  await user.press(screen.getByTestId('tab-accounts'));
  expect(await screen.findByText('No Sandbox accounts connected.')).toBeVisible();
  expect(screen.queryByText(/sample|Sapphire Preferred|Individual Brokerage/i)).toBeNull();
  await user.press(screen.getByTestId('tab-transactions'));
  expect(await screen.findByText('No transactions yet.')).toBeVisible();
  expect(screen.queryByText(/sample|Blue Bottle/i)).toBeNull();
  await user.press(screen.getByTestId('tab-settings'));
  expect(screen.getByText(session.user.email)).toBeVisible();
  expect(screen.queryByText(/sample/i)).toBeNull();
  expect(screen.getByText('Clear local cache')).toBeVisible();
  expect(screen.getByText('Export data')).toBeVisible();
  expect(screen.getByText('Delete financial data')).toBeVisible();
});

test('shows production balances and opens the Transactions tab', async () => {
  jest.mocked(getLinkState).mockResolvedValue({ mode: 'production', enabled: false, linked: true, busy: false, review: false, needsAttention: false });
  jest.mocked(getConnectedAccounts).mockResolvedValue([{
    id: 'real', type: 'credit', subtype: null, name: 'Connected card', institution: 'Chase', asOf: '2026-12-19T12:00:00Z',
    balanceMinor: '-5678', currency: 'USD',
  }]);
  jest.mocked(getActivity).mockResolvedValue({ rows: [connected], count: 1 });
  await renderRouter('./app', { initialUrl: '/accounts' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Connected card')).toBeVisible();
  expect(screen.getByText('$56.78')).toBeVisible();
  expect(screen.getByText(`Chase · Amount owed · As of ${new Date("2026-12-19T12:00:00Z").toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}`)).toBeVisible();
  expect(screen.queryByText('Connect Chase')).toBeNull();
  expect(screen.queryByText('Sandbox connections')).toBeNull();
  await userEvent.setup().press(screen.getByText('View transactions'));
  expect(await screen.findByText('Linked purchase')).toBeVisible();
  expect(screen.getByText('-$12.34')).toBeVisible();
  expect(screen.getByText('Pending')).toBeVisible();
  expect(screen.getByRole('link', { name: /^Linked purchase,/ })).toBeVisible();
  expect(getActivity).toHaveBeenCalledWith('production', expect.anything(), activityKey(0));
});

test('offers repair for an existing Chase Item with new connections disabled', async () => {
  jest.mocked(getLinkState).mockResolvedValue({
    mode: 'production', enabled: false, linked: true, busy: false, review: false, needsAttention: true,
  });
  await renderRouter('./app', { initialUrl: '/accounts' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await userEvent.setup().press(await screen.findByText('Renew access on Mac'));
  expect(await screen.findByText('node scripts/link.mjs reauth')).toBeVisible();
  expect(screen.queryByText('node scripts/link.mjs connect')).toBeNull();
});

const connected: Entry = {
  id: 'live-1', account: 'Connected card', account_id: 'card', date: '2026-12-19', merchant: 'Linked purchase',
  amount: '-1234', currency: 'USD', pending: true, excluded_from_budget: false, original_merchant: 'Linked purchase', override: null,
  note: null, description: 'Cafe', flow: 'expense', category: 'Dining', category_id: 'dining',
  category_source: 'provider', cashflow_source: 'provider', transfer_group_id: null, transfer_conflict: false,
  updated_at: '2026-12-19T12:00:00Z', review: false,
};
const options = [{ value: 'dining', label: 'Dining' }, { value: 'groceries', label: 'Groceries' }];

test('connected edits keep drafts on failure and reload saved owner data', async () => {
  const user = userEvent.setup();
  jest.mocked(getActivity).mockResolvedValue({ rows: [connected], count: 1 });
  jest.mocked(getDetail).mockResolvedValue({ entry: connected, related: [], options });
  jest.mocked(saveLedger).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/transactions' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await user.press(await screen.findByRole('link', { name: /^Linked purchase,/ }));
  await fireEvent.press(await screen.findByText('Edit transaction'));
  await fireEvent.changeText(await screen.findByLabelText('Note'), 'Saved note');
  await fireEvent(screen.getByLabelText('Exclude from budget and savings'), 'valueChange', true);
  await user.press(screen.getByRole('button', { name: 'Groceries' }));
  await user.press(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByDisplayValue('Saved note')).toBeVisible();
  jest.mocked(getDetail).mockResolvedValue({
    entry: { ...connected, updated_at: 'later', note: 'Saved note', category_source: 'manual', category: 'Groceries', category_id: 'groceries' },
    related: [], options,
  });
  await user.press(screen.getByRole('button', { name: 'Save changes' }));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'edit', connected,
    { category: 'groceries', flow: 'auto', merchant: '', note: 'Saved note', excluded: true });
  expect(await screen.findByText('Expense · Groceries')).toBeVisible();
  expect(screen.getByText('Saved note')).toBeVisible();
});

test('creates an ordered category rule from the original merchant', async () => {
  jest.mocked(getRules).mockResolvedValue({ options, rules: [], accounts: [], source: connected });
  await renderRouter('./app', { initialUrl: '/category-rules?source=live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByDisplayValue('Linked purchase')).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('Priority'), '5');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Save rule' }));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'save_rule', null, {
    account: null, term: 'Linked purchase', priority: 5, category: 'dining', active: true, kind: 'merchant_exact',
    history: false, direction: 'outgoing', channel: null, amount: null, currency: null, flow: null,
  });
  expect(await screen.findByText('Rules updated.')).toBeVisible();
});

test('reviews a posted transfer suggestion and protects a dirty draft', async () => {
  const user = userEvent.setup();
  const entry = { ...connected, pending: false, review: true, flow: 'adjustment', cashflow_source: 'possible_transfer' };
  const other = { ...entry, id: 'other', account: 'Checking', merchant: 'Matching entry', amount: '1234' };
  jest.mocked(getActivity).mockResolvedValue({ rows: [entry], count: 1 });
  jest.mocked(getDetail).mockResolvedValue({ entry, related: [other], options });
  jest.mocked(saveLedger).mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/transactions' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await user.press(await screen.findByRole('button', { name: /^Needs review/ }));
  expect(getActivity).toHaveBeenCalledWith('sandbox', expect.anything(), activityKey(0, { ...allActivity, review: true }));
  await user.press(await screen.findByRole('link', { name: /^Linked purchase,/ }));
  await fireEvent.press(await screen.findByText('Edit transaction'));
  await fireEvent.changeText(await screen.findByLabelText('Note'), 'Draft');
  expect(screen.getByRole('button', { name: 'Confirm transfer' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Note'), '');
  jest.mocked(getDetail).mockResolvedValue({
    entry: { ...entry, updated_at: 'after', transfer_group_id: entry.id, flow: 'transfer', cashflow_source: 'manual' },
    related: [other], options,
  });
  await user.press(screen.getByRole('button', { name: 'Confirm transfer' }));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'confirm', entry, { other: other.id, otherVersion: other.updated_at });
  expect(await screen.findByText('Linked transfer')).toBeVisible();
});

test('connected budget opens contributing rows, then refreshes after a transaction edit', async () => {
  const user = userEvent.setup();
  jest.mocked(getDetail).mockResolvedValue({ entry: connected, related: [], options });
  jest.mocked(saveLedger).mockResolvedValue(undefined);
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('$12.34 committed')).toBeVisible();
  await user.press(screen.getByTestId('tab-budget'));
  await user.press(await screen.findByText('Dining'));
  expect(await screen.findByText('Linked purchase')).toBeVisible();
  expect(getBudgetActivity).toHaveBeenCalledWith('sandbox', expect.anything(), '2026-12-01', '2027-01-01', 'USD', 'dining', 0);
  await user.press(screen.getByText('Linked purchase'));
  await fireEvent.press(await screen.findByText('Edit transaction'));
  await fireEvent(await screen.findByLabelText('Exclude from budget and savings'), 'valueChange', true);
  await user.press(screen.getByText('Save changes'));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'edit', connected, expect.objectContaining({ excluded: true }));
  jest.mocked(getBudgetActivity).mockResolvedValue([]);
  jest.mocked(getBudgetMonth).mockResolvedValue({
    ...december, pending: '0', committed: '0', categories: [{ ...december.categories[0], pending: '0', entries: 0 }],
  });
  await act(() => router.back());
  expect(await screen.findByText('No contributing transactions on this page.')).toBeVisible();
  await act(() => router.back());
  expect(await screen.findByText('$0.00 committed')).toBeVisible();
  expect(screen.queryByText('Dining')).toBeNull();
});

test('creates exact targets, retains failed drafts, edits and confirms deletion', async () => {
  const user = userEvent.setup();
  await renderRouter('./app', { initialUrl: '/budget' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await user.press(await screen.findByText('Create budget'));
  await user.press(screen.getByText('Add Dining'));
  await user.press(screen.getByText('Fixed'));
  await fireEvent.changeText(screen.getByLabelText('Dining target'), '30.001');
  await user.press(screen.getByText('Save budget'));
  expect(changeBudget).not.toHaveBeenCalled();
  expect(screen.getByText('Check target amounts')).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('Dining target'), '90071992547409.93');
  expect(screen.getByText('$90,071,992,547,409.93')).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('Dining target'), '30.01');
  expect(screen.getByText('$30.01')).toBeVisible();
  jest.mocked(changeBudget).mockRejectedValueOnce(new Error('offline'));
  await user.press(screen.getByText('Save budget'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByDisplayValue('30.01')).toBeVisible();
  const saved: BudgetMonth = { ...december, version: 'version', target: '3001', unallocated: '396999',
    categories: [{ ...december.categories[0], target: '3001', remaining: '1767', section: 'Fixed' }] };
  jest.mocked(getBudgetMonth).mockResolvedValue(saved);
  await user.press(screen.getByText('Save budget'));
  expect(changeBudget).toHaveBeenCalledWith('sandbox', december, 'save_budget',
    [{ category: 'dining', section: 'Fixed', target: '3001' }]);
  expect(await screen.findByText('$17.67 remaining · $12.34 pending')).toBeVisible();
  await user.press(screen.getByText('Edit budget'));
  expect(screen.getByDisplayValue('30.01')).toBeVisible();
  await user.press(screen.getByText('Delete budget'));
  jest.mocked(getBudgetMonth).mockResolvedValue(december);
  await user.press(screen.getByText('Confirm deletion'));
  expect(changeBudget).toHaveBeenCalledWith('sandbox', saved, 'delete_budget', undefined);
  expect(await screen.findByText('Create budget')).toBeVisible();
});

test('switches calendar months and copies targets only when requested', async () => {
  const user = userEvent.setup();
  await renderRouter('./app', { initialUrl: '/budget' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  const next = { ...december, month: '2027-01-01', canCopy: true };
  await screen.findByText('December 2026');
  jest.mocked(getBudgetMonth).mockResolvedValue(next);
  await user.press(screen.getByRole('button', { name: 'Next month' }));
  expect(await screen.findByText('January 2027')).toBeVisible();
  expect(getBudgetMonth).toHaveBeenCalledWith('sandbox', expect.anything(), '2027-01-01');
  expect(changeBudget).not.toHaveBeenCalled();
  await user.press(screen.getByText('Copy previous month'));
  expect(changeBudget).toHaveBeenCalledWith('sandbox', next, 'copy_previous_month', undefined);
});

test('failed month changes do not expose the previous plan and can be retried', async () => {
  const user = userEvent.setup();
  await renderRouter('./app', { initialUrl: '/budget' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await screen.findByText('December 2026');
  jest.mocked(getBudgetMonth).mockRejectedValueOnce(new Error('offline'));
  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('Create budget')).toBeNull();
  jest.mocked(getBudgetMonth).mockResolvedValueOnce({ ...december, month: '2026-11-01' });
  await user.press(screen.getByText('Retry'));
  expect(await screen.findByText('November 2026')).toBeVisible();
  await user.press(screen.getByText('This month'));
  expect(await screen.findByText('December 2026')).toBeVisible();
});

test('pages connected category activity with the selected month and currency', async () => {
  const rows = Array.from({ length: 26 }, (_, index) => ({ ...connected, id: String(index), merchant: 'Cafe ' + index }));
  jest.mocked(getBudgetActivity).mockResolvedValueOnce(rows).mockResolvedValueOnce(rows.slice(25));
  await renderRouter('./app', { initialUrl: '/budget-category/dining?month=2026-12-01' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Cafe 24')).toBeVisible();
  expect(screen.queryByText('Cafe 25')).toBeNull();
  await userEvent.setup().press(screen.getByText('Older transactions'));
  expect(await screen.findByText('Cafe 25')).toBeVisible();
  expect(getBudgetActivity).toHaveBeenLastCalledWith('sandbox', expect.anything(), '2026-12-01', '2027-01-01', 'USD', 'dining', 1);
});

test('connected retirement holdings and paginated investment activity', async () => {
  const status = { account_id: 'live-fund', health: 'needs_attention' as const,
    holdings_at: '2026-12-21T12:00:00Z', activity_at: '2026-12-21T12:00:00Z' };
  const account = { id: status.account_id, type: 'investment', subtype: '401k', name: 'Connected 401k',
    institution: 'Fidelity', currency: 'USD', balanceMinor: '12345', asOf: null, investment: status };
  const securities = { name: 'Index portfolio', ticker_symbol: null, is_cash_equivalent: false };
  const holdings = [{ id: 'p', quantity: '0.123456789012345678', currency_code: 'USD', institution_value_minor: '12345',
    cost_basis_minor: null, price_as_of: null, securities }];
  const activity = Array.from({ length: 26 }, (_, i) => ({ id: String(i), transaction_date: '2026-12-15',
    quantity: '0.002', price: '500.005', fees_minor: '1',
    description: 'Trade ' + i, activity_type: 'buy', amount_minor: '-100', currency_code: 'USD', securities }));
  jest.mocked(getConnectedAccounts).mockResolvedValue([account]);
  jest.mocked(getConnectedAccountDetail).mockResolvedValueOnce({ account, status, holdings, activity })
    .mockResolvedValue({ account, status, holdings, activity: activity.slice(25) });
  await renderRouter('./app', { initialUrl: '/accounts' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();
  await user.press(await screen.findByText('Connected 401k'));
  expect(await screen.findByText('0.123456789012345678 units')).toBeVisible();
  expect(screen.getByText('Fidelity · Retirement')).toBeVisible();
  expect(screen.getByText('View renewal instructions')).toBeVisible();
  expect(screen.queryByText(/Cost basis/)).toBeNull();
  expect(screen.getByText('Balance history')).toBeVisible();
  expect(getNetWorth).toHaveBeenCalledWith('sandbox', expect.anything(), '1M', account.id);
  expect(screen.getByText(/Trade 0 · 0.002 units · Unit price 500.005 USD · Fees \$0.01/)).toBeVisible();
  expect(screen.queryByText(/Trade 25/)).toBeNull();
  await user.press(screen.getByText('Older activity'));
  expect(await screen.findByText(/Trade 25/)).toBeVisible();
  expect(getConnectedAccountDetail).toHaveBeenLastCalledWith('sandbox', expect.anything(), account.id, 1);
});

test('signed out users cannot open connected investment data', async () => {
  await renderRouter('./app', { initialUrl: '/connected-account/unknown' });
  await act(() => emitAuth('INITIAL_SESSION', null));
  expect(await screen.findByRole('header', { name: 'Welcome back' })).toBeVisible();
  expect(getConnectedAccountDetail).not.toHaveBeenCalled();
});

test('brokerage detail retains cash and cost basis while a retry fails', async () => {
  const status = { account_id: 'brokerage', health: 'stale' as const,
    holdings_at: '2026-12-01T12:00:00Z', activity_at: null };
  const account = { id: status.account_id, type: 'investment', subtype: 'brokerage', name: 'Individual account',
    institution: 'Charles Schwab', currency: 'USD', balanceMinor: '9007199254740993', asOf: null, investment: status };
  const holdings = [
    { id: 'cash', quantity: '45', currency_code: 'USD', institution_value_minor: '4500', cost_basis_minor: null,
      price_as_of: null, securities: { name: null, ticker_symbol: null, is_cash_equivalent: true } },
    { id: 'fund', quantity: '12.75', currency_code: 'USD', institution_value_minor: '70000', cost_basis_minor: '41900',
      price_as_of: null, securities: { name: 'Fund', ticker_symbol: 'FND', is_cash_equivalent: false } },
  ];
  jest.mocked(getConnectedAccountDetail).mockResolvedValueOnce({ account, status, holdings, activity: [] })
    .mockRejectedValueOnce(new Error('unavailable'));
  await renderRouter('./app', { initialUrl: '/connected-account/brokerage' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Charles Schwab · Investments')).toBeVisible();
  expect(screen.getByText('Holdings may be stale')).toBeVisible();
  expect(screen.getByText('$90,071,992,547,409.93')).toBeVisible();
  expect(screen.getByText('Cash')).toBeVisible();
  expect(screen.queryByText('45 units')).toBeNull();
  await userEvent.setup().press(screen.getByText('Reload account'));
  expect(await screen.findByText('Could not refresh this account.')).toBeVisible();
  expect(screen.getByText('FND · 12.75 units · Cost basis $419.00')).toBeVisible();
});

test('shows connected net worth independently of budget and selects a history range', async () => {
  jest.mocked(getBudgetMonth).mockRejectedValueOnce(new Error('unavailable'));
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Sandbox net worth')).toBeVisible();
  expect(screen.getByText('+$10.00 · 1M')).toBeVisible();
  expect(screen.getByText(/Could not refresh this month/)).toBeVisible();
  const chart = screen.getByRole('adjustable', { name: 'Balance by date' });
  await fireEvent(chart, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
  expect(screen.getByText('Dec 1, 2026 · $640.00')).toBeVisible();
  jest.mocked(getNetWorth).mockResolvedValueOnce({ ...report, points: report.points.slice(0, 1) });
  await userEvent.setup().press(screen.getByText('1Y'));
  expect(await screen.findByText(/First snapshot on/)).toBeVisible();
  expect(getNetWorth).toHaveBeenLastCalledWith('sandbox', expect.anything(), '1Y', undefined);
});

test('handles balance errors, incomplete coverage and empty history', async () => {
  jest.mocked(getNetWorth).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...report, included: 1, oldest: null, points: [] });
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Create budget')).toBeVisible();
  await userEvent.setup().press(await screen.findByText('Retry balance history'));
  expect(await screen.findByText(/Partial total · 1 of 2/)).toBeVisible();
  expect(screen.getByText('Some balance dates are unknown.')).toBeVisible();
  expect(screen.getByText('No balance history in this period.')).toBeVisible();
});

test.each(['credit', 'depository'])('opens connected %s history without investment sections', async type => {
  const account = { id: 'acct', type, subtype: null, name: 'Everyday', institution: 'Example',
    currency: 'USD', balanceMinor: '-5678', asOf: '2020-01-01T00:00:00Z' };
  jest.mocked(getConnectedAccounts).mockResolvedValue([account]);
  jest.mocked(getConnectedAccountDetail).mockResolvedValue({ account, status: null, holdings: [], activity: [] });
  await renderRouter('./app', { initialUrl: '/accounts' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Assets')).toBeVisible();
  expect(screen.getByText('Liabilities')).toBeVisible();
  await userEvent.setup().press(await screen.findByText('Everyday'));
  expect(await screen.findByText('Balance history')).toBeVisible();
  expect(await screen.findByText('Balance may be stale.')).toBeVisible();
  expect(screen.queryByText('Holdings')).toBeNull();
  expect(getNetWorth).toHaveBeenLastCalledWith('sandbox', expect.anything(), '1M', account.id);
  expect(await screen.findByText('No recent transactions for this account.')).toBeVisible();
  expect(getActivity).toHaveBeenLastCalledWith('sandbox', expect.anything(), activityKey(0, { ...allActivity, account: account.id }));
  expect(screen.getByText(type === 'credit' ? '$56.78' : '-$56.78')).toBeVisible();
  await userEvent.setup().press(screen.getByText('View account transactions'));
  expect(await screen.findByText('No transactions match your filters.')).toBeVisible();
  expect(getActivity).toHaveBeenLastCalledWith('sandbox', expect.anything(), activityKey(0, { ...allActivity, account: account.id }));
});

test('shows no balance or chart before a connected account is visible', async () => {
  jest.mocked(getNetWorth).mockResolvedValueOnce({
    accounts: 0, included: 0, assets: null, liabilities: null, total: null, oldest: null, currency: 'USD', points: [],
  });
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('No visible connected accounts.')).toBeVisible();
  expect(screen.queryByRole('adjustable')).toBeNull();
  expect(screen.queryByText('Sample net worth')).toBeNull();
});

const suggestion: Stream = {
  id: 'schedule', name: 'Internet plan', account: 'Checking', amount: '-5900', currency: 'USD', flow: 'expense',
  name_override: null, detected_name: 'Internet plan', frequency: 'monthly', frequency_override: null,
  detected_frequency: 'monthly', occurrence_count: 3, last_observed_date: '2026-12-13', next_expected_date: '2027-01-13',
  today: '2026-12-30', updated_at: '2026-12-13T12:00:00Z', status: 'candidate',
};

test('opens upcoming suggestions, confirms a stream, edits its schedule and excludes an occurrence', async () => {
  const user = userEvent.setup();
  const entries = [{ ...connected, pending: false, is_excluded: false }];
  jest.mocked(getUpcoming).mockResolvedValue({
    candidates: 1, more: false, items: [{ ...suggestion, id: 'other', name: 'Pay deposit', pending: true,
      amount: '9007199254740993', due: '2027-01-01', flow: 'income' }],
  });
  jest.mocked(getStreams).mockResolvedValue({ items: [suggestion], more: false });
  const confirmed = { ...suggestion, status: 'confirmed' as const, updated_at: '2026-12-13T12:10:00Z' };
  jest.mocked(getStream).mockResolvedValueOnce({ stream: suggestion, entries, more: false })
    .mockResolvedValue({ stream: confirmed, entries, more: false });
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Pay deposit')).toBeVisible();
  expect(screen.getByText('$90,071,992,547,409.93')).toBeVisible();
  await user.press(screen.getByText('Review recurring suggestions (1)'));
  await user.press(await screen.findByText('Internet plan'));
  await user.press(await screen.findByRole('button', { name: 'Confirm recurring' }));
  expect(changeRecurring).toHaveBeenCalledWith('sandbox', suggestion, { action: 'confirm' });
  expect(await screen.findByText('Checking · Confirmed')).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('Stream name'), 'Broadband');
  await user.press(screen.getByText('Quarterly'));
  await user.press(screen.getByText('Save schedule'));
  expect(changeRecurring).toHaveBeenCalledWith('sandbox', confirmed,
    { action: 'edit', data: { name: 'Broadband', frequency: 'quarterly' } });
  await user.press(await screen.findByText('Exclude from schedule'));
  expect(changeRecurring).toHaveBeenCalledWith('sandbox', confirmed,
    { action: 'exclude_transaction', data: { transaction: connected.id } });
  await user.press(screen.getByText('Dismiss stream'));
  expect(changeRecurring).toHaveBeenCalledWith('sandbox', confirmed, { action: 'dismiss' });
  expect(saveLedger).not.toHaveBeenCalled();
});

test('manual recurring creation refreshes a posted transaction without saving ledger edits', async () => {
  const user = userEvent.setup();
  const entry = { ...connected, pending: false };
  jest.mocked(getDetail).mockResolvedValue({ entry, related: [], options });
  jest.mocked(getTransactionStream).mockResolvedValueOnce({ stream_id: null, status: null, is_excluded: null })
    .mockResolvedValue({ stream_id: suggestion.id, status: 'confirmed', is_excluded: false });
  await renderRouter('./app', { initialUrl: '/connected-transaction/live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await user.press(await screen.findByText('Set up recurring activity'));
  await user.press(screen.getByText('Every two weeks'));
  await user.press(screen.getByText('Confirm schedule'));
  expect(changeRecurring).toHaveBeenCalledWith('sandbox', entry,
    { action: 'create_from_transaction', data: { frequency: 'biweekly' } });
  expect(await screen.findByText('Open recurring stream')).toBeVisible();
  expect(saveLedger).not.toHaveBeenCalled();
});

test('recurring overview recovers independently of the connected budget', async () => {
  jest.mocked(getUpcoming).mockRejectedValueOnce(new Error('unavailable'));
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  await userEvent.setup().press(await screen.findByText('Retry forecast'));
  expect(await screen.findByText('No confirmed activity expected in the next 30 days.')).toBeVisible();
});

test('recurring detail requires sign-in', async () => {
  await renderRouter('./app', { initialUrl: '/recurring-stream/private' });
  await act(() => emitAuth('INITIAL_SESSION', null));
  expect(await screen.findByRole('header', { name: 'Welcome back' })).toBeVisible();
  expect(getStream).not.toHaveBeenCalled();
});

test('renders a saved budget before link status returns, blocks offline edits and refreshes after reconnection', async () => {
  const saved = jest.spyOn(FinanceSession.prototype, 'cached').mockResolvedValue({
    state: { mode: 'sandbox', enabled: false, linked: false, busy: false, review: false, needsAttention: false },
    fetchedAt: 123456, data: december,
  });
  jest.mocked(getLinkState).mockImplementationOnce(() => new Promise(() => {}));
  await renderRouter('./app', { initialUrl: '/budget' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('December 2026')).toBeVisible();
  expect(screen.getByText(/Saved on this device/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Create budget' })).toBeDisabled();
  const notify = jest.mocked(NetInfo.addEventListener).mock.calls[0][0];
  await act(() => notify({ isConnected: false } as NetInfoState));
  expect(await screen.findByText(/Offline · Saved data/)).toBeVisible();
  expect(getBudgetMonth).not.toHaveBeenCalled();
  expect(changeBudget).not.toHaveBeenCalled();
  jest.mocked(getBudgetMonth).mockResolvedValue({ ...december, version: 'updated' });
  await act(() => notify({ isConnected: true } as NetInfoState));
  expect(await screen.findByRole('button', { name: 'Edit budget' })).toBeEnabled();
  expect(screen.queryByText(/Saved on this device/)).toBeNull();
  saved.mockRestore();
});

test('offline cache miss is distinct from an empty connected ledger', async () => {
  jest.mocked(getLinkState).mockImplementationOnce(() => new Promise(() => {}));
  await renderRouter('./app', { initialUrl: '/connected-activity' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await act(() => jest.mocked(NetInfo.addEventListener).mock.calls[0][0]({ isConnected: false } as NetInfoState));
  expect(await screen.findByText(/No saved data/)).toBeVisible();
  expect(screen.queryByText('No transactions on this page.')).toBeNull();
});

test('settings shows institution diagnostics separately from the device check', async () => {
  jest.mocked(getDiagnostics).mockResolvedValue([{
    institution: 'Local Bank', institution_id: 'bank', account_ids: ['account'], stream: 'transactions',
    health: 'needs_attention', state: 'paused', attention: 'login_required', last_success: '2026-12-19T12:00:00Z',
    last_webhook: null, last_attempt: null, last_finished: null, next_attempt: null, error_code: 'login_required',
    pages: null, added: null, modified: null, removed: null,
  }]);
  await renderRouter('./app', { initialUrl: '/settings' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await userEvent.setup().press(await screen.findByText('Connections & sync'));
  expect(await screen.findByText('Local Bank · Transactions')).toBeVisible();
  expect(screen.getByText(/Device checked/)).toBeVisible();
  expect(screen.getByText('Last successful sync')).toBeVisible();
  expect(screen.getByText('View renewal instructions')).toBeVisible();
});

test('a connection loss keeps the transaction draft but blocks submission until a fresh read', async () => {
  jest.mocked(getDetail).mockResolvedValue({ entry: connected, related: [], options });
  await renderRouter('./app', { initialUrl: '/connected-transaction/live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await fireEvent.press(await screen.findByText('Edit transaction'));
  await fireEvent.changeText(await screen.findByLabelText('Note'), 'Unsent draft');
  const notify = jest.mocked(NetInfo.addEventListener).mock.calls[0][0];
  await act(() => notify({ isConnected: false } as NetInfoState));
  expect(await screen.findByText(/You have unsaved changes/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  await act(() => notify({ isConnected: true } as NetInfoState));
  expect(await screen.findByDisplayValue('Unsent draft')).toBeVisible();
  expect(saveLedger).not.toHaveBeenCalled();
});

const insights: Insights = {
  today: '2026-12-27', currency: 'USD',
  months: [
    { month: '2026-07-01', totals: null },
    { month: '2026-08-01', totals: null },
    { month: '2026-09-01', totals: null },
    { month: '2026-10-01', totals: { income: '10000', posted: '2000', saved: '8000', rate: '8000' } },
    { month: '2026-11-01', totals: { income: '10000', posted: '3000', saved: '7000', rate: '7000' } },
    { month: '2026-12-01', totals: { income: '0', posted: '111', saved: '-111', rate: null } },
  ],
  categories: [{ id: 'dining', name: 'Dining', latest: '3000', previous: '2000' }],
  recurring: [{ id: 'schedule', name: 'Internet plan', account: 'Checking',
    previousDate: '2026-11-01', latestDate: '2026-12-01', previous: '5000', latest: '5900' }],
};

test('opens Insights from Home, inspects months and follows both kinds of evidence', async () => {
  const user = userEvent.setup();
  jest.mocked(getInsights).mockResolvedValue(insights);
  jest.mocked(getBudgetMonth).mockResolvedValue({ ...december, month: '2026-11-01' });
  jest.mocked(getStream).mockResolvedValue({ stream: { ...suggestion, status: 'confirmed' }, entries: [], more: false });
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  await user.press(await screen.findByText('Insights'));
  expect(await screen.findByText('Average $25.00 · 2 completed months')).toBeVisible();
  expect(screen.getByText('-$1.11')).toBeVisible();
  expect(screen.getByText('Savings rate needs positive posted income.')).toBeVisible();
  expect(getInsights).toHaveBeenCalledWith('sandbox', expect.anything(), 6);
  const chart = screen.getByRole('adjustable', { name: 'Posted spending by month' });
  await fireEvent(chart, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
  expect(screen.getByText('December 2026 · In progress')).toBeVisible();
  expect(screen.getByText('$1.11')).toBeVisible();
  await user.press(screen.getByRole('button', { name: 'Savings rate' }));
  expect(screen.getByText('−10 pp vs October 2026')).toBeVisible();
  await user.press(screen.getByRole('link', { name: 'November 2026, $30.00' }));
  expect(await screen.findByRole('header', { name: 'Dining' })).toBeVisible();
  expect(getBudgetActivity).toHaveBeenCalledWith('sandbox', expect.anything(), '2026-11-01', '2026-12-01', 'USD', 'dining', 0);
  await act(() => router.back());
  await user.press(await screen.findByText('Internet plan'));
  expect(await screen.findByText('Checking · Confirmed')).toBeVisible();
  expect(getStream).toHaveBeenCalledWith('sandbox', expect.anything(), 'schedule', 0);
});

test('Insights requires sign-in even via a deep link', async () => {
  await renderRouter('./app', { initialUrl: '/insights' });
  await act(() => emitAuth('INITIAL_SESSION', null));
  expect(await screen.findByRole('header', { name: 'Welcome back' })).toBeVisible();
  expect(getInsights).not.toHaveBeenCalled();
});

test('Insights switches ranges without showing stale totals, retries and distinguishes empty history', async () => {
  const user = userEvent.setup();
  jest.mocked(getInsights).mockResolvedValueOnce(insights).mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce({ ...insights, months: insights.months.slice(0, 3), recurring: [], categories: null });
  await renderRouter('./app', { initialUrl: '/insights' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await user.press(await screen.findByText('3M'));
  expect(await screen.findByText(/Could not refresh insights/)).toBeVisible();
  expect(screen.queryByText('Dining')).toBeNull();
  await user.press(screen.getByText('Retry'));
  expect(await screen.findByText(/No posted income or spending/)).toBeVisible();
  expect(getInsights).toHaveBeenLastCalledWith('sandbox', expect.anything(), 3);
});

test('Insights keeps the saved reporting date offline and refreshes on reconnect', async () => {
  const saved = jest.spyOn(FinanceSession.prototype, 'cached').mockResolvedValue({
    state: { mode: 'sandbox', enabled: false, linked: false, busy: false, review: false, needsAttention: false },
    fetchedAt: 123456, data: insights,
  });
  jest.mocked(getLinkState).mockImplementationOnce(() => new Promise(() => {}));
  jest.mocked(getInsights).mockResolvedValue({ ...insights, today: '2026-12-28' });
  await renderRouter('./app', { initialUrl: '/insights' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  const notify = jest.mocked(NetInfo.addEventListener).mock.calls[0][0];
  await act(() => notify({ isConnected: false } as NetInfoState));
  expect(await screen.findByText(/Saved on this device/)).toBeVisible();
  expect(screen.getByText(/Sandbox · USD · Dec 27, 2026/)).toBeVisible();
  expect(getInsights).not.toHaveBeenCalled();
  await act(() => notify({ isConnected: true } as NetInfoState));
  expect(await screen.findByText(/Sandbox · USD · Dec 28, 2026/)).toBeVisible();
  saved.mockRestore();
});

test('cached activity stays limited and its transaction remains read only after a failed refresh', async () => {
  const state = { mode: 'sandbox' as const, enabled: false, linked: false, busy: false, review: false, needsAttention: false };
  const cached = jest.spyOn(FinanceSession.prototype, 'cached').mockImplementation(async key => {
    if (key[0] === 'activity') return { state, fetchedAt: 123456, data: { rows: [connected], count: 1 } };
    if (key[0] === 'detail') return { state, fetchedAt: 123456, data: { entry: connected, options: [], related: [] } };
  });
  try {
    jest.mocked(getActivity).mockRejectedValue(new Error('offline'));
    await renderRouter('./app', { initialUrl: '/transactions' });
    await act(() => emitAuth('INITIAL_SESSION', session));
    expect(await screen.findByText('Could not refresh transactions.')).toBeVisible();
    expect(screen.getByText(/Up to 90 days and 5,000/)).toBeVisible();
    expect(screen.getByText(/Saved on this device/)).toBeVisible();
    await act(() => jest.mocked(NetInfo.addEventListener).mock.calls[0][0]({ isConnected: false } as NetInfoState));
    await userEvent.setup().press(await screen.findByText('Linked purchase'));
    expect(await screen.findByText(/Read only/)).toBeVisible();
    expect(screen.queryByText('Save changes')).toBeNull();
    expect(getDetail).not.toHaveBeenCalled();
    expect(saveLedger).not.toHaveBeenCalled();
  } finally {
    cached.mockRestore();
  }
});

test('changing providers clears search, review and pagination before reading the new ledger', async () => {
  const rows = Array.from({ length: 25 }, (_, n) => ({ ...connected, id: String(n), review: true }));
  jest.mocked(getActivity).mockImplementation(async mode => mode === 'sandbox'
    ? { rows, count: 50 } : { rows: [], count: 0 });
  await renderRouter('./app', { initialUrl: '/transactions' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();
  await user.press(await screen.findByRole('button', { name: /^Needs review/ }));
  await fireEvent.changeText(screen.getByLabelText('Search merchants'), 'purchase');
  await user.press(await screen.findByText('Older transactions'));
  expect(await screen.findByText('26–50 of 50 transactions')).toBeVisible();
  jest.mocked(getLinkState).mockResolvedValue({
    mode: 'production', enabled: false, linked: true, busy: false, review: false, needsAttention: false,
  });
  await user.press(screen.getByText('Refresh activity'));
  expect(await screen.findByText('No transactions yet.')).toBeVisible();
  expect(screen.queryByText('Sandbox activity')).toBeNull();
  expect(screen.queryByText('Clear filters')).toBeNull();
  expect(getActivity).toHaveBeenLastCalledWith('production', expect.anything(), activityKey(0));
});

test('unknown balances stay unavailable and a failed Home preview can retry', async () => {
  jest.mocked(getConnectedAccounts).mockResolvedValue([{
    id: 'unknown', name: 'Checking', institution: undefined, type: 'depository', subtype: 'checking',
    balanceMinor: null, currency: 'USD', asOf: null,
  }]);
  jest.mocked(getActivity).mockRejectedValueOnce(new Error('failed'));
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Could not refresh transactions.')).toBeVisible();
  expect(screen.queryByText('No transactions yet.')).toBeNull();
  await userEvent.setup().press(screen.getByText('Retry transactions'));
  expect(await screen.findByText('No transactions yet.')).toBeVisible();
  await userEvent.setup().press(screen.getByTestId('tab-accounts'));
  expect(await screen.findByText('Balance unavailable')).toBeVisible();
  expect(screen.queryByText('$0.00')).toBeNull();
});

test('saving from Home refreshes both the preview and the main ledger with the saved override', async () => {
  const saved = { ...connected, merchant: 'Updated merchant', override: 'Updated merchant', updated_at: 'later' };
  jest.mocked(getActivity).mockResolvedValue({ rows: [connected], count: 1 });
  jest.mocked(getDetail).mockResolvedValue({ entry: connected, related: [], options });
  jest.mocked(saveLedger).mockResolvedValue(undefined);
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();
  await user.press(await screen.findByText('View all'));
  expect(await screen.findByText('Linked purchase')).toBeVisible();
  await user.press(screen.getByTestId('tab-index'));
  await user.press(await screen.findByText('Linked purchase'));
  await fireEvent.press(await screen.findByText('Edit transaction'));
  await fireEvent.changeText(await screen.findByLabelText('Merchant override'), saved.merchant);
  jest.mocked(getDetail).mockResolvedValue({ entry: saved, related: [], options });
  jest.mocked(getActivity).mockResolvedValue({ rows: [saved], count: 1 });
  await user.press(screen.getByText('Save changes'));
  expect(await screen.findByRole('header', { name: saved.merchant })).toBeVisible();
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'edit', connected, expect.objectContaining({ merchant: saved.merchant }));
  await act(() => router.back());
  expect(await screen.findByText(saved.merchant)).toBeVisible();
  await user.press(screen.getByTestId('tab-transactions'));
  expect(await screen.findByText(saved.merchant)).toBeVisible();
  expect(screen.queryByText(connected.merchant)).toBeNull();
});

test('appearance updates tabs and transaction details without changing routes or the ledger', async () => {
  await AsyncStorage.removeItem('finly.appearance');
  jest.mocked(getActivity).mockResolvedValue({ rows: [connected], count: 1 });
  jest.mocked(getDetail).mockResolvedValue({ entry: connected, related: [], options });
  await renderRouter('./app', { initialUrl: '/settings' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();
  await user.press(await screen.findByText('Theme'));
  expect(await screen.findByRole('button', { name: 'System', selected: true })).toBeVisible();
  await user.press(screen.getByText('Dark'));
  expect(screen.getByRole('header', { name: 'Settings' })).toHaveStyle({ color: tokens.dark.text });
  expect(await AsyncStorage.getItem('finly.appearance')).toBe('dark');
  await user.press(screen.getByTestId('tab-transactions'));
  expect(screen).toHavePathname('/transactions');
  expect(screen.getByRole('header', { name: 'Activity' })).toHaveStyle({ color: tokens.dark.text });
  expect(screen.getByLabelText('Search merchants').props.keyboardAppearance).toBe('dark');
  await user.press(await screen.findByText(connected.merchant));
  await fireEvent.press(await screen.findByText('Edit transaction'));
  expect(await screen.findByLabelText('Note')).toHaveStyle({ backgroundColor: tokens.dark.surface });
  expect(screen.getByText('-$12.34')).toHaveStyle({ color: tokens.dark.text });
  await act(() => router.back());
  await user.press(screen.getByTestId('tab-settings'));
  await user.press(screen.getByText('Light'));
  expect(screen.getByRole('header', { name: 'Settings' })).toHaveStyle({ color: tokens.light.text });
  await user.press(screen.getByText('System'));
  expect(await AsyncStorage.getItem('finly.appearance')).toBe('system');
  expect(saveLedger).not.toHaveBeenCalled();
});

test('a saved dark preference reaches signed-out screens and preserves the callback guard', async () => {
  await AsyncStorage.setItem('finly.appearance', 'dark');
  try {
    await renderRouter('./app', { initialUrl: '/transactions' });
    await act(() => emitAuth('INITIAL_SESSION', null));
    expect(await screen.findByRole('header', { name: 'Welcome back' })).toHaveStyle({ color: tokens.dark.text });
    expect(screen.getByLabelText('Email address').props.keyboardAppearance).toBe('dark');
    expect(screen.queryByTestId('tab-transactions')).toBeNull();
    expect(getActivity).not.toHaveBeenCalled();
  } finally {
    await AsyncStorage.removeItem('finly.appearance');
  }
});

test('Activity groups calendar dates, signs inflows and keeps review separate from pending', async () => {
  const rows = [
    connected, { ...connected, id: 'b', merchant: 'Reimbursement', amount: '1750', pending: false, review: true },
    { ...connected, id: 'c', date: '2026-12-18', merchant: 'Ignored', excluded_from_budget: true },
  ];
  jest.mocked(getActivity).mockImplementation(async (_mode, _signal, key) =>
    key[2] ? { rows: [], count: 0 } : { rows, count: rows.length });
  await renderRouter('./app', { initialUrl: '/transactions' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Saturday, Dec 19, 2026')).toBeVisible();
  expect(screen.getByText('Friday, Dec 18, 2026')).toBeVisible();
  expect(screen.getByText('+$17.50')).toBeVisible();
  expect(screen.getByText('Pending · Excluded')).toBeVisible();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Needs review · 1' }));
  expect(await screen.findByText('No transactions need review in this view.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Needs review · 0', selected: true })).toBeVisible();
  expect(screen.queryByText('Ignored')).toBeNull();
});

test('Home and Budget agree on exact overages including pending amounts, even beyond safe integers', async () => {
  const over = { ...december, version: 'plan', target: '9007199254740993', posted: '9007199254740992',
    committed: '9007199254742226', progress: '10000', categories: [{ ...december.categories[0],
      section: 'Flexible' as const, target: '1000', remaining: '-234', progress: '12340' }] };
  jest.mocked(getBudgetMonth).mockResolvedValue(over);
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  await userEvent.setup().press(await screen.findByText('$12.33 over budget'));
  expect(screen).toHavePathname('/budget');
  expect(await screen.findByText('Over budget')).toBeVisible();
  expect(screen.getByText('$12.33')).toBeVisible();
  expect(screen.getByText('$2.34 over budget · $12.34 pending')).toBeVisible();
  expect(screen.getByRole('link', { name: /Dining, .*123.4% used/ })).toBeVisible();
});

test('zero allocation is an editable plan with no invented percentage', async () => {
  jest.mocked(getBudgetMonth).mockResolvedValue({ ...december, version: 'empty-plan' });
  await renderRouter('./app', { initialUrl: '/budget' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Zero allocation')).toBeVisible();
  expect(screen.getByText('Over budget')).toBeVisible();
  expect(screen.getByText('Edit budget')).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();
});

test('Accounts distinguishes a positive card credit from debt and flags missing or stale figures', async () => {
  const base = { type: 'credit', subtype: null, institution: 'Local', currency: 'USD', asOf: '2020-01-01T00:00:00Z' };
  jest.mocked(getConnectedAccounts).mockResolvedValue([
    { ...base, id: 'a', name: 'Overpaid card', balanceMinor: '150' },
    { ...base, id: 'b', name: 'Unknown card', balanceMinor: null, asOf: null },
  ]);
  await renderRouter('./app', { initialUrl: '/accounts' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByRole('link', { name: /Overpaid card, Local · Credit balance .*Balance may be stale, \$1.50/ })).toBeVisible();
  expect(screen.getByRole('link', { name: /Unknown card, Local · Balance date unknown, Balance unavailable/ })).toBeVisible();
  expect(screen.queryByText('Synced')).toBeNull();
});

test('permanent deletion requires a fresh review, exact environment and explicit confirmation', async () => {
  jest.mocked(previewDeletion).mockResolvedValueOnce({ state: 'reauth' }).mockResolvedValue({
    state: 'ready', request: 'request', resuming: false, items: 1, institutions: ['Local Bank'], accounts: 2, transactions: 4,
  });
  await renderRouter('./app', { initialUrl: '/delete-data' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(previewDeletion).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByText('Review deletion'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/sign back in by email/);
  expect(screen.queryByLabelText('Deletion confirmation')).toBeNull();
  await fireEvent.press(screen.getByText('Review deletion'));
  const input = await screen.findByLabelText('Deletion confirmation');
  const action = () => screen.getByRole('button', { name: 'Permanently delete financial data' });
  await fireEvent.changeText(input, 'DELETE PRODUCTION');
  expect(action()).toBeDisabled();
  await fireEvent.changeText(input, 'DELETE SANDBOX');
  expect(action()).toBeEnabled();
  await fireEvent.press(screen.getByText('Cancel review'));
  expect(screen.queryByLabelText('Deletion confirmation')).toBeNull();
  await fireEvent.press(screen.getByText('Review deletion'));
  expect(await screen.findByLabelText('Deletion confirmation')).toHaveDisplayValue('');
  expect(action()).toBeDisabled();
  expect(deleteData).not.toHaveBeenCalled();
});

test('canceling cache removal leaves local and server data alone', async () => {
  const clear = jest.spyOn(FinanceSession.prototype, 'clearCache');
  try {
    await renderRouter('./app', { initialUrl: '/settings' });
    await act(() => emitAuth('INITIAL_SESSION', session));
    await fireEvent.press(await screen.findByText('Clear local cache'));
    expect(screen.getByText('Clear offline copies')).toBeVisible();
    await fireEvent.press(screen.getByText('Cancel'));
    expect(clear).not.toHaveBeenCalled();
    expect(deleteData).not.toHaveBeenCalled();
  } finally {
    clear.mockRestore();
  }
});

test.each(['zelle', 'venmo'])('%s uses shared manual assignment and keeps an exact draft on conflict', async channel => {
  const entry = { ...connected, pending: false, flow: 'adjustment', amount: '4000', unresolved_minor: '4000',
    payment_channel: channel, review: true, cashflow_source: channel === 'zelle' ? 'zelle_review' : 'wallet_review' };
  jest.mocked(getDetail).mockResolvedValue({ entry, related: [], options: [...options,
    { value: 'custom', label: 'Group meals' }, { value: 'old', label: 'Old category', archived: true }] });
  jest.mocked(getExpenseOptions).mockResolvedValueOnce([]).mockResolvedValue([{
    id: 'dinner', version: 'before', merchant: 'Group dinner', date: '2026-09-02', category: 'Dining',
    amount: '16000', capacity: '8000', score: 0, reasons: [], ambiguous: false,
  }]);
  jest.mocked(saveLedger).mockRejectedValueOnce(new Error('stale'));
  await renderRouter('./app', { initialUrl: '/connected-transaction/live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await fireEvent.press(await screen.findByText('Assign payment'));
  expect(await screen.findByText(/No more eligible expenses/)).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('Search expenses'), 'dinner');
  await fireEvent.press(screen.getByText('Search full history'));
  await fireEvent.press(await screen.findByText('Add expense'));
  await fireEvent.changeText(screen.getByLabelText('Amount 1'), '25.01');
  await fireEvent.press(screen.getByText('Add unlinked reimbursement'));
  expect(screen.queryByText('Old category')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Group meals' }));
  await fireEvent.changeText(screen.getByLabelText('Amount 2'), '10');
  expect(screen.getByText('$4.99 left for review')).toBeVisible();
  await fireEvent.press(screen.getByText('Confirm allocation'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'allocate', entry, { currency: 'USD', lines: [
    { kind: 'linked_expense', amount: '2501', expense: 'dinner', version: 'before' },
    { kind: 'category_only', amount: '1000', category: 'custom' },
  ] });
  expect(screen.getByDisplayValue('25.01')).toBeVisible();
  await fireEvent.press(screen.getByText('Undo draft changes'));
  expect(screen.queryByLabelText('Amount 1')).toBeNull();
  await fireEvent.press(screen.getByText('Review later'));
  expect(await screen.findByText('Assign payment')).toBeVisible();
});

test('a tied suggestion remains a draft until confirmed, then opens the linked charge', async () => {
  const entry = { ...connected, pending: false, flow: 'adjustment', amount: '4000', unresolved_minor: '4000',
    payment_channel: 'zelle', review: true, cashflow_source: 'zelle_review' };
  const part = { id: 'split', kind: 'linked_expense' as const, status: 'confirmed' as const, reason: null,
    amount: '4000', currency: 'USD', receipt: entry.id, expense: 'charge', category: 'dining', categoryName: 'Dining',
    otherVersion: 'later', otherLabel: 'Group dinner', otherDate: '2026-12-18' };
  jest.mocked(getDetail).mockResolvedValue({ entry, related: [], options });
  jest.mocked(getExpenseOptions).mockResolvedValue([{
    id: 'charge', version: 'before', merchant: 'Group dinner', date: '2026-12-18', category: 'Dining',
    amount: '16000', capacity: '8000', score: 49, reasons: ['Possible equal share'], ambiguous: true,
  }]);
  jest.mocked(saveLedger).mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/connected-transaction/live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await fireEvent.press(await screen.findByText('Assign payment'));
  expect(await screen.findByText(/Several possible matches.*Possible equal share/)).toBeVisible();
  await fireEvent.press(screen.getByText('Add expense'));
  expect(saveLedger).not.toHaveBeenCalled();
  jest.mocked(getDetail).mockImplementation(async (_mode, _signal, id) => ({
    related: [], options,
    entry: id === 'charge' ? { ...connected, id, merchant: 'Group dinner', amount: '-16000', pending: false,
      recovered_minor: '4000', portions: [{ ...part, otherLabel: 'Payment', otherDate: entry.date }] } :
      { ...entry, updated_at: 'later', portions: [part], offset_minor: '4000', unresolved_minor: '0', review: false },
  }));
  await fireEvent.press(screen.getByText('Confirm allocation'));
  expect(await screen.findByText('Fully assigned')).toBeVisible();
  expect(saveLedger).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByText('Group dinner'));
  expect(await screen.findByText('$40.00 recovered · $120.00 personal cost')).toBeVisible();
  expect(screen).toHavePathname('/connected-transaction/charge');
  await fireEvent.press(screen.getByText('Payment'));
  expect(await screen.findByText('Edit allocation')).toBeVisible();
});

test('Zelle rent rule previews Housing spending, protects stale edits and saves exact scoped amounts', async () => {
  const source = { ...connected, amount: '-260000', pending: false, review: true, payment_channel: 'zelle',
    original_merchant: null, description: 'Zelle payment to Example Property', category_id: null,
    category_source: 'fallback', cashflow_source: 'zelle_review', flow: 'adjustment' };
  jest.mocked(getRules).mockResolvedValue({ options: [...options, { value: 'home', label: 'Housing' }],
    accounts: [{ value: source.account_id, label: 'Checking' }], rules: [], source });
  jest.mocked(previewRule).mockResolvedValue({ count: 3, unchanged: 1, stamp: 'a'.repeat(64),
    totals: [{ currency: 'USD', entries: 3, beforeSpending: '0', afterSpending: '780000', beforeIncome: '0', afterIncome: '0' }], examples: [{
    date: source.date, amount: source.amount, currency: 'USD', label: 'Example Property',
    beforeCategory: 'Uncategorized', afterCategory: 'Housing', beforeFlow: 'adjustment', afterFlow: 'expense',
  }] });
  jest.mocked(saveLedger).mockRejectedValueOnce(new Error('changed')).mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/category-rules?source=live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  const input = await screen.findByLabelText('Match text');
  expect(input.props.value).toBe(source.description);
  await fireEvent.press(screen.getByText('Housing'));
  await fireEvent.press(screen.getByText('Expense'));
  await fireEvent.changeText(input, 'Zelle payment to');
  expect(screen.getByRole('button', { name: 'Save rule' })).toBeDisabled();
  await fireEvent.changeText(input, 'Example Property');
  await fireEvent(screen.getByLabelText('Match exact amount'), 'valueChange', true);
  expect(screen.getByDisplayValue('2600.00')).toBeVisible();
  await fireEvent(screen.getByLabelText('Include earlier transactions'), 'valueChange', true);
  await fireEvent.press(screen.getByText('Preview changes'));
  const fields = { kind: 'description_contains', term: 'Example Property', account: source.account_id, category: 'home',
    flow: 'expense', channel: 'zelle', direction: 'outgoing', amount: '260000', currency: 'USD',
    priority: 100, active: true, history: true };
  expect(previewRule).toHaveBeenCalledWith('sandbox', null, fields);
  expect(saveLedger).not.toHaveBeenCalled();
  expect(await screen.findByText(/3 existing transactions would change/)).toBeVisible();
  expect(screen.getByText('Spending $0.00 → $7,800.00')).toBeVisible();
  expect(screen.getByText(/Housing · expense/)).toBeVisible();
  await fireEvent.press(screen.getByText('Confirm and save rule'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('Confirm and save rule')).toBeNull();
  await fireEvent.press(screen.getByText('Preview changes'));
  await fireEvent.press(await screen.findByText('Confirm and save rule'));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'save_rule', null, { ...fields, stamp: 'a'.repeat(64) });
  expect(await screen.findByText('Rules updated.')).toBeVisible();
});

const books: Category = { id: 'books', category_key: 'custom_books', name: 'Books', archived_at: null, updated_at: 'v1' };

test('Settings manages a shared category, protects system rows and retries duplicate names', async () => {
  const system = { ...books, id: 'income', name: 'Income', category_key: 'income' };
  jest.mocked(getCategories).mockResolvedValue([system]);
  jest.mocked(changeCategory).mockRejectedValueOnce(new DuplicateCategory()).mockResolvedValue(books);
  await renderRouter('./app', { initialUrl: '/settings' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await userEvent.setup().press(await screen.findByText('Manage Categories'));
  expect(await screen.findByText('System category')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Income/ })).toBeNull();
  await fireEvent.press(screen.getByText('New category'));
  expect(screen.getByRole('button', { name: 'Create category' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Category name'), ' Income ');
  await fireEvent.press(screen.getByText('Create category'));
  expect(await screen.findByText(/already in use/)).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('Category name'), ' Books ');
  jest.mocked(getCategories).mockResolvedValue([system, books]);
  await fireEvent.press(screen.getByText('Create category'));
  expect(changeCategory).toHaveBeenCalledWith('sandbox', 'create_category', null, 'Books');
  await fireEvent.press(await screen.findByText('Books'));
  await fireEvent.changeText(screen.getByLabelText('Category name'), 'Reading');
  const renamed = { ...books, name: 'Reading', updated_at: 'v2' };
  jest.mocked(getCategories).mockResolvedValue([system, renamed]);
  await fireEvent.press(screen.getByText('Save name'));
  expect(changeCategory).toHaveBeenCalledWith('sandbox', 'rename_category', books, 'Reading');
  await fireEvent.press(await screen.findByText('Reading'));
  await fireEvent.press(screen.getByText('Archive category'));
  const archived = { ...renamed, archived_at: 'v3', updated_at: 'v3' };
  jest.mocked(getCategories).mockResolvedValue([system, archived]);
  await fireEvent.press(screen.getByText('Confirm archive'));
  expect(changeCategory).toHaveBeenCalledWith('sandbox', 'archive_category', renamed, undefined);
  await fireEvent.press(await screen.findByText('Reading'));
  jest.mocked(getCategories).mockResolvedValue([system, renamed]);
  await fireEvent.press(screen.getByText('Restore category'));
  expect(changeCategory).toHaveBeenCalledWith('sandbox', 'restore_category', archived, undefined);
  expect(await screen.findByText('Reading')).toBeVisible();
  await act(() => jest.mocked(NetInfo.addEventListener).mock.calls[0][0]({ isConnected: false } as NetInfoState));
  expect(screen.getByRole('button', { name: 'New category' })).toBeDisabled();
});

test('creating a category in a transaction preserves its draft and requires a separate save', async () => {
  jest.mocked(changeCategory).mockResolvedValue(books);
  jest.mocked(getDetail).mockResolvedValue({ entry: connected, related: [], options: [
    ...options, { value: 'old', label: 'Archived label', archived: true },
  ] });
  jest.mocked(saveLedger).mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/connected-transaction/live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await fireEvent.press(await screen.findByText('Edit transaction'));
  expect(screen.queryByText('Archived label')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Note'), 'Keep me');
  await fireEvent.press(screen.getByText('New category'));
  await fireEvent.changeText(screen.getByLabelText('Category name'), 'Books');
  await fireEvent.press(screen.getByText('Create category'));
  expect(await screen.findByDisplayValue('Keep me')).toBeVisible();
  expect(await screen.findByText('Books')).toBeVisible();
  expect(saveLedger).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Save changes'));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'edit', connected, expect.objectContaining({ category: books.id, note: 'Keep me' }));
});

test('budget choices include custom categories and exclude archived ones', async () => {
  jest.mocked(getBudgetMonth).mockResolvedValue({ ...december, categories: [
    { ...december.categories[0], id: 'old', name: 'Past', archived: true },
    { ...december.categories[0], id: books.id, name: books.name, key: books.category_key },
  ] });
  await renderRouter('./app', { initialUrl: '/budget' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await fireEvent.press(await screen.findByText('Create budget'));
  expect(screen.queryByText('Add Past')).toBeNull();
  await fireEvent.press(screen.getByText('Add Books'));
  expect(screen.getByLabelText('Books target')).toBeVisible();
});

test('future merchant rule selects the software category and Expense without touching history', async () => {
  const source = { ...connected, original_merchant: 'OpenAI', payment_channel: null };
  jest.mocked(getRules).mockResolvedValue({ options: [...options, { value: 'soft', label: 'Subscriptions & Software' },
    { value: 'old', label: 'Old category', archived: true }], rules: [], accounts: [], source });
  jest.mocked(saveLedger).mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/category-rules?source=live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await fireEvent.press(await screen.findByText('Subscriptions & Software'));
  expect(screen.queryByText('Old category')).toBeNull();
  await fireEvent.press(screen.getByText('Expense'));
  await fireEvent.press(screen.getByText('Save rule'));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'save_rule', null, expect.objectContaining({
    term: 'OpenAI', category: 'soft', direction: 'outgoing', flow: 'expense', history: false,
  }));
  expect(previewRule).not.toHaveBeenCalled();
});

test('Activity can filter previous payments by archived category ID', async () => {
  const user = userEvent.setup();
  jest.mocked(getBudgetMonth).mockResolvedValue({ ...december, categories: [
    { ...december.categories[0], id: books.id, name: books.name, key: books.category_key, archived: true },
  ] });
  await renderRouter('./app', { initialUrl: '/transactions' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await user.press(await screen.findByRole('button', { name: 'Show filters' }));
  await user.press(screen.getByRole('button', { name: 'Category, All categories' }));
  await user.press(screen.getByRole('button', { name: 'Books · Archived' }));
  await user.press(screen.getByText('Show transactions'));
  expect(getActivity).toHaveBeenLastCalledWith('sandbox', expect.anything(), activityKey(0, { ...allActivity, category: books.id }));
});

test.each(['zelle', 'venmo'])('guided %s purchase asks for a real category then leaves review', async channel => {
  const entry: Entry = { ...connected, review: true, review_reasons: ['sent'], payment_channel: channel,
    flow: 'adjustment', cashflow_source: channel === 'zelle' ? 'zelle_review' : 'wallet_review',
    category_id: null, category_source: 'fallback', category: 'Uncategorized', pending: false };
  const pick = channel === 'zelle' ? 'Housing' : 'Dining';
  const choices = [...options, { value: 'housing', label: 'Housing' }, { value: 'income', label: 'Income' }];
  jest.mocked(getDetail).mockResolvedValue({ entry, related: [], options: choices });
  jest.mocked(saveLedger).mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/connected-transaction/live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText(/Choose what you paid for/)).toBeVisible();
  await fireEvent.press(screen.getByText('Purchase or shared expense'));
  expect(screen.getByRole('button', { name: 'Save expense' })).toBeDisabled();
  expect(screen.queryByText('Income')).toBeNull();
  expect(screen.queryByText('Cashflow type')).toBeNull();
  await fireEvent.press(screen.getByText(pick));
  jest.mocked(getDetail).mockResolvedValue({ entry: { ...entry, review: false, updated_at: 'later', flow: 'expense',
    cashflow_source: 'manual', category_source: 'manual', category: pick, category_id: pick.toLowerCase() }, related: [], options: choices });
  await fireEvent.press(screen.getByText('Save expense'));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'purchase', entry, { category: pick.toLowerCase() });
  expect(await screen.findByText('Expense · ' + pick)).toBeVisible();
  expect(screen.queryByText('Needs review')).toBeNull();
  expect(screen.getByText('Remember this payment')).toBeVisible();
  await fireEvent.press(screen.getByText('Edit transaction'));
  expect(screen.queryByText('Cashflow type')).toBeNull();
  await fireEvent.press(screen.getByText('Advanced editing'));
  expect(screen.getByText('Cashflow type')).toBeVisible();
});

test('a Venmo funding match blocks payment assignment until transfer review', async () => {
  const entry = { ...connected, amount: '5000', pending: false, payment_channel: 'venmo', flow: 'adjustment',
    cashflow_source: 'wallet_review', review: true, review_reasons: ['check_transfer', 'received'] };
  jest.mocked(getDetail).mockResolvedValue({ entry, related: [{ ...connected, id: 'bank', amount: '-5000' }], options });
  await renderRouter('./app', { initialUrl: '/connected-transaction/live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Confirm transfer')).toBeVisible();
  expect(screen.getByText(/Check a possible transfer/)).toBeVisible();
  expect(screen.queryByText('Assign payment')).toBeNull();
  expect(screen.queryByText('Remember this payment')).toBeNull();
});

const credit: Entry = { ...connected, pending: false, amount: '4000', is_refund: true, linked_refund_minor: '0',
  merchant: 'Cafe refund', cashflow_source: 'refund', review: true, review_reasons: ['category'] };
const original = { id: 'e', version: 'v1', merchant: 'Cafe', date: '2026-12-17', category: 'Dining', amount: '5000',
  capacity: '3000', score: 40, reasons: ['Similar wording'], ambiguous: true };

test('partial refund inherits the purchase category, enforces remaining cost and sends only the linked amount', async () => {
  jest.mocked(getDetail).mockResolvedValue({ entry: credit, related: [], options });
  jest.mocked(getExpenseOptions).mockResolvedValue([original, { ...original, id: 'other', capacity: '0' }]);
  jest.mocked(saveLedger).mockResolvedValue(undefined);
  await renderRouter('./app', { initialUrl: '/connected-transaction/live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await fireEvent.press(await screen.findByText('Link refund'));
  expect(await screen.findByText(/Already fully recovered/)).toBeVisible();
  const buttons = screen.getAllByRole('button', { name: 'Add expense' });
  expect(buttons[1]).toBeDisabled();
  await fireEvent.press(buttons[0]);
  expect(screen.getByText(/Uses Dining from the purchase/)).toBeVisible();
  expect(screen.getByText('$10.00 kept in the refund category')).toBeVisible();
  expect(screen.queryByText('Add unlinked reimbursement')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Amount 1'), '35');
  expect(screen.getByRole('button', { name: 'Confirm refund links' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Amount 1'), '29.99');
  await fireEvent.press(screen.getByText('Confirm refund links'));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'allocate', credit, { currency: 'USD', lines: [
    { kind: 'merchant_refund', amount: '2999', expense: 'e', version: 'v1' },
  ] });
});

test('undo of a saved refund unlink requires explicit confirmation and a fresh expense version', async () => {
  const entry = { ...credit, undo_refunds: [{ expense: 'e', version: 'latest', label: 'Cafe', category: 'Dining', amount: '4000' }] };
  jest.mocked(getDetail).mockResolvedValue({ entry, related: [], options });
  jest.mocked(getExpenseOptions).mockResolvedValue([]);
  await renderRouter('./app', { initialUrl: '/connected-transaction/live-1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  await fireEvent.press(await screen.findByText('Undo last refund change'));
  expect(saveLedger).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Confirm refund links'));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'allocate', entry, { currency: 'USD', lines: [
    { kind: 'merchant_refund', amount: '4000', expense: 'e', version: 'latest' },
  ] });
});

test('remember rent previews earlier results but saves only future matches by default', async () => {
  const source = { ...connected, amount: '-260000', pending: false, payment_channel: 'zelle', original_merchant: null,
    description: 'Zelle payment to Example Property', category_source: 'manual', category_id: 'home', cashflow_source: 'manual' };
  jest.mocked(getRules).mockResolvedValue({ options: [{ value: 'home', label: 'Housing' }],
    accounts: [{ value: source.account_id, label: 'Checking' }], rules: [], source });
  jest.mocked(previewRule).mockResolvedValue({ count: 0, unchanged: 1, stamp: 'a'.repeat(64), totals: [], examples: [],
    unchangedExamples: [{ label: 'Example Property', date: source.date, amount: source.amount, currency: 'USD' }] });
  await renderRouter('./app', { initialUrl: '/category-rules?source=live-1&remember=1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Same recipient')).toBeVisible();
  expect(screen.queryByLabelText('Priority')).toBeNull();
  await fireEvent.press(screen.getByText('Preview changes'));
  expect(await screen.findByText(/Future payments only/)).toBeVisible();
  expect(screen.getByText(/Example Property.*Unchanged/)).toBeVisible();
  expect(saveLedger).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Save for future payments'));
  expect(saveLedger).toHaveBeenCalledWith('sandbox', 'save_rule', null, expect.objectContaining({
    category: 'home', term: source.description, direction: 'outgoing', account: source.account_id,
    flow: 'expense', channel: 'zelle', history: false,
  }));
});

test('remember cannot invent missing Venmo evidence', async () => {
  jest.mocked(getRules).mockResolvedValue({ options, accounts: [], rules: [], source: {
    ...connected, payment_channel: 'venmo', original_merchant: null, description: null, pending: false,
  } });
  await renderRouter('./app', { initialUrl: '/category-rules?source=live-1&remember=1' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText(/No usable name/)).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('Match text'), 'Unverified recipient');
  expect(screen.getByRole('button', { name: 'Preview changes' })).toBeDisabled();
});
