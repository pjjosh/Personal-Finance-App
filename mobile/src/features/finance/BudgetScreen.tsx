import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { type Allocation, type BudgetMonth, changeBudget, getBudgetMonth, sections } from '../../repositories/budgets';
import { type ConnectionMode } from '../../repositories/connected-accounts';
import { BudgetEditor } from '../budgeting/BudgetEditor';
import { BudgetProgress, CategoryTotals, MonthlyMetrics } from '../budgeting/Summary';
import { labelMonth, rateLabel, shiftMonth } from '../budgeting/model';
import { useConnectedData } from '../connect/use-connected-data';
import { CacheNotice, Action, Card, Row, Screen, Section } from '../../components/ui';

export function BudgetScreen() {
  const { styles } = useTheme();
  // Keep a refresh for the same month visible, but never reuse a different
  // month's data or the pre-save version while a new request is pending.
  const [request, setRequest] = useState<{ month: string | null }>({ month: null });
  const read = useCallback((mode: ConnectionMode, signal: AbortSignal) =>
    getBudgetMonth(mode, signal, request.month), [request]);
  const { data, failed, state, reload, readOnly, changed, cached, fetchedAt, online } =
    useConnectedData(['budget', request.month], read);
  const [editing, setEditing] = useState<{ report: BudgetMonth; mode: ConnectionMode }>();
  const [busy, setBusy] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const report = editing?.report ?? data;
  const mode = editing?.mode ?? state?.mode;
  function close() {
    setEditing(undefined);
    setSaveFailed(false);
    setRequest({ month: request.month });
  }
  async function save(action: 'save_budget' | 'copy_previous_month' | 'delete_budget', lines?: Allocation[]) {
    if (!mode || !report || busy || readOnly || state?.mode !== mode) return;
    setBusy(true);
    setSaveFailed(false);
    try {
      await changeBudget(mode, report, action, lines);
      changed?.('budget');
      close();
    } catch {
      setSaveFailed(true);
    } finally {
      setBusy(false);
    }
  }
  function navigate(value: string | null) {
    setSaveFailed(false);
    setRequest({ month: value });
  }
  return <Screen title="Budget" subtitle={mode && (mode === 'production' ? 'Connected' : 'Sandbox')}>
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {failed && <Card>
      {online && <Text accessibilityRole="alert" style={styles.error}>Could not refresh this month. Amounts may be out of date.</Text>}
      <Action label="Retry" onPress={reload} />
      {!report && request.month && <Action label="This month" onPress={() => navigate(null)} />}
    </Card>}
    {!report && !failed && <Text style={styles.muted}>Loading budget…</Text>}
    {report && mode && <>
      <Section title={labelMonth(report.month)}>
        {!editing && <View style={styles.choices}>
          <Action label="Previous month" disabled={busy} onPress={() => navigate(shiftMonth(report.month, -1))} />
          {request.month && <Action label="This month" disabled={busy} onPress={() => navigate(null)} />}
          <Action label="Next month" disabled={busy} onPress={() => navigate(shiftMonth(report.month, 1))} />
        </View>}
      </Section>
      {editing ? <BudgetEditor report={report} busy={busy} readOnly={readOnly} failed={saveFailed} onCancel={close}
        onSave={(lines) => save('save_budget', lines)} onDelete={() => save('delete_budget')} /> : <>
        <MonthlyMetrics report={report} showAllocation />
        <BudgetProgress report={report} />
        <Action label={report.version ? 'Edit budget' : 'Create budget'} disabled={busy || readOnly} emphasis
          onPress={() => { setEditing({ report, mode }); setSaveFailed(false); }} />
        {report.canCopy && <Action label="Copy previous month" disabled={busy || readOnly} onPress={() => save('copy_previous_month')} />}
        {saveFailed && <Text accessibilityRole="alert" style={styles.error}>Could not copy last month. Refresh and try again.</Text>}
        {[...sections, 'Unbudgeted'].map((section) => {
          const lines = report.categories.filter((c) => section === 'Unbudgeted' ? !c.section && c.entries : c.section === section);
          if (!lines.length) return null;
          return <Section key={section} title={section}>
            {lines.map((line) => <Card key={line.id}>
              <Row title={line.name} value={line.progress === null ? undefined : rateLabel(line.progress)}
                href={{ pathname: '/budget-category/[id]', params: { id: line.id, month: report.month } }} />
              <CategoryTotals line={line} currency={report.currency} />
            </Card>)}
          </Section>;
        })}
        <Action label="Refresh budget" disabled={busy} onPress={() => { setSaveFailed(false); reload(); }} />
      </>}
    </>}
  </Screen>;
}
