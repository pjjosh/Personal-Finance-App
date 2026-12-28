import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Wordmark } from '../../components/Brand';
import { AppText } from '../../components/ui';
import { useTheme } from '../../theme/ThemeProvider';

export function AuthScreen({ title, children }: { title: string; children: ReactNode }) {
  const { styles } = useTheme();
  return <SafeAreaView style={styles.screen}>
    <ScrollView contentContainerStyle={[styles.content, styles.authContent]} keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets>
      <Wordmark />
      <AppText accessibilityRole="header" variant="title">{title}</AppText>
      {children}
    </ScrollView>
  </SafeAreaView>;
}
