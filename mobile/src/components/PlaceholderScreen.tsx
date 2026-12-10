import type { ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export function PlaceholderScreen({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.screen}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {children}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#ffffff',
    padding: 24,
  },
  title: {
    color: '#141414',
    fontSize: 32,
    fontWeight: '700',
  },
});
