import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Line, Path, Stop } from 'react-native-svg';

import { spacing, typography } from '../../theme/styles';
import { useTheme } from '../../theme/ThemeProvider';
import { formatBalance } from '../../repositories/connected-accounts';
import type { BalanceReport, HistoryRange } from '../../repositories/net-worth';
import { chartPoints, dateLabel, periodChange } from './model';

export function BalanceChart({ report, range }: { report: BalanceReport; range?: HistoryRange }) {
  const { styles, colors } = useTheme();
  const [selected, select] = useState<string>();
  const [width, setWidth] = useState(0);
  const { points, accounts, currency } = report;
  const line = range ? colors.mint : colors.primary;
  const note = range ? styles.heroNote : styles.muted;
  const axis = range ? { color: colors.onHeroMuted, fontSize: typography.caption } : styles.muted;
  if (!points.length) return <Text style={note}>No balance history in this period.</Text>;
  if (points.length === 1) return <Text style={note}>
    First snapshot on {dateLabel(points[0].date)}{range && ' · ' + formatBalance(points[0].amount, currency)}. The chart will appear after a second day.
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
  function selectNearest(locationX: number) {
    if (!width) return;
    const x = locationX * 320 / width;
    select(plot.reduce((a, b) => Math.abs(a.x - x) < Math.abs(b.x - x) ? a : b).date);
  }
  const delta = change === null ? null : (BigInt(change) > 0n ? '+' : '') + formatBalance(change, currency);
  const sameYear = plot[0].date.slice(0, 4) === plot[last].date.slice(0, 4);
  const shortDate = (day: string) => dateLabel(day).replace(/, \d{4}$/, '');
  return <View style={{ gap: spacing.xs }}>
    {(!range || selected) && <Text style={range ? styles.heroNote : styles.rowTitle}>{label}</Text>}
    <Text style={range ? { color: colors.mint, fontSize: typography.support, fontWeight: '600' } : note}>
      {delta === null ? 'Partial history · ' + point.included + ' of ' + accounts + ' accounts on ' + dateLabel(point.date)
        : delta + (range ? ' · ' + (range === 'All' ? 'All history' : range) : ' over displayed period')}
    </Text>
    {gap && <Text style={note}>Breaks show missing days or changes in which accounts are included.</Text>}
    <Pressable accessibilityRole="adjustable" accessibilityLabel="Balance by date"
      accessibilityValue={{ text: label }} accessibilityHint="Adjust to inspect another date"
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        const step = nativeEvent.actionName === 'increment' ? 1 : -1;
        select(plot[Math.max(0, Math.min(last, index + step))].date);
      }}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
      onTouchMove={range ? event => selectNearest(event.nativeEvent.locationX) : undefined}
      onPress={event => selectNearest(event.nativeEvent.locationX)}>
      <Svg width="100%" height={range ? 86 : 120} viewBox="0 0 320 120" preserveAspectRatio="none" pointerEvents="none">
        <Defs>
          <LinearGradient id="wash" x1="0%" x2="0%" y1="0%" y2="100%">
            <Stop offset="0" stopColor={line} stopOpacity=".18" />
            <Stop offset="1" stopColor={line} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        {[10, 60, 110].map(y => <Line key={y} x1={6} x2={314} y1={y} y2={y} stroke={range ? colors.onHeroMuted : colors.border} strokeOpacity={range ? 0.23 : 1} strokeDasharray="3 5" />)}
        {!gap && <Path d={path + ' L314 120 L6 120 Z'} fill="url(#wash)" />}
        <Path d={path} fill="none" stroke={line} strokeWidth={2.5} strokeLinejoin="round" />
        {gap && plot.map((p, i) => p.segment !== plot[i - 1]?.segment &&
          p.segment !== plot[i + 1]?.segment && <Circle key={p.date} cx={p.x} cy={p.y} r={3} fill={line} />)}
        <Line x1={point.x} x2={point.x} y1={0} y2={118} stroke={line} strokeDasharray="3 3" />
        <Circle cx={point.x} cy={point.y} r={5} fill={line} stroke={range ? colors.hero : colors.surface} strokeWidth={2} />
      </Svg>
    </Pressable>
    <View style={local.row}>
      <Text style={axis}>{range && sameYear ? shortDate(plot[0].date) : dateLabel(plot[0].date)}</Text>
      {range && sameYear && plot.length > 2 && <Text style={axis}>{shortDate(plot[Math.floor(last / 2)].date)}</Text>}
      <Text style={axis}>{range && sameYear ? shortDate(plot[last].date) : dateLabel(plot[last].date)}</Text>
    </View>
  </View>;
}

const local = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
});
