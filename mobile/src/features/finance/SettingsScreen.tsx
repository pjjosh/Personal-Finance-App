import { useState } from 'react';
import { Text } from 'react-native';

import { supabase } from '../../lib/supabase';
import { useFixtures } from '../fixtures/session';
import { Action, Card, Row, Screen, Section, styles } from './ui';

export function SettingsScreen() {
  const { email } = useFixtures();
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
      <Section title="Sample data">
        <Card>
          <Text style={styles.body}>Net worth and balance charts use connected accounts. Budget and the monthly figures on Home use connected activity. Sample balances and activity are separate. Changes to sample transactions reset when you sign out or restart the app.</Text>
        </Card>
      </Section>
    </Screen>
  );
}
