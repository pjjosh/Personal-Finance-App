import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { FinanceProvider } from '../src/features/connect/FinanceProvider';
import { useAuthSession } from '../src/features/auth/use-auth-session';
import { PrivacyGate } from '../src/features/auth/PrivacyGate';
import { palette } from '../src/features/finance/ui';
import { FixtureSessionProvider } from '../src/features/fixtures/session';

export default function RootLayout() {
  const { session, store } = useAuthSession();

  if (session === undefined) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator accessibilityLabel="Restoring session" />
      </View>
    );
  }

  return (
    <PrivacyGate key={session?.user.id ?? 'signed-out'} signedIn={Boolean(session)}>
      <FinanceProvider store={store}>
        <FixtureSessionProvider key={session?.user.id ?? 'signed-out'} email={session?.user.email}>
          <StatusBar style="dark" />
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Protected guard={Boolean(session)}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="insights" options={detailOptions} />
              <Stack.Screen name="sync-status" options={detailOptions} />
              <Stack.Screen name="export" options={detailOptions} />
              <Stack.Screen name="delete-data" options={detailOptions} />
              <Stack.Screen name="connected-activity" options={detailOptions} />
              <Stack.Screen name="connected-account/[id]" options={detailOptions} />
              <Stack.Screen name="connected-transaction/[id]" options={detailOptions} />
              <Stack.Screen name="budget-category/[id]" options={detailOptions} />
              <Stack.Screen name="recurring" options={detailOptions} />
              <Stack.Screen name="recurring-stream/[id]" options={detailOptions} />
              <Stack.Screen name="category-rules" options={detailOptions} />
              <Stack.Screen name="connect/index" options={detailOptions} />
              <Stack.Screen name="account/[id]" options={detailOptions} />
              <Stack.Screen name="transaction/[id]" options={detailOptions} />
            </Stack.Protected>
            <Stack.Protected guard={!session}>
              <Stack.Screen name="(auth)" />
            </Stack.Protected>
          </Stack>
        </FixtureSessionProvider>
      </FinanceProvider>
    </PrivacyGate>
  );
}

const detailOptions = {
  headerShown: true,
  headerBackButtonDisplayMode: 'minimal',
  headerStyle: { backgroundColor: palette.background },
  headerTintColor: palette.accent,
  headerShadowVisible: false,
  title: '',
} as const;

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
