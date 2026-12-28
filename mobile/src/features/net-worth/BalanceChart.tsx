import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Line, Path, Stop } from 'react-native-svg';

import { useTheme } from '../../theme/ThemeProvider';
import { formatBalance } from '../../repositories/connected-accounts';
import type { BalanceReport } from '../../repositories/net-worth';
import { chartPoints, dateLabel, periodChange } from './model';

export function BalanceChart({ report }: { report: BalanceReport }) {
  const { styles, colors } = useTheme();
  const [selected, select] = useState<string>();
  const [width, setWidth] = useState(0);
  const { points, accounts, currency } = report;
  if (!points.length) return <Text style={styles.muted}>No balance history in this period.</Text>;
  if (points.length === 1) return <Text style={styles.muted}>
    First snapshot on {dateLabel(points[0].date)}. The chart will appear after a second day.
  </Text>;

  const plot = chartPoints(points);
  const last = plot.length - 1;
  const selectedIndex = plot.findIndex(p => p.date === selected);
  const index = selectedIndex < 0 ? last : selectedIndex;
  const point = plot[index];
  const label = dateLabel(point.date) + ' · ' + formatBalance(point.amount, currency);
  const change = periodChange(points, accounts);
  const path = plot.map(({ x, y, segment }, i) =>
    (i && plot[i - 1].segment === segment ? 'L' : 'M') + x + ' ' + y).join(' ');
  const gap = plot[0].segment !== plot[last].segment;
  return <View style={{ gap: 6 }}>
    <Text style={styles.rowTitle}>{label}</Text>
    <Text style={styles.muted}>{change === null
      ? 'Partial history · ' + point.included + ' of ' + accounts + ' accounts on this date'
      : (BigInt(change) > 0n ? '+' : '') + formatBalance(change, currency) + ' over displayed period'}</Text>
    {gap && <Text style={styles.muted}>Breaks show missing days or changes in which accounts are included.</Text>}
    <Pressable accessibilityRole="adjustable" accessibilityLabel="Balance by date"
      accessibilityValue={{ text: label }} accessibilityHint="Adjust to inspect another date"
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        const step = nativeEvent.actionName === 'increment' ? 1 : -1;
        select(plot[Math.max(0, Math.min(last, index + step))].date);
      }}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
      onPress={e => {
        if (!width) return;
        const x = e.nativeEvent.locationX * 320 / width;
        select(plot.reduce((a, b) => Math.abs(a.x - x) < Math.abs(b.x - x) ? a : b).date);
      }}>
      <Svg width="100%" height={120} viewBox="0 0 320 120" preserveAspectRatio="none" pointerEvents="none">
        <Defs>
          <LinearGradient id="wash" x1="0%" x2="0%" y1="0%" y2="100%">
            <Stop offset="0" stopColor={colors.primary} stopOpacity=".18" />
            <Stop offset="1" stopColor={colors.primary} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        {[10, 60, 110].map(y => <Line key={y} x1={6} x2={314} y1={y} y2={y} stroke={colors.border} strokeDasharray="3 5" />)}
        {!gap && <Path d={path + ' L314 120 L6 120 Z'} fill="url(#wash)" />}
        <Path d={path} fill="none" stroke={colors.primary} strokeWidth={2.5} strokeLinejoin="round" />
        {gap && plot.map((p, i) => p.segment !== plot[i - 1]?.segment &&
          p.segment !== plot[i + 1]?.segment && <Circle key={p.date} cx={p.x} cy={p.y} r={3} fill={colors.primary} />)}
        <Line x1={point.x} x2={point.x} y1={0} y2={118} stroke={colors.primary} strokeDasharray="3 3" />
        <Circle cx={point.x} cy={point.y} r={5} fill={colors.primary} stroke={colors.surface} strokeWidth={2} />
      </Svg>
    </Pressable>
    <View style={local.row}>
      <Text style={styles.muted}>{dateLabel(plot[0].date)}</Text>
      <Text style={styles.muted}>{dateLabel(plot[last].date)}</Text>
    </View>
  </View>;
}

const local = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
});
