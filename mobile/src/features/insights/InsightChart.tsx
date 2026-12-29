import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Rect } from 'react-native-svg';

import { useTheme } from '../../theme/ThemeProvider';
import { formatBalance } from '../../repositories/connected-accounts';
import type { Insights } from '../../repositories/insights';
import { labelMonth, rateLabel } from '../budgeting/model';
import { Amount } from '../../components/ui';
import { average, bars, changeLabel, type Metric } from './model';

const titles = { posted: 'Posted spending', income: 'Income', saved: 'Saved', rate: 'Savings rate' };

export function InsightChart({ report, metric }: { report: Insights; metric: Metric }) {
  const { styles, colors } = useTheme();
  const { months, currency } = report;
  const [selected, select] = useState<number>();
  const [chartWidth, setChartWidth] = useState(0);
  const last = months.length - 1;
  const values = months.map(m => m.totals?.[metric] ?? null);
  const latest = values.map(value => value !== null).lastIndexOf(true);
  const index = selected ?? (values[last - 1] !== null ? last - 1 : Math.max(0, latest));
  const value = values[index];
  const previous = values[index - 1];
  const mean = average(months, metric);
  const isRate = metric === 'rate';
  const format = (amount: string) => isRate ? rateLabel(amount) : formatBalance(amount, currency);
  const label = (i: number) => labelMonth(months[i].month) + (i === last ? ' · In progress' : '');
  const display = (i: number) => values[i] !== null ? format(values[i])
    : months[i].totals ? 'Rate unavailable' : 'No posted activity';
  const { zero, points } = bars(values);
  function inspect(locationX: number) {
    if (chartWidth) select(Math.max(0, Math.min(last, Math.floor(locationX * months.length / chartWidth))));
  }
  const width = 320 / months.length;
  if (latest < 0) return <Text style={styles.muted}>Savings rates require positive posted income.</Text>;

  return <>
    <View style={{ gap: 4 }}>
      <Text style={styles.muted}>{label(index)}</Text>
      <Amount variant="chartAmount">{display(index)}</Amount>
      {index < last && value !== null && previous != null &&
        <Text style={styles.body}>{changeLabel(value, previous, currency, isRate)} vs {labelMonth(months[index - 1].month)}</Text>}
    </View>
    <Pressable accessibilityRole="adjustable" accessibilityLabel={titles[metric] + ' by month'}
      accessibilityValue={{ text: label(index) + ', ' + display(index) }}
      accessibilityHint="Adjust to inspect another month"
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        const step = nativeEvent.actionName === 'increment' ? 1 : -1;
        select(Math.max(0, Math.min(last, index + step)));
      }}
      onPress={event => inspect(event.nativeEvent.locationX)}
      onTouchMove={event => inspect(event.nativeEvent.locationX)}
      onLayout={event => setChartWidth(event.nativeEvent.layout.width)}>
      <Svg width="100%" height={126} viewBox="0 0 320 120" preserveAspectRatio="none" pointerEvents="none">
        <Rect x={index * width + 1} y={0} width={width - 2} height={120} rx={6} fill={colors.primarySoft} />
        <Line x1={0} x2={320} y1={zero} y2={zero} stroke={colors.textMuted} />
        {points.map((y, i) => {
          const x = (i + 0.5) * width;
          const fill = i === last ? colors.warning : colors.primary;
          if (y === null) return <Line key={i} x1={x - 4} x2={x + 4} y1={zero} y2={zero}
            stroke={colors.surface} strokeWidth={4} />;
          if (values[i] === '0') return <Circle key={i} cx={x} cy={zero} r={4} fill={fill} />;
          const height = Math.max(2, Math.abs(y - zero));
          const barWidth = Math.min(38, width * 0.62);
          return <Rect key={i} x={x - barWidth / 2} y={values[i]?.startsWith('-') ? zero : zero - height}
            width={barWidth} height={height} rx={3} fill={fill} opacity={i === index ? 1 : 0.7} />;
        })}
      </Svg>
    </Pressable>
    <View style={local.axis}>
      <Text style={styles.muted}>{labelMonth(months[0].month)}</Text>
      <Text style={styles.muted}>{labelMonth(months[last].month)}</Text>
    </View>
    <Text style={styles.muted}>{mean
      ? 'Average ' + format(mean.value) + ' · ' + mean.count + ' completed month' + (mean.count === 1 ? '' : 's')
      : 'No completed months with data.'}</Text>
    {isRate && <Text style={styles.muted}>Rates require positive income. Changes are in percentage points (pp).</Text>}
  </>;
}

const local = StyleSheet.create({
  axis: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 },
});
