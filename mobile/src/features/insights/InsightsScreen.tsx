import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { type ConnectionMode, formatBalance } from '../../repositories/connected-accounts';
import { getInsights, type Insights, type Range, ranges } from '../../repositories/insights';
import { labelMonth } from '../budgeting/model';
import { useConnectedData } from '../connect/use-connected-data';
import { Action, CacheNotice, Card, ChoiceList, Row, Screen, Section } from '../../components/ui';
import { dateLabel } from '../net-worth/model';
import { InsightChart } from './InsightChart';
import { changeLabel } from './model';

const periods = ranges.map(n => ({ value: String(n), label: n + 'M' }));
const metrics = [
  { value: 'saved', label: 'Saved' },
  { value: 'income', label: 'Income' },
  { value: 'rate', label: 'Savings rate' },
] as const;

export function InsightsScreen() {
  const { styles } = useTheme();
  const [range, setRange] = useState<Range>(6);
  const [metric, setMetric] = useState<typeof metrics[number]['value']>('saved');
  const read = useCallback((mode: ConnectionMode, signal: AbortSignal) => getInsights(mode, signal, range), [range]);
  const { data, state, online, failed, cached, fetchedAt, reload } = useConnectedData(['insights', range], read);
  const hasHistory = data?.months.some(m => m.totals);
  return <Screen title="Insights" detail subtitle={data &&
    [state?.mode === 'sandbox' ? 'Sandbox' : 'Connected', data.currency, dateLabel(data.today)].join(' · ')}>
    <ChoiceList label="Period" selected={String(range)} options={periods} onSelect={v => setRange(Number(v) as Range)} />
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {failed && online && <Card>
      <Text accessibilityRole="alert" style={styles.error}>Could not refresh insights. Saved amounts may be out of date.</Text>
      <Action label="Retry" onPress={reload} />
    </Card>}
    {!data && !failed && <Text style={styles.muted}>Loading insights…</Text>}
    {data && !hasHistory && <Card>
      <Text style={styles.body}>No posted income or spending in this period.</Text>
    </Card>}
    {data && hasHistory && <>
      <Text style={styles.muted}>Tap a month to inspect it. Gold marks the month in progress. Dots mark zero and gaps indicate missing values.</Text>
      <Section title="Posted spending">
        <Card><InsightChart key={data.today + range} report={data} metric="posted" /></Card>
      </Section>
      <Section title="Savings">
        <Card>
          <ChoiceList label="Show" options={metrics} selected={metric}
            onSelect={v => setMetric(v as typeof metric)} />
          <InsightChart key={data.today + range} report={data} metric={metric} />
        </Card>
      </Section>
      <Text style={styles.muted}>Monthly averages and comparisons use completed months with posted activity.
        Imported history may cover only part of a month.</Text>
      <CategoryChanges report={data} />
      <RecurringChanges report={data} />
    </>}
    {data && online && !failed && <Action label="Refresh insights" onPress={reload} />}
  </Screen>;
}

function CategoryChanges({ report }: { report: Insights }) {
  const { styles } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const { months, categories, currency } = report;
  const previous = months[months.length - 3].month;
  const latest = months[months.length - 2].month;
  return <Section title="Category changes">
    <Text style={styles.muted}>{labelMonth(previous)} → {labelMonth(latest)}</Text>
    {!categories ? <Text style={styles.muted}>Both months need posted activity for a comparison.</Text>
      : !categories.length ? <Text style={styles.muted}>No change in posted category spending.</Text>
      : (expanded ? categories : categories.slice(0, 3)).map(item => <Card key={item.id}>
        <Text style={styles.rowTitle}>{item.name}</Text>
        <Text style={styles.body}>{changeLabel(item.latest, item.previous, currency)}</Text>
        {[previous, latest].map(month => <Row key={month} title={labelMonth(month)}
          value={formatBalance(month === latest ? item.latest : item.previous, currency)}
          href={{ pathname: '/budget-category/[id]', params: { id: item.id, month } }} />)}
      </Card>)}
    {categories && categories.length > 3 && <Action
      label={expanded ? 'Show top 3 changes' : 'Show all ' + categories.length + ' changes'}
      onPress={() => setExpanded(!expanded)} />}
  </Section>;
}

function RecurringChanges({ report }: { report: Insights }) {
  const { styles } = useTheme();
  const { recurring, currency } = report;
  return <Section title="Recurring expenses">
    <Text style={styles.muted}>Last two posted payments for confirmed schedules with a payment in this period.
      A change can reflect a variable bill.</Text>
    {!recurring.length ? <Text style={styles.muted}>No changes found in comparable payments.</Text>
      : recurring.map(item => <Card key={item.id}>
        <Row title={item.name} subtitle={item.account} value={changeLabel(item.latest, item.previous, currency)}
          href={{ pathname: '/recurring-stream/[id]', params: { id: item.id } }} />
        <View style={{ gap: 4 }}>
          <Text style={styles.muted}>{dateLabel(item.previousDate)} · {formatBalance(item.previous, currency)}</Text>
          <Text style={styles.body}>{dateLabel(item.latestDate)} · {formatBalance(item.latest, currency)}</Text>
        </View>
      </Card>)}
    {recurring.length === 20 && <Text style={styles.muted}>Showing the 20 most recent changes.</Text>}
  </Section>;
}
