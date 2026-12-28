import { Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import type { BudgetCategory, BudgetMonth } from '../../repositories/budgets';
import { formatBalance } from '../../repositories/connected-accounts';
import { Card, Metric, Progress } from '../../components/ui';
import { rateLabel } from './model';

export function MonthlyMetrics({ report, showAllocation = false }: { report: BudgetMonth; showAllocation?: boolean }) {
  const { styles } = useTheme();
  const money = (amount: string) => formatBalance(amount, report.currency);
  return <Card>
    <View style={styles.metrics}>
      <Metric label="Income" value={money(report.income)} />
      <Metric label="Posted spending" value={money(report.posted)} />
      <Metric label="Saved" value={money(report.saved)} />
      <Metric label="Savings rate" value={rateLabel(report.rate)} />
      {showAllocation && <Metric label="Pending spending" value={money(report.pending)} />}
      {showAllocation && <Metric label="Unallocated budget" value={money(report.unallocated)} />}
    </View>
  </Card>;
}

export function BudgetProgress({ report }: { report: BudgetMonth }) {
  const { styles } = useTheme();
  const money = (amount: string) => formatBalance(amount, report.currency);
  return <Card>
    <Text style={styles.body}>{money(report.committed)} committed{report.version && ' of ' + money(report.target)}</Text>
    {report.progress !== null && <Progress label="Budget committed" basisPoints={Number(report.progress)} />}
    <Text style={styles.muted}>{money(report.pending)} pending{!report.version && ' · No budget set'}</Text>
  </Card>;
}

export function CategoryTotals({ line, currency }: { line: BudgetCategory; currency: string }) {
  const { styles } = useTheme();
  const money = (amount: string) => formatBalance(amount, currency);
  return <>
    {line.progress !== null && <Progress label={line.name + ' committed'} basisPoints={Number(line.progress)} />}
    <Text style={styles.muted}>{money(line.posted)} posted · {money(line.pending)} pending
      {line.target !== null && ' · ' + money(line.target) + ' target'}</Text>
    {line.remaining !== null && <Text style={line.remaining.startsWith('-') ? styles.error : styles.body}>
      {line.remaining.startsWith('-') ? money(line.remaining.slice(1)) + ' over budget' : money(line.remaining) + ' remaining'}
    </Text>}
  </>;
}
