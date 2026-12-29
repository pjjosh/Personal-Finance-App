import { Link, router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, Switch, type SwitchProps, Text, TextInput, type TextInputProps,
  type TextProps, View, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useFinance } from '../features/connect/FinanceProvider';
import { spacing, typography } from '../theme/styles';
import { useTheme } from '../theme/ThemeProvider';
import { BrandMark, Icon } from './Brand';

type TextVariant = 'body' | 'title' | 'sectionTitle' | 'muted' | 'error' | 'rowTitle' | 'heroLabel' | 'heroNote';

export function AppText({ variant = 'body', style, ...props }: TextProps & { variant?: TextVariant }) {
  const { styles } = useTheme();
  return <Text {...props} style={[styles[variant], style]} />;
}

// Accept exact, already formatted values including unknown balances and rates.
export function Amount({ children, variant = 'rowValue', stacked, color }: {
  children: string; color?: string; variant?: 'heroValue' | 'rowValue' | 'metricValue' | 'chartAmount'; stacked?: boolean;
}) {
  const { styles } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  if (variant === 'heroValue') {
    // Keep a sign and its digits together. Grow with Dynamic Type until the
    // card fills, then allow very long amounts to wrap at a readable size.
    const available = Math.min(width, 640) - spacing.page * 4 - 2;
    const fit = available / (Math.max(children.length, 1) * 0.62 * fontScale);
    const size = Math.max(typography.sectionTitle, Math.min(typography.heroAmount, fit));
    return <Text style={[styles.heroValue, { fontSize: size }, color ? { color } : null]}>{children}</Text>;
  }
  return <Text style={[styles[variant], stacked && styles.stackedValue]}>{children}</Text>;
}

export function Screen({ title, subtitle, children, detail = false, branded = false, core = false, action }: {
  title: string; subtitle?: string; children: ReactNode; detail?: boolean; branded?: boolean; core?: boolean; action?: ReactNode;
}) {
  const { online } = useFinance();
  const { fontScale } = useWindowDimensions();
  const { styles } = useTheme();
  return (
    <SafeAreaView edges={detail ? ['top', 'bottom', 'left', 'right'] : ['top', 'left', 'right']} style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, detail && styles.detailContent, core && styles.coreContent]} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <View style={styles.heading}>
          {detail || branded || action ? <View style={styles.sectionHeading}>
            <View style={styles.brandedHeading}>
              {detail && <BackButton onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />}
              {branded && <BrandMark />}
              <AppText accessibilityRole="header" variant="title"
                style={detail && fontScale > 1.7 ? { fontSize: typography.sectionTitle } : undefined}>{title}</AppText>
            </View>
            {action}
          </View> : <AppText accessibilityRole="header" variant="title">{title}</AppText>}
          {subtitle && <AppText variant="muted">{subtitle}</AppText>}
        </View>
        {!online && <StatusBadge>Offline · Saved data only. Changes require a connection.</StatusBadge>}
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function BackButton({ onPress, label = 'Back' }: { onPress: () => void; label?: string }) {
  const { styles } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
    <Icon name="previous" size={26} />
  </Pressable>;
}

export function StatusBadge({ children }: { children: string }) {
  const { styles } = useTheme();
  return <Text style={styles.badge}>{children}</Text>;
}

export function LoadingState({ label, fullScreen = false }: { label: string; fullScreen?: boolean }) {
  const { styles, colors } = useTheme();
  if (fullScreen) return <View style={styles.centered}>
    <ActivityIndicator color={colors.primary} accessibilityLabel={label} />
  </View>;
  return <View style={styles.brandedHeading}>
    <ActivityIndicator accessible={false} color={colors.primary} />
    <AppText variant="muted" style={{ flexShrink: 1 }} accessibilityLiveRegion="polite">{label}</AppText>
  </View>;
}

export function EmptyState({ children }: { children: string }) {
  return <AppText variant="muted">{children}</AppText>;
}

export function ErrorState({ children, retry, retryLabel = 'Retry' }: {
  children: string; retry?: () => void; retryLabel?: string;
}) {
  return <>
    <AppText accessibilityRole="alert" variant="error">{children}</AppText>
    {retry && <Action label={retryLabel} onPress={retry} />}
  </>;
}

export function CacheNotice({ saved, missing = false }: { saved?: number; missing?: boolean }) {
  if (saved) return <AppText variant="muted">Saved on this device · {new Date(saved).toLocaleString()}</AppText>;
  return missing ? <EmptyState>No saved data for this view. Reconnect to load it.</EmptyState> : null;
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const { styles } = useTheme();
  return <View style={styles.section}>
    <View style={styles.sectionHeading}>
      <AppText accessibilityRole="header" variant="sectionTitle">{title}</AppText>
      {action}
    </View>
    {children}
  </View>;
}

