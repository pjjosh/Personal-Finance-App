import { Stack, DarkTheme, DefaultTheme, ThemeProvider as NavigationThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { FinanceProvider } from '../src/features/connect/FinanceProvider';
import { useAuthSession } from '../src/features/auth/use-auth-session';
import { PrivacyGate } from '../src/features/auth/PrivacyGate';
import { LoadingState } from '../src/components/ui';
import { ThemeProvider, useTheme } from '../src/theme/ThemeProvider';

export default function RootLayout() {
  return <ThemeProvider><AppNavigation /></ThemeProvider>;
}

function AppNavigation() {
  const { colors, mode } = useTheme();
  const { session, store } = useAuthSession();
  const base = mode === 'dark' ? DarkTheme : DefaultTheme;
  const navigation = {
    ...base,
    colors: { ...base.colors, background: colors.background, card: colors.navigation, text: colors.text,
      primary: colors.primary, border: colors.border, notification: colors.negative },
  };

  return <NavigationThemeProvider value={navigation}>
    <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    {session === undefined ? <LoadingState label="Restoring session" fullScreen /> :
      <PrivacyGate key={session?.user.id ?? 'signed-out'} signedIn={Boolean(session)}>
        <FinanceProvider store={store} email={session?.user.email}>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Protected guard={Boolean(session)}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="insights" />
              <Stack.Screen name="sync-status" />
              <Stack.Screen name="export" />
              <Stack.Screen name="delete-data" />
              <Stack.Screen name="connected-activity" />
              <Stack.Screen name="connected-account/[id]" />
              <Stack.Screen name="connected-transaction/[id]" />
              <Stack.Screen name="budget-category/[id]" />
              <Stack.Screen name="recurring" />
              <Stack.Screen name="recurring-stream/[id]" />
              <Stack.Screen name="category-rules" />
              <Stack.Screen name="categories" />
              <Stack.Screen name="connect/index" />
            </Stack.Protected>
            <Stack.Protected guard={!session}>
              <Stack.Screen name="(auth)" />
            </Stack.Protected>
          </Stack>
        </FinanceProvider>
      </PrivacyGate>}
  </NavigationThemeProvider>;
}
