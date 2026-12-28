import { useState } from 'react';
import { Text } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { supabase } from '../../lib/supabase';
import { useDeviceLock } from '../auth/PrivacyGate';
import { useFinance } from '../connect/FinanceProvider';
import { Action, Card, Row, Screen, Section, ChoiceList, ErrorState } from '../../components/ui';

export function SettingsScreen() {
  const { styles, preference, setPreference, saveFailed } = useTheme();
  const lock = useDeviceLock();
  const { store, email } = useFinance();
  const [cache, setCache] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    if (!supabase || signingOut) return;

    setSigningOut(true);
    setFailed(false);
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
    } catch {
      setFailed(true);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <Screen title="Settings">
      <Section title="Account">
        <Card>
          <Row title="Signed in" subtitle={email} />
          <Row title="Sync status" subtitle="Institution updates and recent issues" href="/sync-status" />
          <Action disabled={signingOut} onPress={signOut} label={signingOut ? 'Signing out…' : 'Sign out'} />
          {failed && <Text accessibilityRole="alert" style={styles.error}>Could not sign out. Try again.</Text>}
        </Card>
      </Section>
      <Section title="Appearance">
        <Card>
          <ChoiceList label="Theme" selected={preference} onSelect={setPreference}
            options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
          {saveFailed && <ErrorState>Theme changed for this session. Select it again to retry saving.</ErrorState>}
        </Card>
      </Section>
      <Section title="Privacy and data">
        <Card>
          <Row title="Face ID" value={lock.enabled ? 'On' : 'Off'}
            subtitle="Unlock on launch and after leaving the app. Your device passcode can also unlock it." />
          <Action label={lock.enabled ? 'Turn off Face ID' : 'Turn on Face ID'} disabled={lock.busy} onPress={lock.toggle} />
          {lock.error && <Text accessibilityRole="alert" style={styles.error}>{lock.error}</Text>}
          <Row title="Export data" subtitle="Transactions CSV or full JSON archive" href="/export" />
          <Row title="Offline copies" subtitle="Clear this phone’s saved data. Opening a screen online can save it again." />
          <Action label="Clear local cache" disabled={!store || cache === 'Clearing…'} onPress={() => {
            setCache('Clearing…');
            void store?.clearCache().then(() => setCache('Local cache cleared.'))
              .catch(() => setCache('Could not clear all copies. Try again.'));
          }} />
          {cache && <Text accessibilityRole="alert" style={styles.muted}>{cache}</Text>}
          <Row title="Delete financial data" subtitle="Disconnect institutions and permanently erase connected data" href="/delete-data" />
        </Card>
      </Section>
    </Screen>
  );
}
