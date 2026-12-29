import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BrandMark, Icon, Wordmark } from '../../components/Brand';
import { AppText } from '../../components/ui';
import { useTheme } from '../../theme/ThemeProvider';

export function AuthScreen({ title, subtitle, locked, children }: { title: string; subtitle?: string; locked?: boolean; children: ReactNode }) {
  const { styles, colors } = useTheme();
  return <SafeAreaView style={styles.screen}>
    <ScrollView contentContainerStyle={[styles.content, styles.authContent]} keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets>
      <View style={[styles.section, { alignItems: 'center' }]}>
        <BrandMark size={locked ? 76 : 94} />
        {!locked && <Wordmark lettersOnly />}
        <AppText accessibilityRole="header" variant="title" style={{ textAlign: 'center' }}>{title}</AppText>
        {subtitle && <AppText variant="muted" style={{ textAlign: 'center' }}>{subtitle}</AppText>}
        {locked && <View style={{ backgroundColor: colors.primarySoft, padding: 24, borderRadius: 56 }}>
          <Icon name="face" size={64} />
        </View>}
      </View>
      {children}
      {locked && <AppText variant="muted" style={{ textAlign: 'center' }}>Balances stay hidden while locked.</AppText>}
    </ScrollView>
  </SafeAreaView>;
}
