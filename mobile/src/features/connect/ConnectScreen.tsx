import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Text } from 'react-native';

import { supabase } from '../../lib/supabase';
import { Action, Card, Screen, styles } from '../finance/ui';
import { completeLink, createLinkToken, openSandboxLink, SandboxUnavailableError } from './link-service';

type Attempt = { attemptId: string; publicToken?: string };

export function ConnectScreen() {
  const [storageKey, setStorageKey] = useState<string>();
  const [attempt, setAttempt] = useState<Attempt>();
  const [busy, setBusy] = useState<'opening' | 'saving'>();
  const [message, setMessage] = useState<string>();
  const lifetime = useRef<AbortController>(null);
  const running = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    async function restore() {
      try {
        const session = (await supabase?.auth.getSession())?.data.session;
        if (!session) throw new Error('Session unavailable');
        const key = `plaid-sandbox-attempt-${session.user.id}`;
        const saved = await AsyncStorage.getItem(key);
        if (controller.signal.aborted) return;
        if (saved) setAttempt({ attemptId: saved });
        setStorageKey(key);
      } catch {
        if (!controller.signal.aborted) setMessage('Could not load your connection session. Go back and try again.');
      }
    }
    if (Platform.OS === 'ios') void restore();
    return () => controller.abort();
  }, []);

  async function connect() {
    const signal = lifetime.current?.signal;
    if (running.current || !storageKey || !signal || signal.aborted) return;
    running.current = true;
    setMessage(undefined);
    let current = attempt;

    try {
      if (!current) {
        setBusy('opening');
        const { attemptId, linkToken } = await createLinkToken();
        if (signal.aborted) return;
        const publicToken = await openSandboxLink(linkToken, signal);
        if (!publicToken || signal.aborted) return;
        current = { attemptId, publicToken };
        setAttempt(current);
        await AsyncStorage.setItem(storageKey, attemptId).catch(() => undefined);
      }

      if (signal.aborted) return;
      setBusy('saving');
      const status = await completeLink(current);
      if (signal.aborted) return;
      if (status === 'busy') {
        setMessage('Plaid is still finishing the connection. Wait a moment and try again.');
        return;
      }
      await AsyncStorage.removeItem(storageKey).catch(() => undefined);
      if (signal.aborted) return;
      setAttempt(undefined);
      if (status === 'ready') {
        router.dismissTo('/accounts');
      } else {
        setMessage('This Link session has ended. Open Plaid Link to start a new connection.');
      }
    } catch (error) {
      if (signal.aborted) return;
      if (current) {
        setMessage('Could not finish loading your accounts. Try again to resume the connection.');
      } else if (error instanceof SandboxUnavailableError) {
        setMessage(error.message);
      } else {
        setMessage('Could not open Plaid Link. Try again to start a fresh session.');
      }
    } finally {
      running.current = false;
      if (!signal.aborted) setBusy(undefined);
    }
  }

  return (
    <Screen title="Connect an institution" detail>
      <Card>
        {Platform.OS === 'ios' ? (
          <>
            <Text style={styles.body}>Choose First Platypus Bank in Plaid Link and use the Sandbox test credentials.</Text>
            {message && <Text accessibilityRole="alert" style={styles.error}>{message}</Text>}
            {!storageKey && !message && <ActivityIndicator accessibilityLabel="Loading connection session" />}
            <Action
              label={busy === 'opening' ? 'Opening Plaid Link…' : busy === 'saving' ? 'Loading accounts…'
                : attempt ? 'Retry account discovery' : 'Open Plaid Link'}
              disabled={!storageKey || Boolean(busy)}
              emphasis
              onPress={connect}
            />
          </>
        ) : <Text style={styles.body}>Open the iOS development build to connect a Sandbox institution.</Text>}
      </Card>
    </Screen>
  );
}
