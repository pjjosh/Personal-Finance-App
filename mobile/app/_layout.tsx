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
  const detailOptions = {
    headerShown: true,
    headerBackButtonDisplayMode: 'minimal',
    headerStyle: { backgroundColor: colors.navigation },
    headerTintColor: colors.primary,
    headerShadowVisible: false,
    title: '',
  } as const;

  return <NavigationThemeProvider value={navigation}>
    <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    {session === undefined ? <LoadingState label="Restoring session" fullScreen /> :
      <PrivacyGate key={session?.user.id ?? 'signed-out'} signedIn={Boolean(session)}>
        <FinanceProvider store={store} email={session?.user.email}>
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
            </Stack.Protected>
            <Stack.Protected guard={!session}>
              <Stack.Screen name="(auth)" />
            </Stack.Protected>
          </Stack>
        </FinanceProvider>
      </PrivacyGate>}
  </NavigationThemeProvider>;
}
