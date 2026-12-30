import { useState } from 'react';
import { Text, View } from 'react-native';

import { categoryIcon, ListRow } from '../../components/ListRow';
import { Action, CacheNotice, Card, Input, LoadingState, Screen, Section } from '../../components/ui';
import { type Category, type CategoryAction, type CategoryOption, changeCategory, DuplicateCategory, getCategories } from '../../repositories/categories';
import type { ConnectionMode } from '../../repositories/connected-accounts';
import { useTheme } from '../../theme/ThemeProvider';
import { useFinance } from '../connect/FinanceProvider';
import { useConnectedData } from '../connect/use-connected-data';

type FormProps = {
  item: Category | null; mode: ConnectionMode; cancel: () => void;
  saved: (option: CategoryOption) => void; inline?: boolean;
};

export function CategoryForm({ item, mode, cancel, saved, inline }: FormProps) {
  const { styles } = useTheme();
  const { store } = useFinance();
  const [name, setName] = useState(item?.name ?? '');
  const [archive, setArchive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = name.trim().replace(/\s+/gu, ' ');
  const restore = !!item?.archived_at;
  async function submit(action: CategoryAction) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await changeCategory(mode, action, item, archive || restore ? undefined : label);
      saved({ value: result.id, label: result.name });
      store?.changed(inline ? 'newCategory' : 'ledger');
    } catch (e) {
      setBusy(false);
      setError(e instanceof DuplicateCategory ? 'That name is already in use. Check archived categories too.' :
        'Could not save the category. Check your connection or cancel and refresh before trying again.');
    }
  }

  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.sectionTitle}>
      {archive ? 'Archive ' + item?.name + '?' : restore ? 'Restore ' + item?.name + '?' : item ? 'Edit category' : 'New category'}
    </Text>
    {archive || restore ? <>
      <Text style={styles.body}>{archive
        ? 'Past spending, targets and reimbursements stay in place. New imports skip rules for this category. Copied budgets omit it.'
        : 'This category will be available again in editors and enabled rules. Restoring it leaves existing transactions unchanged.'}</Text>
      <Action disabled={busy} label={archive ? 'Confirm archive' : 'Restore category'} emphasis
        onPress={() => submit(archive ? 'archive_category' : 'restore_category')} />
    </> : <>
      <Input editable={!busy} accessibilityLabel="Category name" placeholder="Category name" value={name}
        maxLength={60} onChangeText={value => { setName(value); setError(''); }} />
      <Text style={styles.muted}>{item ? 'Renaming updates the label everywhere, including previous months.' :
        inline ? 'This creates a category now. Save the transaction separately to apply it.' :
          'Use this category for transactions, targets, rules and reimbursements.'}</Text>
      <Action disabled={busy || !label || label === item?.name} label={item ? 'Save name' : 'Create category'}
        emphasis onPress={() => submit(item ? 'rename_category' : 'create_category')} />
      {item && <Action disabled={busy} label="Archive category" onPress={() => { setError(''); setArchive(true); }} />}
    </>}
    {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    <Action disabled={busy} label="Cancel" onPress={cancel} />
  </View>;
}

export function CategoriesScreen() {
  const { styles } = useTheme();
  const { data, state, failed, readOnly, online, cached, fetchedAt, reload } = useConnectedData(['catalog'], getCategories);
  const [editing, setEditing] = useState<Category | null>();
  function group(archived: boolean) {
    const rows = data?.filter(item => !!item.archived_at === archived);
    if (!rows?.length) return null;
    return <Section title={archived ? 'Archived' : 'Active'}>
      {rows.map((item, index) => {
        const system = ['income', 'uncategorized'].includes(item.category_key);
        return <ListRow key={item.id} icon={categoryIcon(item.name)} title={item.name} divider={index < rows.length - 1}
          subtitle={system ? 'System category' : archived ? 'Archived' : undefined}
          onPress={system || readOnly ? undefined : () => setEditing(item)} />;
      })}
    </Section>;
  }
  return <Screen title="Manage Categories" detail>
    <CacheNotice saved={cached ? fetchedAt : undefined} missing={!online && failed} />
    {failed && online && <Card>
      <Text accessibilityRole="alert" style={styles.error}>Unable to refresh categories.</Text>
      <Action label="Retry" onPress={reload} />
    </Card>}
    {!data && !failed && <LoadingState label="Loading categories…" />}
    {data && state && (editing !== undefined && !readOnly ?
      <Card><CategoryForm mode={state.mode} item={editing} saved={() => setEditing(undefined)}
        cancel={() => { setEditing(undefined); reload(); }} /></Card> :
      <>
        <Action disabled={readOnly} label="New category" emphasis onPress={() => setEditing(null)} />
        {readOnly && <Text style={styles.muted}>Refresh online to manage categories.</Text>}
        {group(false)}
        {group(true)}
      </>)}
  </Screen>;
}