export function Card({ children, hero = false }: { children: ReactNode; hero?: boolean }) {
  const { styles } = useTheme();
  return <View style={[styles.card, hero && styles.hero]}>{children}</View>;
}

export function AmountCard({ label, value, note, children }: {
  label: string; value: string; note?: string; children?: ReactNode;
}) {
  return <Card hero>
    <AppText variant="heroLabel">{label}</AppText>
    <Amount variant="heroValue">{value}</Amount>
    {note && <AppText variant="heroNote">{note}</AppText>}
    {children}
  </Card>;
}

export function LinkText({ href, children, replace }: { href: Href; children: string; replace?: boolean }) {
  const { styles } = useTheme();
  return <Link href={href} replace={replace} style={styles.link}>{children}</Link>;
}

export function Row({ title, subtitle, value, badge, href }: {
  title: string; subtitle?: string; value?: string; badge?: string; href?: Href;
}) {
  const { styles } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.35 || (value?.length ?? 0) * fontScale * 10 > width * 0.42;
  const contents = (
    <>
      <View style={stacked ? styles.heading : styles.rowLabel}>
        <AppText variant="rowTitle">{title}</AppText>
        {subtitle && <AppText variant="muted">{subtitle}</AppText>}
        {badge && <StatusBadge>{badge}</StatusBadge>}
      </View>
      {value !== undefined && <Amount stacked={stacked}>{value}</Amount>}
      {href && !stacked && <Icon name="chevron" size={16} />}
    </>
  );
  if (href) {
    return <Link href={href} asChild>
      <Pressable accessibilityRole="link"
        accessibilityLabel={[title, subtitle, badge, value].filter(Boolean).join(', ')}>
        {({ pressed }) => <View style={[styles.row, stacked && styles.stackedRow, pressed && styles.pressed]}>{contents}</View>}
      </Pressable>
    </Link>;
  }
  return <View style={[styles.row, stacked && styles.stackedRow]}>{contents}</View>;
}

export function Metric({ label, value }: { label: string; value: string }) {
  const { styles } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.35 || value.length * fontScale * 12 > (width - 88) / 2;
  return <View style={[styles.metric, stacked && styles.fullMetric]}>
    <AppText variant="muted">{label}</AppText>
    <Amount variant="metricValue">{value}</Amount>
  </View>;
}

export function Progress({ label, basisPoints, over = false, thin = false }: {
  label: string; basisPoints: number; over?: boolean; thin?: boolean;
}) {
  const { styles } = useTheme();
  const bounded = Math.min(10_000, Math.max(0, basisPoints));
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityValue={{ text: `${Math.round(basisPoints / 100)}%` }} style={[styles.track, thin && styles.thinTrack]}>
    <View style={[styles.fill, over && styles.overFill, { width: `${bounded / 100}%` }]} />
  </View>;
}

export function Action({ label, onPress, emphasis = false, destructive = false, disabled = false }: {
  label: string; onPress: () => void; emphasis?: boolean; destructive?: boolean; disabled?: boolean;
}) {
  const { styles } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.action, emphasis && styles.actionPrimary, destructive && styles.destructive, (pressed || disabled) && styles.pressed]}>
    <Text style={[styles.actionText, emphasis && styles.actionPrimaryText, destructive && styles.destructiveText]}>{label}</Text>
  </Pressable>;
}

export function Input({ style, ...props }: TextInputProps) {
  const { styles, colors, mode } = useTheme();
  return <TextInput keyboardAppearance={mode} placeholderTextColor={colors.textMuted} selectionColor={colors.primary}
    style={[styles.input, style]} {...props} />;
}

export function Toggle(props: SwitchProps) {
  const { colors } = useTheme();
  return <Switch trackColor={{ false: colors.textMuted, true: colors.primary }} ios_backgroundColor={colors.textMuted}
    thumbColor={props.value ? colors.onPrimary : colors.surface} hitSlop={8} {...props} />;
}

export function ChoiceList<T extends string>({ label, options, selected, onSelect, disabled = false }: {
  label: string; options: readonly { value: T; label: string }[]; selected: T; disabled?: boolean; onSelect: (value: T) => void;
}) {
  const { styles } = useTheme();
  return <View style={styles.choiceGroup}>
    <Text style={styles.inputLabel}>{label}</Text>
    <View style={styles.choices}>
      {options.map(option => (
        <Pressable key={option.value} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled, selected: selected === option.value }}
          onPress={() => onSelect(option.value)} style={[styles.choice, selected === option.value && styles.selected]}>
          <Text style={styles.choiceText}>{option.label}</Text>
        </Pressable>
      ))}
    </View>
  </View>;
}
