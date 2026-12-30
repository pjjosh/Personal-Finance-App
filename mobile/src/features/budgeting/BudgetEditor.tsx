import { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import { categoryIcon, IconTile } from '../../components/ListRow';
import { formatBalance } from '../../repositories/connected-accounts';
import { useTheme } from '../../theme/ThemeProvider';
import { type Allocation, type BudgetMonth, type BudgetSection, sections } from '../../repositories/budgets';
import { Action, Card, ChoiceList, Section, Input } from '../../components/ui';
import { parseTarget, targetInput } from './model';

type Draft = { section: BudgetSection; value: string };
const choices = sections.map((value) => ({ value, label: value }));

export function BudgetEditor({ report, busy, readOnly, onSave, onCancel, onDelete, failed }: {
  report: BudgetMonth;
  busy: boolean;
  readOnly: boolean;
  onSave: (lines: Allocation[]) => void;
  onCancel: () => void;
  onDelete: () => void;
  failed: boolean;
}) {
  const { styles, colors } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const stack = fontScale > 1.25 || width < 365;
  const [draft, setDraft] = useState<Record<string, Draft>>(() => {
    const initial: Record<string, Draft> = {};
    for (const line of report.categories) {
      if (line.section && line.target !== null) {
        initial[line.id] = { section: line.section, value: targetInput(line.target, report.currency) };
      }
    }
    return initial;
  });
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  function update(id: string, line?: Draft) {
    const next = { ...draft };
    if (line) next[id] = line;
    else delete next[id];
    setDraft(next);
    setError('');
    setConfirm(false);
  }
  function save() {
    const lines: Allocation[] = [];
    for (const [category, { value, section }] of Object.entries(draft)) {
      const target = parseTarget(value, report.currency);
      if (target === null) {
        setError('Enter a valid nonnegative amount for ' + report.categories.find((c) => c.id === category)?.name + '.');
        return;
      }
      lines.push({ category, target, section });
    }
    if (!lines.length) return setError('Add at least one category to save a budget.');
    onSave(lines);
  }
  const total = Object.values(draft).reduce<bigint | undefined>((sum, line) => {
    const amount = parseTarget(line.value, report.currency);
    return sum === undefined || amount === null ? undefined : sum + BigInt(amount);
  }, 0n);
  const available = report.categories.filter((c) => !draft[c.id] && !c.archived && c.key !== 'income');
  return <Section title={report.version ? 'Edit budget' : 'Create budget'}>
    <Text style={styles.muted}>Set monthly targets in {report.currency}. Enter zero to keep a category with no allocation.</Text>
    {report.categories.map(({ id, name, archived }) => {
      const line = draft[id];
      if (!line) return null;
      return <Card key={id}>
        <View style={stack ? styles.section : styles.brandedHeading}>
          <View style={[styles.brandedHeading, !stack && { flex: 1 }]}>
            <IconTile name={categoryIcon(name)} />
            <Text style={[styles.inputLabel, { flexShrink: 1 }]}>{name}{archived && ' · Archived'}</Text>
          </View>
          <Input value={line.value} onChangeText={(value) => update(id, { ...line, value })}
            accessibilityLabel={name + ' target'} accessibilityHint={'Amount in ' + report.currency}
            keyboardType="decimal-pad" editable={!busy} placeholder={report.currency} maxLength={24}
            style={{ textAlign: 'right', fontVariant: ['tabular-nums'], minWidth: 112, maxWidth: stack ? '100%' : '52%' }} />
        </View>
        <ChoiceList disabled={busy} label={name + ' section'} selected={line.section} options={choices}
          onSelect={(section) => { if (!busy) update(id, { ...line, section: section as BudgetSection }); }} />
        <Action label={'Remove ' + name} onPress={() => update(id)} disabled={busy} />
      </Card>;
    })}
    {available.length > 0 && <Card>
      <ChoiceList disabled={busy} label="Add category" selected=""
        options={available.map((c) => ({ value: c.id, label: 'Add ' + c.name }))}
        onSelect={(id) => { if (!busy) update(id, { section: 'Flexible', value: '' }); }} />
    </Card>}
    <View style={styles.softPanel}>
      <Text style={styles.rowTitle}>Total allocated</Text>
      <Text accessibilityLiveRegion="polite" style={[styles.metricValue, { color: colors.primary }]}>
        {total === undefined ? 'Check target amounts' : formatBalance(total.toString(), report.currency)}
      </Text>
    </View>
    {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {failed && <Text accessibilityRole="alert" style={styles.error}>Could not save. Retry or cancel to reload the latest budget.</Text>}
    <Action label={busy ? 'Saving…' : 'Save budget'} disabled={busy || readOnly} emphasis onPress={save} />
    <Action label="Cancel" disabled={busy} onPress={onCancel} />
    {report.version && !readOnly && (confirm ? <Card>
      <Text style={styles.body}>Delete this month’s targets? Your transaction history will be kept.</Text>
      <Action destructive label="Confirm deletion" disabled={busy || readOnly} onPress={onDelete} />
      <Action label="Keep budget" disabled={busy} onPress={() => setConfirm(false)} />
    </Card> : <Action destructive label="Delete budget" disabled={busy} onPress={() => setConfirm(true)} />)}
  </Section>;
}
