import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { act, fireEvent, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';

import { getLinkState } from '../src/features/connect/link-service';
import { authCallbackUrl, supabase } from '../src/lib/supabase';
import { getConnectedAccounts, getRecentTransactions } from '../src/repositories/connected-accounts';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../src/features/connect/link-service', () => ({
  getLinkState: jest.fn(),
}));
jest.mock('../src/repositories/connected-accounts', () => ({
  ...jest.requireActual('../src/repositories/connected-accounts'),
  getConnectedAccounts: jest.fn(),
  getRecentTransactions: jest.fn(),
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
  user: { id: 'owner', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' },
} satisfies Session;
let emitAuth: (event: AuthChangeEvent, session: Session | null) => void;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(auth.getSession).mockResolvedValue({ data: { session }, error: null });
  jest.mocked(getLinkState).mockResolvedValue({ mode: 'sandbox', enabled: true, linked: false, busy: false, review: false, needsAttention: false });
  jest.mocked(getConnectedAccounts).mockResolvedValue([]);
  jest.mocked(getRecentTransactions).mockResolvedValue([]);
  jest.mocked(auth.onAuthStateChange).mockImplementation((callback) => {
    emitAuth = callback;
    return { data: { subscription: { id: 'test', callback, unsubscribe: jest.fn() } } };
  });
});

test('protects the Sandbox connect route when signed out', async () => {
  await renderRouter('./app', { initialUrl: '/connect' });
  await act(() => emitAuth('INITIAL_SESSION', null));
  expect(await screen.findByRole('header', { name: 'Sign in' })).toBeVisible();
  expect(getLinkState).not.toHaveBeenCalled();
});

test('shows Mac instructions and reloads discovered accounts on return', async () => {
  jest.mocked(getConnectedAccounts).mockResolvedValueOnce([]).mockResolvedValue([
    { id: 'checking', name: 'Sandbox Checking', institution: 'First Platypus Bank', balanceMinor: '1234', currency: 'USD', asOf: null },
    { id: 'card', name: 'Sandbox Credit Card', institution: 'First Platypus Bank', balanceMinor: '-4567', currency: 'USD', asOf: null },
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
  expect(screen.getByText('-$45.67')).toBeVisible();
  expect(screen.getByText('Sample net worth')).toBeVisible();
});

test('opens on Home and switches screens using the five tabs', async () => {
  await renderRouter('./app');
  expect(screen.getByLabelText('Restoring session')).toBeVisible();
  expect(screen.queryByTestId('tab-index')).toBeNull();
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();

  expect(screen).toHavePathname('/');
  expect(screen.getByRole('header', { name: 'Home' })).toBeVisible();

  const destinations = [
    { tab: 'transactions', path: '/transactions', heading: 'Transactions' },
    { tab: 'budget', path: '/budget', heading: 'Budget' },
    { tab: 'accounts', path: '/accounts', heading: 'Accounts' },
    { tab: 'settings', path: '/settings', heading: 'Settings' },
    { tab: 'index', path: '/', heading: 'Home' },
  ];

  for (const { tab, path, heading } of destinations) {
    await user.press(screen.getByTestId(`tab-${tab}`));
    expect(screen).toHavePathname(path);
    expect(screen.getByRole('header', { name: heading })).toBeVisible();
  }
});

test('redirects a signed-out deep link to sign-in and requests a link for an existing user', async () => {
  jest.mocked(auth.signInWithOtp).mockResolvedValue({ data: { session: null, user: null }, error: null });
  await renderRouter('./app', { initialUrl: '/transactions' });
  await act(() => emitAuth('INITIAL_SESSION', null));

  expect(await screen.findByRole('header', { name: 'Sign in' })).toBeVisible();
  expect(screen).toHavePathname('/sign-in');
  expect(screen.queryByTestId('tab-index')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Email address'), ' owner@example.test ');
  await userEvent.setup().press(screen.getByRole('button', { name: 'Send sign-in link' }));

  expect(auth.signInWithOtp).toHaveBeenCalledWith({
    email: 'owner@example.test',
    options: { emailRedirectTo: authCallbackUrl, shouldCreateUser: false },
  });
  expect(await screen.findByText('Open the sign-in link on this device.')).toBeVisible();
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

  expect(await screen.findByRole('header', { name: 'Home' })).toBeVisible();
  expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('auth-code', { flowId: 'flow-id' });
  expect(screen).toHavePathname('/');

  const user = userEvent.setup();
  await user.press(screen.getByTestId('tab-settings'));
  await user.press(screen.getByRole('button', { name: 'Sign out' }));
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(await screen.findByRole('header', { name: 'Sign in' })).toBeVisible();
  expect(screen.queryByTestId('tab-index')).toBeNull();
});

test('offers a way back to sign-in when a callback is expired', async () => {
  await renderRouter('./app', { initialUrl: '/auth-callback?error=access_denied&error_code=otp_expired' });
  await act(() => emitAuth('INITIAL_SESSION', null));

  expect(await screen.findByRole('header', { name: 'Sign-in link unavailable' })).toBeVisible();
  expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  await userEvent.setup().press(screen.getByText('Back to sign in'));
  expect(await screen.findByRole('header', { name: 'Sign in' })).toBeVisible();
});

test('opens the budget category feed with only the contributing transactions', async () => {
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();

  await user.press(screen.getByTestId('tab-budget'));
  await user.press(screen.getByRole('link', { name: /^Groceries,/ }));
  expect(screen).toHavePathname('/transactions');
  expect(screen.getByRole('link', { name: /^Trader Joe’s,/ })).toBeVisible();
  expect(screen.getByRole('link', { name: /^Whole Foods Market,/ })).toBeVisible();
  expect(screen.queryByRole('link', { name: /^Blue Bottle Coffee,/ })).toBeNull();

  await user.press(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByRole('link', { name: /^Blue Bottle Coffee,/ })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Load more transactions' })).toBeVisible();
  await user.press(screen.getByRole('button', { name: 'Load more transactions' }));
  expect(screen.getByRole('link', { name: /^Sonic Internet,/ })).toBeVisible();

  await fireEvent.changeText(screen.getByLabelText('Search merchants'), 'missing merchant');
  expect(screen.getByText('No transactions match your filters.')).toBeVisible();

  await fireEvent.changeText(screen.getByLabelText('Search merchants'), '');
  await user.press(screen.getByRole('button', { name: 'Show filters' }));
  await fireEvent.changeText(screen.getByLabelText('From date'), '2026-02-30');
  expect(screen.getByRole('alert')).toBeVisible();
  await fireEvent.changeText(screen.getByLabelText('From date'), '2026-12-16');
  expect(screen.getByRole('link', { name: /^Blue Bottle Coffee,/ })).toBeVisible();
  expect(screen.queryByRole('link', { name: /^Trader Joe’s,/ })).toBeNull();
});

test('shows brokerage holdings and opens an account-filtered transaction list', async () => {
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();

  await user.press(screen.getByTestId('tab-accounts'));
  await user.press(screen.getByRole('link', { name: /^Individual Brokerage,/ }));
  expect(screen).toHavePathname('/account/schwab-brokerage');
  expect(screen.getByText('Vanguard Total Stock Market ETF')).toBeVisible();
  await user.press(screen.getByText('View all'));
  expect(screen).toHavePathname('/transactions');
  expect(screen.getByRole('link', { name: /^VTI purchase,/ })).toBeVisible();
  expect(screen.queryByRole('link', { name: /^Blue Bottle Coffee,/ })).toBeNull();
});

test('shares transaction edits across tabs and resets the sample data after sign-out', async () => {
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  const user = userEvent.setup();

  await user.press(screen.getByRole('link', { name: /^Blue Bottle Coffee,/ }));
  expect(screen).toHavePathname('/transaction/coffee');
  await fireEvent.changeText(screen.getByLabelText('Merchant override'), 'Corner Coffee');
  await fireEvent.changeText(screen.getByLabelText('Note'), 'Morning meeting');
  await user.press(screen.getByRole('button', { name: 'Groceries' }));
  await user.press(screen.getByRole('button', { name: 'Save changes' }));
  expect(screen.getByRole('header', { name: 'Corner Coffee' })).toBeVisible();
  await act(() => router.back());
  expect(await screen.findByRole('link', { name: /^Corner Coffee,/ })).toBeVisible();
  await user.press(screen.getByTestId('tab-budget'));
  await user.press(screen.getByRole('link', { name: /^Groceries,/ }));
  expect(screen.getByRole('link', { name: /^Corner Coffee,/ })).toBeVisible();
  await user.press(screen.getByRole('link', { name: /^Corner Coffee,/ }));
  expect(screen.getByDisplayValue('Morning meeting')).toBeVisible();

  await act(() => emitAuth('SIGNED_OUT', null));
  expect(screen.getByRole('header', { name: 'Sign in' })).toBeVisible();
  await act(() => emitAuth('SIGNED_IN', session));
  expect(screen.getByRole('link', { name: /^Blue Bottle Coffee,/ })).toBeVisible();
  expect(screen.queryByRole('link', { name: /^Corner Coffee,/ })).toBeNull();
});

test('stores the same transfer link decision on both sample entries', async () => {
  await renderRouter('./app');
  await act(() => emitAuth('INITIAL_SESSION', session));
  await act(() => router.push('/transaction/card-out'));
  const user = userEvent.setup();

  expect(await screen.findByText('View linked transfer')).toBeVisible();
  await fireEvent(screen.getByRole('switch', { name: 'Link transfer' }), 'valueChange', false);
  await user.press(screen.getByRole('button', { name: 'Save changes' }));
  expect(screen.queryByText('View linked transfer')).toBeNull();

  await act(() => router.push('/transaction/card-in'));
  expect(await screen.findByText('+$650.00')).toBeVisible();
  expect(screen.queryByText('View linked transfer')).toBeNull();
  await fireEvent(screen.getByRole('switch', { name: 'Link transfer' }), 'valueChange', true);
  await user.press(screen.getByRole('button', { name: 'Save changes' }));
  await user.press(screen.getByText('View linked transfer'));
  expect(screen).toHavePathname('/transaction/card-out');
  expect(await screen.findByText('View linked transfer')).toBeVisible();
});

test('shows Chase snapshots and read-only activity independently of sample transactions', async () => {
  jest.mocked(getLinkState).mockResolvedValue({ mode: 'production', enabled: false, linked: true, busy: false, review: false, needsAttention: false });
  jest.mocked(getConnectedAccounts).mockResolvedValue([{
    id: 'real', name: 'Connected card', institution: 'Chase', asOf: '2026-12-19T12:00:00Z',
    balanceMinor: '-5678', currency: 'USD',
  }]);
  jest.mocked(getRecentTransactions).mockResolvedValue([{
    id: 'live-1', account: 'Connected card', date: '2026-12-19', merchant: 'Linked purchase',
    amountMinor: '-1234', currency: 'USD', pending: true,
  }]);
  await renderRouter('./app', { initialUrl: '/accounts' });
  await act(() => emitAuth('INITIAL_SESSION', session));
  expect(await screen.findByText('Connected card')).toBeVisible();
  expect(screen.getByText('-$56.78')).toBeVisible();
  expect(screen.getByText(`Chase · Balance as of ${new Date("2026-12-19T12:00:00Z").toLocaleString()}`)).toBeVisible();
  expect(screen.queryByText('Connect Chase')).toBeNull();
  expect(screen.queryByText('Sandbox connections')).toBeNull();
  await userEvent.setup().press(screen.getByText('View connected activity'));
  expect(await screen.findByText('Linked purchase')).toBeVisible();
  expect(screen.getByText('-$12.34')).toBeVisible();
  expect(screen.getByText('Pending')).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
  expect(getRecentTransactions).toHaveBeenCalledWith('production', expect.anything());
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
