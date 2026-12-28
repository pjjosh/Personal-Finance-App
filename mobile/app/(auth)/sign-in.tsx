import { useState } from 'react';

import { Action, AppText, Input } from '../../src/components/ui';
import { AuthScreen } from '../../src/features/auth/AuthScreen';
import { authCallbackUrl, supabase } from '../../src/lib/supabase';

export default function SignInScreen() {
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');

  async function sendLink() {
    const address = email.trim();
    if (!supabase || !address || sending) return;

    setSending(true);
    setMessage('');
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: address,
        options: { emailRedirectTo: authCallbackUrl, shouldCreateUser: false },
      });
      if (error) throw error;
      setMessage('Open the sign-in link on this device.');
    } catch {
      setMessage('Could not send a sign-in link. Check the email address and try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <AuthScreen title="Sign in">
      <Input
        accessibilityLabel="Email address"
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        keyboardType="email-address"
        onChangeText={setEmail}
        onSubmitEditing={sendLink}
        placeholder="Email address"
      />
      <Action emphasis
        disabled={!supabase || !email.trim() || sending}
        onPress={sendLink}
        label={sending ? 'Sending…' : 'Send sign-in link'}
      />
      <AppText accessibilityRole="alert">
        {supabase ? message : 'Set the Supabase URL and publishable key in the mobile app environment.'}
      </AppText>
    </AuthScreen>
  );
}
