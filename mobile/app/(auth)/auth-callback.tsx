import { Link, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';

import { AuthScreen } from '../../src/features/auth/AuthScreen';
import { supabase } from '../../src/lib/supabase';

export default function AuthCallbackScreen() {
  const { code, error: callbackError, sb_flow_id: flowId } = useLocalSearchParams<{
    code?: string;
    error?: string;
    sb_flow_id?: string;
  }>();
  const [failedCode, setFailedCode] = useState<string>();
  const exchange = useRef<{ code: string; result: Promise<boolean> } | null>(null);
  const validCode = typeof code === 'string' && code.length > 0 && !callbackError;

  useEffect(() => {
    if (!supabase || !validCode) return;
    if (exchange.current?.code !== code) {
      const options = typeof flowId === 'string' ? { flowId } : undefined;
      exchange.current = {
        code,
        result: supabase.auth.exchangeCodeForSession(code, options)
          .then(({ data, error }) => !error && Boolean(data.session), () => false),
      };
    }

    let active = true;
    void exchange.current.result.then((success) => {
      if (active && !success) setFailedCode(code);
    });
    return () => { active = false; };
  }, [code, flowId, validCode]);

  if (!supabase || !validCode || failedCode === code) {
    return (
      <AuthScreen title="Sign-in link unavailable">
        <Text accessibilityRole="alert">
          Request a new link and open it on the device where you requested it.
        </Text>
        <Link href="/sign-in" replace>Back to sign in</Link>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title="Signing in">
      <ActivityIndicator accessibilityLabel="Signing in" />
    </AuthScreen>
  );
}
