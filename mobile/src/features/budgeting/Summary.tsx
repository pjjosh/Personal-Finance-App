import { Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import type { BudgetCategory, BudgetMonth } from '../../repositories/budgets';
import { formatBalance } from '../../repositories/connected-accounts';
import { ListRow, categoryIcon } from '../../components/ListRow';
import { spacing, typography } from '../../theme/styles';
import { AppText, Amount, Card, Metric, Progress } from '../../components/ui';
import { labelMonth, rateLabel } from './model';

function Breakdown({ line, currency }: { line: BudgetCategory | BudgetMonth; currency: string }) {
  const money = (value: string) => formatBalance(value, currency);
  if (!line.gross || !line.refunds || !line.offsets || (line.offsets === '0' && line.refunds === '0')) return null;
  return <AppText variant="muted">{money(line.gross)} charged · {money(line.refunds)} refunded · {money(line.offsets)} reimbursed</AppText>;
}

export function MonthlyMetrics({ report, showAllocation = false }: { report: BudgetMonth; showAllocation?: boolean }) {
  const { styles, colors } = useTheme();
  const money = (amount: string) => formatBalance(amount, report.currency);
  const detail = <>
    <Breakdown line={report} currency={report.currency} />
    {!!report.unresolvedCount && <ListRow icon="activity" title="Review payments"
      href={{ pathname: '/transactions', params: { review: '1' } }}
      subtitle={money(report.unresolved ?? '0') + ' unassigned this month. Totals include classified activity only.'} />}
  </>;
  if (!showAllocation) {
    return <><View style={[styles.metrics, { gap: spacing.sm }]}>
      {([['Income', report.income], ['Spending', report.posted], ['Net cash flow', report.saved]] as const)
        .map(([label, amount]) => <View key={label} style={[styles.card, {
          flexGrow: 1, minWidth: '30%', maxWidth: '100%', padding: spacing.sm, gap: spacing.xs,
        }]}>
          <Text style={{ color: colors.textMuted, fontSize: typography.caption }}>{label}</Text>
          <Text style={[styles.metricValue, { fontSize: 18 }, label === 'Net cash flow' &&
            { color: amount.startsWith('-') ? colors.negative : colors.primary }]}>{money(amount)}</Text>
        </View>)}
    </View>{detail}</>;
  }
  return <Card>
    <View style={styles.metrics}>
      <Metric label="Income" value={money(report.income)} />
      <Metric label="Posted spending" value={money(report.posted)} />
      <Metric label="Net cash flow" value={money(report.saved)} />
      <Metric label="Savings rate" value={rateLabel(report.rate)} />
      <Metric label="Pending spending" value={money(report.pending)} />
      <Metric label="Unallocated budget" value={money(report.unallocated)} />
    </View>
    {detail}
    {report.rate === null && <AppText variant="muted">Savings rate needs positive posted income.</AppText>}
  </Card>;
}

export function BudgetProgress({ report, preview = false, current = true }: {
  report: BudgetMonth; preview?: boolean; current?: boolean;
}) {
  const { styles, colors } = useTheme();
  const money = (amount: string) => formatBalance(amount, report.currency);
  const remaining = BigInt(report.target) - BigInt(report.committed);
  const over = remaining < 0n;
  const value = money((over ? -remaining : remaining).toString());
  const progress = report.progress !== null && <Progress label="Budget committed" basisPoints={Number(report.progress)}
    over={over} thin={preview} />;
  const committed = money(report.committed) + ' committed';
  if (preview) return <ListRow framed icon="target" href="/budget"
    title={report.version ? value + (over ? ' over budget' : ' left') : 'Create budget'}
    subtitle={report.version ? committed + ' of ' + money(report.target) : committed}
    label={report.version ? value + (over ? ' over budget' : ' left') + ', ' + committed + ' of ' + money(report.target)
      : 'Create budget, ' + committed}>
    {report.version && progress}
  </ListRow>;
  return <View style={[styles.card, { gap: spacing.sm }]}>
    {report.version ? <>
      <AppText variant="muted" style={{ fontWeight: '600' }}>{over ? 'Over budget' :
        current ? 'Remaining this month' : 'Remaining in ' + labelMonth(report.month)}</AppText>
      <Amount variant="heroValue" color={over ? colors.negative : colors.primary}>{value}</Amount>
      <AppText variant="muted">{committed} of {money(report.target)} allocated</AppText>
      {progress}
      <View style={styles.sectionHeading}>
        <AppText variant="muted">{report.progress === null ? 'Zero allocation' : rateLabel(report.progress) + ' used'}</AppText>
        <AppText variant="muted">{money(report.pending)} pending</AppText>
      </View>
    </> : <>
      <AppText variant="sectionTitle">No budget set</AppText>
      <AppText>{committed}</AppText>
      <AppText variant="muted">Set category limits to see what’s left for the selected month.</AppText>
    </>}
  </View>;
}

export function BudgetLine({ line, report }: { line: BudgetCategory; report: BudgetMonth }) {
  const money = (amount: string) => formatBalance(amount, report.currency);
  // Suppress only an all-zero cents suffix in the compact actual / limit pair.
  const compact = (minor: string) => money(minor).replace(/\.00$/, '');
  const used = compact((BigInt(line.posted) + BigInt(line.pending)).toString());
  const over = line.remaining?.startsWith('-');
  const remainder = line.remaining === null ? 'No target' :
    over ? money(line.remaining.slice(1)) + ' over budget' : money(line.remaining) + ' remaining';
  const pending = line.pending !== '0' ? ' · ' + money(line.pending) + ' pending' : '';
  const value = used + (line.target === null ? '' : ' / ' + compact(line.target));
  return <ListRow title={line.name} value={value} icon={categoryIcon(line.key || line.name)}
    href={{ pathname: '/budget-category/[id]', params: { id: line.id, month: report.month } }}
    label={[line.name, value, remainder + pending, line.progress !== null && rateLabel(line.progress) + ' used'].filter(Boolean).join(', ')}>
    {line.progress !== null && <Progress label={line.name + ' committed'} basisPoints={Number(line.progress)} over={over} thin />}
    <AppText variant={over ? 'error' : 'muted'} style={{ fontSize: typography.caption, lineHeight: 16 }}>{remainder + pending}</AppText>
  </ListRow>;
}

export function CategoryTotals({ line, currency }: { line: BudgetCategory; currency: string }) {
  const { colors } = useTheme();
  const money = (amount: string) => formatBalance(amount, currency);
  const over = line.remaining?.startsWith('-');
  const committed = (BigInt(line.posted) + BigInt(line.pending)).toString();
  return <>
    <AppText variant="muted">{line.remaining === null ? 'Committed' : over ? 'Over budget' : 'Remaining'}</AppText>
    <Amount variant="heroValue" color={over ? colors.negative : colors.primary}>
      {money(line.remaining === null ? committed : over ? line.remaining.slice(1) : line.remaining)}
    </Amount>
    {line.target !== null && <AppText>{money(committed)} committed of {money(line.target)} allocated</AppText>}
    {line.progress !== null && <Progress label={line.name + ' committed'} basisPoints={Number(line.progress)} over={over} />}
    <Breakdown line={line} currency={currency} />
    <AppText variant="muted">{money(line.posted)} posted · {money(line.pending)} pending</AppText>
    <AppText variant="muted">{line.target === null ? 'No target' : line.progress === null ? 'Zero allocation' : rateLabel(line.progress) + ' used'}</AppText>
  </>;
}
