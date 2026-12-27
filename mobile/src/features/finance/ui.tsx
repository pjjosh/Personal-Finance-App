import { Link, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useFinance } from '../connect/FinanceProvider';
import { accounts, categories } from '../fixtures/data';
import { money, percent, shortDate, type DemoTransaction } from '../fixtures/model';

export const palette = {
  background: '#f4f5ef',
  surface: '#ffffff',
  ink: '#142a23',
  muted: '#4e6359',
  border: '#d5dfd7',
  accent: '#17644e',
  mint: '#e2f0e6',
  dark: '#15382e',
  lightText: '#d6e9dd',
  gold: '#765315',
  goldBackground: '#f9eed7',
  negative: '#9b382e',
};

export function Screen({ title, subtitle, children, detail = false }: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  detail?: boolean;
}) {
  const { online } = useFinance();
  return (
    <SafeAreaView edges={detail ? ['bottom', 'left', 'right'] : ['top', 'left', 'right']} style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {subtitle && <Text style={styles.muted}>{subtitle}</Text>}
        </View>
        {!online && <Text style={styles.badge}>Offline · Saved data only. Changes require a connection.</Text>}
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function CacheNotice({ saved, missing = false }: { saved?: number; missing?: boolean }) {
  if (saved) return <Text style={styles.muted}>Saved on this device · {new Date(saved).toLocaleString()}</Text>;
  return missing ? <Text style={styles.muted}>No saved data for this view. Reconnect to load it.</Text> : null;
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeading}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
        {action}
      </View>
      {children}
    </View>
  );
}

export function Card({ children, hero = false }: { children: ReactNode; hero?: boolean }) {
  return <View style={[styles.card, hero && styles.hero]}>{children}</View>;
}

export function HeroValue({ children }: { children: string }) {
  return <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit>{children}</Text>;
}

export function LinkText({ href, children }: { href: Href; children: string }) {
  return <Link href={href} style={styles.link}>{children}</Link>;
}

export function Row({ title, subtitle, value, badge, href }: {
  title: string;
  subtitle?: string;
  value?: string;
  badge?: string;
  href?: Href;
}) {
  const stacked = useWindowDimensions().fontScale >= 1.35;
  const contents = (
    <>
      <View style={styles.rowLabel}>
        <Text style={styles.rowTitle}>{title}</Text>
        {subtitle && <Text style={styles.muted}>{subtitle}</Text>}
        {badge && <Text style={styles.badge}>{badge}</Text>}
      </View>
      {value !== undefined && <Text style={[styles.rowValue, stacked && styles.stackedValue]}>{value}</Text>}
      {href && !stacked && <Text style={styles.chevron} accessible={false}>›</Text>}
    </>
  );

  if (href) {
    return (
      <Link href={href} asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={[title, subtitle, badge, value].filter(Boolean).join(', ')}
          style={({ pressed }) => [styles.row, stacked && styles.stackedRow, pressed && styles.pressed]}
        >
          {contents}
        </Pressable>
      </Link>
    );
  }
  return <View style={[styles.row, stacked && styles.stackedRow]}>{contents}</View>;
}

export function TransactionRow({ transaction }: { transaction: DemoTransaction }) {
  const account = accounts.find(({ id }) => id === transaction.accountId);
  const category = transaction.cashflow === 'transfer' ? 'Transfer'
    : transaction.cashflow === 'investment' ? 'Investment'
      : transaction.refundFor ? 'Refund'
        : categories[transaction.category];
  return (
    <Row
      title={transaction.merchant}
      subtitle={[shortDate(transaction.date), account?.name, category].filter(Boolean).join(' · ')}
      badge={transaction.pending ? 'Pending' : undefined}
      value={money(transaction.amount, true)}
      href={{ pathname: '/transaction/[id]', params: { id: transaction.id } }}
    />
  );
}

export function Metric({ label, value }: { label: string; value: string }) {
  const stacked = useWindowDimensions().fontScale >= 1.35;
  return (
    <View style={[styles.metric, stacked && styles.fullMetric]}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </View>
  );
}

