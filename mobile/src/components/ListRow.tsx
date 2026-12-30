import { Link, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { minimumTouchTarget, radius, spacing, typography } from '../theme/styles';
import { useTheme } from '../theme/ThemeProvider';
import { Icon, type IconName } from './Brand';
import { AppText } from './ui';

export function categoryIcon(category?: string | null): IconName {
  const key = category?.toLowerCase() ?? '';
  if (/grocer|shopping/.test(key)) return 'groceries';
  if (/coffee|cafe/.test(key)) return 'coffee';
  if (/dining|restaurant|food/.test(key)) return 'dining';
  if (/transport|auto|gasoline/.test(key)) return 'transport';
  if (/housing|rent|home|mortgage/.test(key)) return 'home';
  if (/subscription|software/.test(key)) return 'calendar';
  if (/utilit|internet|phone/.test(key)) return 'utilities';
  if (/income|paycheck/.test(key)) return 'income';
  if (/invest/.test(key)) return 'budget';
  return 'other';
}

export function IconTile({ name }: { name: IconName }) {
  const { colors } = useTheme();
  return <View style={[local.tile, { backgroundColor: colors.primarySoft }]}><Icon name={name} /></View>;
}

type Props = {
  icon: IconName; title: string; subtitle?: string; value?: string; status?: string;
  positive?: boolean; divider?: boolean; framed?: boolean; children?: ReactNode;
  href?: Href; onPress?: () => void; disabled?: boolean; expanded?: boolean; label?: string;
};

export function ListRow({ icon, title, subtitle, value, status, positive, divider, framed, children,
  href, onPress, disabled, expanded, label }: Props) {
  const { colors, styles } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const stacked = fontScale > 1.3 || (value?.length ?? 0) * 9 * fontScale > Math.min(width, 640) * 0.4;
  const accessibleLabel = label ?? [title, subtitle, status, value].filter(Boolean).join(', ');
  const body = <>
    <IconTile name={icon} />
    <View style={[local.content, divider && { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth }]}>
      <View style={local.line}>
        <View style={[local.text, !stacked && local.line]}>
          <View style={local.text}>
            <AppText variant="rowTitle">{title}</AppText>
            {subtitle && <Text style={[local.caption, { color: colors.textMuted }]}>{subtitle}</Text>}
          </View>
          {(value || status) && <View style={[local.trailing, stacked && local.start]}>
            {value && <Text style={[styles.rowTitle, local.value, { color: positive ? colors.primary : colors.text }]}>{value}</Text>}
            {status && <Text style={[local.caption, { color: colors.warning, fontWeight: '600' }]}>{status}</Text>}
          </View>}
        </View>
        {(href || expanded !== undefined || (onPress && !value)) && <Icon name="chevron" size={16} color={colors.textMuted} />}
      </View>
      {children}
    </View>
  </>;
  const row = [local.row, framed && { backgroundColor: colors.surface, borderColor: colors.border, ...local.frame }];
  const pressable = <Pressable accessibilityLabel={accessibleLabel} accessibilityRole={href ? 'link' : 'button'}
    accessibilityState={{ disabled, expanded }} disabled={disabled} onPress={onPress}
  >
    {({ pressed }) => <View style={[row, (pressed || disabled) && styles.pressed]}>{body}</View>}
  </Pressable>;
  if (href) return <Link href={href} asChild>{pressable}</Link>;
  return onPress ? pressable : <View style={row}>{body}</View>;
}

const local = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: minimumTouchTarget },
  tile: { width: 38, height: 38, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  content: { flex: 1, gap: spacing.xs, paddingVertical: spacing.sm, minHeight: 56, justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  text: { flexGrow: 1, flexShrink: 1, gap: spacing.xs },
  trailing: { alignItems: 'flex-end', gap: spacing.xs, maxWidth: '55%' },
  start: { alignItems: 'flex-start', maxWidth: '100%' },
  value: { fontVariant: ['tabular-nums'] },
  caption: { fontSize: typography.caption + 1, lineHeight: 17 },
  frame: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.card, borderWidth: 1 },
});
