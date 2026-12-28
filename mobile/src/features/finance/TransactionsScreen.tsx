import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Text, TextInput } from 'react-native';

import { allActivity, validDates, type ActivityFilters } from '../../repositories/activity';
import { getBudgetMonth } from '../../repositories/budgets';
import { getConnectedAccounts } from '../../repositories/connected-accounts';
import { useFinance } from '../connect/FinanceProvider';
import { useConnectedData } from '../connect/use-connected-data';
import { ActivityResults } from './ActivityResults';
import { Action, Card, ChoiceList, LinkText, palette, Screen, styles } from './ui';

const statusOptions = [
  { value: '', label: 'Any status' },
  { value: 'posted', label: 'Posted' },
  { value: 'pending', label: 'Pending' },
];
const transferOptions = [
  { value: '', label: 'Include transfers' },
  { value: 'exclude', label: 'Hide transfers' },
  { value: 'only', label: 'Transfers only' },
];

export function TransactionsScreen() {
  const { account } = useLocalSearchParams<{ account?: string }>();
  const { linkRevision } = useFinance();
  const initialAccount = typeof account === 'string' ? account : '';
  return <TransactionFeed key={JSON.stringify([initialAccount, linkRevision])} initialAccount={initialAccount} />;
}

function TransactionFeed({ initialAccount }: { initialAccount: string }) {
  const accounts = useConnectedData(['accounts'], getConnectedAccounts);
  // The month report includes the owner's full category list and reporting currency.
  const budget = useConnectedData(['budget', null], getBudgetMonth);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [merchant, setMerchant] = useState('');
  const [budgetOnly, setBudgetOnly] = useState(false);
  const [filters, setFilters] = useState({ ...allActivity, account: initialAccount });
  const { account, category, status, transfers, from, to, review } = filters;
  const accountOptions = accounts.data?.map(a => ({ value: a.id, label: a.name })) ?? [];
  const categoryOptions = budget.data?.categories.map(c => ({ value: c.id, label: c.name })) ?? [];
  const selectedAccount = accountOptions.find(option => option.value === account);
  const selectedCategory = budget.data?.categories.find(c => c.id === category);
  const budgetCurrency = budgetOnly ? budget.data?.currency : '';
  const uncategorized = budgetOnly && selectedCategory?.key === 'uncategorized';
  const criteria = useMemo(() => ({ ...filters, merchant, budgetCurrency: budgetCurrency ?? '', uncategorized }),
    [filters, merchant, budgetCurrency, uncategorized]);

  const query = search.trim().toLowerCase();
  useEffect(() => {
    const timer = setTimeout(() => setMerchant(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  function update(patch: Partial<ActivityFilters>) {
    setFilters(current => ({ ...current, ...patch }));
  }

  function clear() {
    setSearch('');
    setMerchant('');
    setBudgetOnly(false);
    setFilters(allActivity);
  }

  const summary = [
    account && (selectedAccount?.label ?? 'Selected account'),
    category && (selectedCategory?.name ?? 'Selected category'),
    status && statusOptions.find(option => option.value === status)?.label,
    transfers && transferOptions.find(option => option.value === transfers)?.label,
    from && 'From ' + from, to && 'Through ' + to, budgetOnly && 'Budget spending',
  ].filter(Boolean).join(' · ');
  const missingOptions = (account && !selectedAccount) || (category && !selectedCategory) || (budgetOnly && !budgetCurrency);
  const valid = validDates(filters);
  return (
    <Screen title="Transactions">
      <ChoiceList label="Show" selected={review ? 'review' : 'all'}
        options={[{ value: 'all', label: 'All activity' }, { value: 'review', label: 'Needs review' }]}
        onSelect={value => update({ review: value === 'review' })} />
      <Card>
        <TextInput accessibilityLabel="Search merchants" value={search} onChangeText={setSearch}
          placeholder="Search merchants" placeholderTextColor={palette.muted} style={styles.input}
          autoCorrect={false} returnKeyType="search" maxLength={160} />
        <Action label={open ? 'Hide filters' : 'Show filters'} onPress={() => setOpen(!open)} />
        {!!summary && <Text style={styles.muted}>{summary}</Text>}
        {!!(summary || search || review) && <Action label="Clear filters" onPress={clear} />}
        {open && <>
          <ChoiceList label="Account" options={[{ value: '', label: 'All accounts' }, ...accountOptions]}
            selected={account} onSelect={value => update({ account: value })} />
          <ChoiceList label="Category" options={[{ value: '', label: 'All categories' }, ...categoryOptions]}
            selected={category} onSelect={value => update({ category: value })} />
          <ChoiceList label="Status" options={statusOptions} selected={status}
            onSelect={value => update({ status: value as ActivityFilters['status'] })} />
          <ChoiceList label="Transfers" options={transferOptions} selected={transfers}
            onSelect={value => update({ transfers: value as ActivityFilters['transfers'] })} />
          <ChoiceList label="Scope" selected={budgetOnly ? 'budget' : 'all'}
            options={[{ value: 'all', label: 'All transactions' }, { value: 'budget', label: 'Budget spending' }]}
            onSelect={value => setBudgetOnly(value === 'budget')} />
          <Text style={styles.inputLabel}>Date range</Text>
          <TextInput accessibilityLabel="From date" autoCapitalize="none" maxLength={10} onChangeText={value => update({ from: value })}
            placeholder="From · YYYY-MM-DD" placeholderTextColor={palette.muted} style={styles.input} value={from} />
          <TextInput accessibilityLabel="Through date" autoCapitalize="none" maxLength={10} onChangeText={value => update({ to: value })}
            placeholder="Through · YYYY-MM-DD" placeholderTextColor={palette.muted} style={styles.input} value={to} />
        </>}
        {(open || !!missingOptions) && (accounts.failed || budget.failed) && <>
          <Text style={styles.muted}>Some filters are unavailable. Check your connection.</Text>
          {accounts.online && <Action label="Retry filters" onPress={() => { accounts.reload(); budget.reload(); }} />}
        </>}
      </Card>
      <LinkText href="/recurring">Manage recurring activity</LinkText>
      <LinkText href="/category-rules">Manage category rules</LinkText>
      {!valid ? <Text accessibilityRole="alert" style={styles.error}>Enter valid dates in YYYY-MM-DD order, with the start before or on the end.</Text>
        : missingOptions ? <Text style={styles.muted}>Selected filters unavailable. Clear filters to see all transactions.</Text>
        : query !== merchant ? <Text style={styles.muted}>Searching…</Text>
        : <ActivityResults key={JSON.stringify([criteria, accounts.online])} filters={criteria} />}
    </Screen>
  );
}
