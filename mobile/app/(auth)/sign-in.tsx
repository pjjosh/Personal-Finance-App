import { useState } from 'react';

import { View } from 'react-native';

import { Icon } from '../../src/components/Brand';
import { useTheme } from '../../src/theme/ThemeProvider';
import { Action, AppText, Input } from '../../src/components/ui';
import { AuthScreen } from '../../src/features/auth/AuthScreen';
import { authCallbackUrl, supabase } from '../../src/lib/supabase';

export default function SignInScreen() {
  const { styles, colors } = useTheme();
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<boolean>();

  async function sendLink() {
    const address = email.trim();
    if (!supabase || !address || sending) return;

    setSending(true);
    setSent(undefined);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: address,
        options: { emailRedirectTo: authCallbackUrl, shouldCreateUser: false },
      });
      if (error) throw error;
      setSent(true);
    } catch {
      setSent(false);
    } finally {
      setSending(false);
    }
  }

  return (
    <AuthScreen title="Welcome back" subtitle="Sign in to your private finances.">
      <View style={styles.choiceGroup}>
        <AppText variant="rowTitle">Email address</AppText>
        <View style={[styles.input, styles.brandedHeading, { paddingVertical: 0 }]}>
          <Icon name="mail" color={colors.textMuted} />
          <Input accessibilityLabel="Email address" autoCapitalize="none" autoComplete="email"
            autoCorrect={false} keyboardType="email-address" editable={!sending}
            onChangeText={value => { setEmail(value); setSent(undefined); }} onSubmitEditing={sendLink}
            style={{ flex: 1, borderWidth: 0, paddingHorizontal: 0 }} placeholder="Enter your email" />
        </View>
      </View>
      <Action emphasis disabled={!supabase || !email.trim() || sending} onPress={sendLink}
        label={sending ? 'Sending…' : sent ? 'Resend sign-in link' : 'Send sign-in link'} />
      {!supabase ? <AppText accessibilityRole="alert" variant="error">Set the Supabase URL and publishable key in the mobile app environment.</AppText>
        : sent === false ? <AppText accessibilityRole="alert" variant="error">Could not send a sign-in link. Check the email address and try again.</AppText>
        : <AppText variant="muted" accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>
          {sent ? 'Open the sign-in link on this device.' : 'No password required.'}
        </AppText>}
    </AuthScreen>
  );
}