export function Progress({ label, basisPoints }: { label: string; basisPoints: number }) {
  const bounded = Math.min(10_000, Math.max(0, basisPoints));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ text: percent(basisPoints) }}
      style={styles.track}
    >
      <View style={[styles.fill, { width: `${bounded / 100}%` }]} />
    </View>
  );
}

export function Action({ label, onPress, emphasis = false, disabled = false }: {
  label: string;
  onPress: () => void;
  emphasis?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action, emphasis && styles.actionPrimary, (pressed || disabled) && styles.pressed,
      ]}
    >
      <Text style={[styles.actionText, emphasis && styles.actionPrimaryText]}>{label}</Text>
    </Pressable>
  );
}

export function ChoiceList({ label, options, selected, onSelect }: {
  label: string;
  options: readonly { value: string; label: string }[];
  selected: string;
  onSelect: (value: string) => void;
}) {
  return (
    <View style={styles.choiceGroup}>
      <Text style={styles.inputLabel}>{label}</Text>
      <View style={styles.choices}>
        {options.map((option) => (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected: selected === option.value }}
            onPress={() => onSelect(option.value)}
            style={[styles.choice, selected === option.value && styles.selected]}
          >
            <Text style={styles.choiceText}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.background },
  content: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 32, gap: 22, maxWidth: 640, alignSelf: 'center', width: '100%' },
  heading: { gap: 4 },
  title: { color: palette.ink, fontSize: 36, fontWeight: '800', letterSpacing: -1.3 },
  muted: { color: palette.muted, fontSize: 14, lineHeight: 20 },
  body: { color: palette.ink, fontSize: 16, lineHeight: 23 },
  section: { gap: 10 },
  sectionHeading: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  sectionTitle: { color: palette.ink, fontSize: 21, fontWeight: '700', flexShrink: 1 },
  card: { backgroundColor: palette.surface, borderRadius: 18, padding: 16, gap: 12, borderWidth: 1, borderColor: palette.border },
  hero: { backgroundColor: palette.dark, borderColor: palette.dark, padding: 20, gap: 8 },
  heroLabel: { color: palette.lightText, fontSize: 16, fontWeight: '600' },
  heroValue: { color: palette.surface, fontSize: 38, fontWeight: '800', fontVariant: ['tabular-nums'], letterSpacing: -1.3 },
  heroNote: { color: palette.lightText, fontSize: 14 },
  link: { color: palette.accent, fontSize: 15, fontWeight: '700', paddingVertical: 8, flexShrink: 1 },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5 },
  stackedRow: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  rowLabel: { flex: 1, gap: 2 },
  rowTitle: { color: palette.ink, fontSize: 16, fontWeight: '700' },
  rowValue: { color: palette.ink, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' },
  stackedValue: { textAlign: 'left' },
  chevron: { color: palette.accent, fontSize: 22 },
  badge: { alignSelf: 'flex-start', color: palette.gold, backgroundColor: palette.goldBackground, fontWeight: '600', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  pressed: { opacity: 0.65 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metric: { flexBasis: '45%', flexGrow: 1, gap: 3 },
  fullMetric: { flexBasis: '100%' },
  metricValue: { color: palette.ink, fontSize: 19, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { height: 8, backgroundColor: palette.mint, borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: palette.accent, borderRadius: 4 },
  action: { minHeight: 46, borderWidth: 1, borderColor: palette.border, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, alignItems: 'center', justifyContent: 'center' },
  actionPrimary: { backgroundColor: palette.dark, borderColor: palette.dark },
  actionText: { color: palette.accent, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  actionPrimaryText: { color: palette.surface },
  input: { color: palette.ink, fontSize: 16, borderColor: palette.border, borderWidth: 1, backgroundColor: palette.surface, padding: 12, borderRadius: 10, minHeight: 46 },
  inputLabel: { color: palette.ink, fontSize: 15, fontWeight: '700' },
  choiceGroup: { gap: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    borderColor: palette.border, borderWidth: 1, borderRadius: 22,
    minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6,
  },
  selected: { backgroundColor: palette.mint, borderColor: palette.accent },
  choiceText: { fontSize: 14, fontWeight: '600', color: palette.ink },
  error: { color: palette.negative, fontSize: 14 },
});
