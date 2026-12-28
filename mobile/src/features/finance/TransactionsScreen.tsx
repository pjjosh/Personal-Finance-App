import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../../theme/ThemeProvider';
import { allActivity, validDates, type ActivityFilters } from '../../repositories/activity';
import { getBudgetMonth } from '../../repositories/budgets';
import { getConnectedAccounts } from '../../repositories/connected-accounts';
import { useFinance } from '../connect/FinanceProvider';
import { useConnectedData } from '../connect/use-connected-data';
import { ActivityResults, FeedSelector } from './ActivityResults';
import { minimumTouchTarget, spacing } from '../../theme/styles';
import { Icon } from '../../components/Brand';
import { ListRow } from '../../components/ListRow';
import { Action, AppText, Card, ChoiceList, Screen, Input } from '../../components/ui';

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
  const { styles, colors } = useTheme();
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
  const onReview = (value: boolean) => update({ review: value });
  const ready = valid && !missingOptions && query === merchant;
  return (
    <Screen core title="Activity">
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={[styles.input, styles.brandedHeading, { flex: 1, paddingVertical: 0 }]}>
          <Icon name="search" color={colors.textMuted} size={20} />
          <Input accessibilityLabel="Search merchants" value={search} onChangeText={setSearch}
            style={{ flex: 1, padding: 0, borderWidth: 0 }} placeholder="Search transactions"
            autoCorrect={false} autoCapitalize="none" returnKeyType="search" maxLength={160} />
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={open ? 'Hide filters' : 'Show filters'}
          accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
          style={[styles.action, { width: minimumTouchTarget, paddingHorizontal: 0, backgroundColor: colors.surface },
            !!(open || summary) && styles.selected]}>
          <Icon name="filters" />
        </Pressable>
      </View>
      {!!summary && <AppText variant="muted">{summary}</AppText>}
      {!!(summary || search || review) && <Action label="Clear filters" onPress={clear} />}
      {open && <Card>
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
        <Input accessibilityLabel="From date" autoCapitalize="none" maxLength={10} onChangeText={value => update({ from: value })}
          placeholder="From · YYYY-MM-DD" value={from} />
        <Input accessibilityLabel="Through date" autoCapitalize="none" maxLength={10} onChangeText={value => update({ to: value })}
          placeholder="Through · YYYY-MM-DD" value={to} />
        <Action label="Done" emphasis disabled={!valid} onPress={() => setOpen(false)} />
      </Card>}
      {(open || !!missingOptions) && (accounts.failed || budget.failed) && <>
        <Text style={styles.muted}>Some filters are unavailable. Check your connection.</Text>
        {accounts.online && <Action label="Retry filters" onPress={() => { accounts.reload(); budget.reload(); }} />}
      </>}
      {ready ? <ActivityResults key={JSON.stringify([criteria, accounts.online])} filters={criteria} onReview={onReview} /> : <>
        <FeedSelector filters={criteria} onReview={onReview} />
        {!valid ? <Text accessibilityRole="alert" style={styles.error}>Enter valid dates in YYYY-MM-DD order, with the start before or on the end.</Text>
          : missingOptions ? <AppText variant="muted">Selected filters unavailable. Clear filters to see all transactions.</AppText>
          : <AppText variant="muted">Searching…</AppText>}
      </>}
      <AppText variant="sectionTitle" accessibilityRole="header">Upcoming and recurring</AppText>
      <ListRow framed icon="calendar" title="Manage recurring payments" href="/recurring" />
      <ListRow icon="filters" title="Manage category rules" href="/category-rules" />
    </Screen>
  );
}
