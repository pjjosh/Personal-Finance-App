import { useState } from 'react';
import { Button, Text } from 'react-native';

import { PlaceholderScreen } from '../../src/components/PlaceholderScreen';
import { supabase } from '../../src/lib/supabase';

export default function SettingsScreen() {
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
    <PlaceholderScreen title="Settings">
      <Button disabled={signingOut} onPress={signOut} title="Sign out" />
      {failed && <Text accessibilityRole="alert">Could not sign out. Try again.</Text>}
    </PlaceholderScreen>
  );
}
