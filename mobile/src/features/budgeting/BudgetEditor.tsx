import { useState } from 'react';
import { Text } from 'react-native';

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
  const { styles } = useTheme();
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
  const available = report.categories.filter((c) => !draft[c.id] && c.key !== 'income');
  return <Section title={report.version ? 'Edit budget' : 'Create budget'}>
    {report.categories.map(({ id, name }) => {
      const line = draft[id];
      if (!line) return null;
      return <Card key={id}>
        <Text style={styles.inputLabel}>{name} target ({report.currency})</Text>
        <Input value={line.value} onChangeText={(value) => update(id, { ...line, value })}
          accessibilityLabel={name + ' target'} keyboardType="decimal-pad" editable={!busy}
          placeholder="0" maxLength={24} />
        <ChoiceList label={name + ' section'} selected={line.section} options={choices}
          onSelect={(section) => { if (!busy) update(id, { ...line, section: section as BudgetSection }); }} />
        <Action label={'Remove ' + name} onPress={() => update(id)} disabled={busy} />
      </Card>;
    })}
    {available.length > 0 && <Card>
      <ChoiceList label="Add category" selected=""
        options={available.map((c) => ({ value: c.id, label: 'Add ' + c.name }))}
        onSelect={(id) => { if (!busy) update(id, { section: 'Flexible', value: '' }); }} />
    </Card>}
    {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {failed && <Text accessibilityRole="alert" style={styles.error}>Could not save. Retry or cancel to reload the latest budget.</Text>}
    <Action label={busy ? 'Saving…' : 'Save budget'} disabled={busy || readOnly} emphasis onPress={save} />
    <Action label="Cancel" disabled={busy} onPress={onCancel} />
    {report.version && !readOnly && (confirm ? <Card>
      <Text style={styles.body}>Delete this month’s targets? Your transaction history will be kept.</Text>
      <Action label="Confirm deletion" disabled={busy || readOnly} onPress={onDelete} />
      <Action label="Keep budget" disabled={busy} onPress={() => setConfirm(false)} />
    </Card> : <Action label="Delete budget" disabled={busy} onPress={() => setConfirm(true)} />)}
  </Section>;
}
