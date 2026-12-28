import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { AppState, type AppStateStatus, Text } from 'react-native';

import { PrivacyGate } from '../src/features/auth/PrivacyGate';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../src/lib/supabase', () => ({ supabase: null }));
jest.mock('../src/features/privacy/export', () => ({ clearTemporaryExports: jest.fn() }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn() }));
jest.mock('expo-local-authentication', () => ({ authenticateAsync: jest.fn() }));
jest.mock('expo-screen-capture', () => ({
  enableAppSwitcherProtectionAsync: async () => {}, disableAppSwitcherProtectionAsync: async () => {},
}));

afterEach(() => jest.restoreAllMocks());

test('locked launch hides all children until a successful prompt and relocks on background', async () => {
  let change!: (s: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => {
    change = fn;
    return { remove: jest.fn() };
  });
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue('on');
  jest.mocked(LocalAuthentication.authenticateAsync)
    .mockResolvedValueOnce({ success: false, error: 'user_cancel' })
    .mockResolvedValueOnce({ success: true });
  await render(<PrivacyGate signedIn><Text>Private balance</Text></PrivacyGate>);
  expect(await screen.findByText('Finly is locked')).toBeVisible();
  expect(screen.queryByText('Private balance')).toBeNull();
  await fireEvent.press(await screen.findByText('Unlock'));
  expect(screen.queryByText('Private balance')).toBeNull();
  await fireEvent.press(screen.getByText('Unlock'));
  expect(await screen.findByText('Private balance')).toBeVisible();
  await act(() => change('background'));
  await act(() => change('active'));
  expect(screen.queryByText('Private balance')).toBeNull();
  expect(screen.getByText('Unlock')).toBeVisible();
});

test('keychain failure fails closed and a late successful prompt cannot unlock across backgrounding', async () => {
  let change!: (s: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => {
    change = fn;
    return { remove: jest.fn() };
  });
  jest.mocked(SecureStore.getItemAsync).mockRejectedValue(new Error());
  let finish!: () => void;
  jest.mocked(LocalAuthentication.authenticateAsync).mockImplementation(() =>
    new Promise(resolve => { finish = () => resolve({ success: true }); }));
  await render(<PrivacyGate signedIn><Text>Private balance</Text></PrivacyGate>);
  await fireEvent.press(await screen.findByText('Unlock'));
  await act(() => change('background'));
  await act(() => finish());
  expect(screen.queryByText('Private balance')).toBeNull();
});
