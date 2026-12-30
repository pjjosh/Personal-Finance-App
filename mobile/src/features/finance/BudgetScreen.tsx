import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { type Allocation, type BudgetMonth, changeBudget, getBudgetMonth, sections } from '../../repositories/budgets';
import { type ConnectionMode } from '../../repositories/connected-accounts';
import { BudgetEditor } from '../budgeting/BudgetEditor';
import { BudgetProgress, BudgetLine, MonthlyMetrics } from '../budgeting/Summary';
import { labelMonth, shiftMonth } from '../budgeting/model';
import { useConnectedData } from '../connect/use-connected-data';
import { Icon } from '../../components/Brand';
import { minimumTouchTarget, spacing } from '../../theme/styles';
import { AppText, LoadingState, CacheNotice, Action, Card, Screen } from '../../components/ui';

function MonthButton({ previous, disabled, onPress }: { previous?: boolean; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={previous ? 'Previous month' : 'Next month'}
    disabled={disabled} onPress={onPress}
    style={{ width: minimumTouchTarget, height: minimumTouchTarget, justifyContent: 'center',
      alignItems: 'center', opacity: disabled ? 0.35 : 1 }}>
    <Icon name={previous ? 'previous' : 'chevron'} />
  </Pressable>;
}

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
  // Refresh category labels and choices without replacing a draft's plan version.
  const samePlan = editing && data && editing.mode === state?.mode && editing.report.month === data.month &&
    editing.report.currency === data.currency && editing.report.version === data.version;
  const report = samePlan ? data : editing?.report ?? data;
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
  return <Screen core title="Budget" subtitle={mode === 'sandbox' ? 'Sandbox' : undefined}>
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {failed && <Card>
      {online && <Text accessibilityRole="alert" style={styles.error}>Could not refresh this month. Amounts may be out of date.</Text>}
      <Action label="Retry" onPress={reload} />
      {!report && request.month && <Action label="This month" onPress={() => navigate(null)} />}
    </Card>}
    {!report && !failed && <LoadingState label="Loading budget…" />}
    {report && mode && <>
      <View style={[styles.card, styles.sectionHeading, { padding: 0, flexWrap: 'nowrap' }]}>
        <MonthButton previous disabled={busy || !!editing} onPress={() => navigate(shiftMonth(report.month, -1))} />
        <Text accessibilityRole="header" style={[styles.rowTitle, { flex: 1, textAlign: 'center' }]}>{labelMonth(report.month)}</Text>
        <MonthButton disabled={busy || !!editing} onPress={() => navigate(shiftMonth(report.month, 1))} />
      </View>
      {request.month && !editing && <Action label="This month" disabled={busy} onPress={() => navigate(null)} />}
      {editing ? <BudgetEditor report={report} busy={busy} readOnly={readOnly} failed={saveFailed} onCancel={close}
        onSave={(lines) => save('save_budget', lines)} onDelete={() => save('delete_budget')} /> : <>
        <BudgetProgress report={report} current={!request.month} />
        <View>
          <AppText accessibilityRole="header" variant="sectionTitle">Categories</AppText>
          {[...sections, 'Unbudgeted'].map(section => {
            const lines = report.categories.filter(c => section === 'Unbudgeted' ? !c.section && c.entries : c.section === section);
            if (!lines.length) return null;
            return <View key={section}>
              <AppText variant="muted" accessibilityRole="header" style={{ marginTop: spacing.sm }}>{section}</AppText>
              {lines.map(line => <BudgetLine key={line.id} line={line} report={report} />)}
            </View>;
          })}
          {!report.categories.some(c => c.section || c.entries) && <AppText variant="muted">No targets or spending this month.</AppText>}
        </View>
        <Action label={report.version ? 'Edit budget' : 'Create budget'} disabled={busy || readOnly} emphasis
          onPress={() => { setEditing({ report, mode }); setSaveFailed(false); }} />
        {report.canCopy && <Action label="Copy previous month" disabled={busy || readOnly} onPress={() => save('copy_previous_month')} />}
        {saveFailed && <Text accessibilityRole="alert" style={styles.error}>Could not copy last month. Refresh and try again.</Text>}
        <MonthlyMetrics report={report} showAllocation />
        <Action label="Refresh budget" disabled={busy} onPress={() => { setSaveFailed(false); reload(); }} />
      </>}
    </>}
  </Screen>;
}
