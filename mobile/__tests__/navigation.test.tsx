import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { act, fireEvent, userEvent } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';

import { authCallbackUrl, supabase } from '../src/lib/supabase';

jest.mock('../src/lib/supabase', () => ({
  authCallbackUrl: 'personalfinance://auth-callback',
  supabase: {
    auth: {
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
  jest.mocked(auth.onAuthStateChange).mockImplementation((callback) => {
    emitAuth = callback;
    return { data: { subscription: { id: 'test', callback, unsubscribe: jest.fn() } } };
  });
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
