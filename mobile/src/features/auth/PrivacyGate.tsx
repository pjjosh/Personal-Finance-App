import * as LocalAuthentication from 'expo-local-authentication';
import { enableAppSwitcherProtectionAsync, disableAppSwitcherProtectionAsync } from 'expo-screen-capture';
import * as SecureStore from 'expo-secure-store';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { supabase } from '../../lib/supabase';
import { Action, LoadingState } from '../../components/ui';
import { clearTemporaryExports } from '../privacy/export';
import { AuthScreen } from './AuthScreen';

const preference = 'finance.device-lock';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const Lock = createContext({ enabled: false, busy: false, error: '', toggle: () => {} });
export const useDeviceLock = () => useContext(Lock);

export function PrivacyGate({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  const { styles } = useTheme();
  const [enabled, setEnabled] = useState<boolean>();
  const [locked, setLocked] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const prompting = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    clearTemporaryExports();
    if (!signedIn) return;
    let live = true;
    const invalidatePrompt = () => { generation.current++; };
    if (Platform.OS === 'ios') void enableAppSwitcherProtectionAsync(1).catch(() => undefined);
    void SecureStore.getItemAsync(preference, options).then(value => {
      if (live) setEnabled(value !== null);
    }).catch(() => {
      if (live) setEnabled(true);
    });
    const listener = AppState.addEventListener('change', state => {
      // A system biometric prompt itself can briefly make the app inactive.
      if (state === 'background') {
        invalidatePrompt();
        setLocked(true);
        setError('');
      }
    });
    return () => {
      live = false;
      invalidatePrompt();
      listener.remove();
      if (Platform.OS === 'ios') void disableAppSwitcherProtectionAsync().catch(() => undefined);
    };
  }, [signedIn]);

  async function authenticate(toggle: boolean) {
    if (prompting.current) return;
    prompting.current = true;
    const current = generation.current;
    setBusy(true);
    setError('');
    try {
      if (toggle && !enabled && !await LocalAuthentication.isEnrolledAsync()) {
        setError('Set up Face ID or Touch ID in device settings first.');
        return;
      }
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: toggle ? 'Change Finly lock settings' : 'Unlock Finly',
        disableDeviceFallback: false, fallbackLabel: 'Use passcode',
      });
      if (current !== generation.current) return;
      if (!result.success) {
        setError('Authentication did not complete. Try again or use your device passcode.');
        return;
      }
      if (toggle) {
        if (enabled) await SecureStore.deleteItemAsync(preference, options);
        else await SecureStore.setItemAsync(preference, 'on', options);
        setEnabled(!enabled);
      }
      if (current === generation.current) setLocked(false);
    } catch {
      setError('Device authentication is unavailable. Check device settings and retry.');
    } finally {
      prompting.current = false;
      setBusy(false);
    }
  }

  if (!signedIn) return children;
  if (enabled === undefined) return <LoadingState fullScreen label="Checking device lock" />;
  if (enabled && locked) {
    return <AuthScreen locked title="Finly is locked" subtitle="Use Face ID, Touch ID or your device passcode to view your finances.">
      <Action label={busy ? 'Authenticating…' : 'Unlock'} emphasis disabled={busy} onPress={() => void authenticate(false)} />
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <Action label="Sign out" disabled={busy} onPress={() => {
        void supabase?.auth.signOut({ scope: 'local' }).then(result => {
          if (result.error) setError('Could not sign out. Reconnect and retry.');
        }).catch(() => setError('Could not sign out. Reconnect and retry.'));
      }} />
    </AuthScreen>;
  }
  return <Lock.Provider value={{ enabled, busy, error, toggle: () => void authenticate(true) }}>
    {children}
  </Lock.Provider>;
}
