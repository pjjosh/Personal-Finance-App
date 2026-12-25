import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, TextInput } from 'react-native';

import { accounts, categories, sampleMonth } from '../fixtures/data';
import { isBudgetExpense } from '../fixtures/model';
import { useFixtures } from '../fixtures/session';
import { Action, Card, ChoiceList, LinkText, palette, Screen, styles, TransactionRow } from './ui';

const pageSize = 8;
const categoryOptions = Object.entries(categories).map(([value, label]) => ({ value, label }));
const accountOptions = accounts.map((account) => ({ value: account.id, label: account.name }));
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

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function TransactionsScreen() {
  const params = useLocalSearchParams<{ account?: string; category?: string; period?: string; scope?: string }>();
  return (
    <TransactionFeed
      key={JSON.stringify([params.account, params.category, params.period, params.scope])}
      initialAccount={accountOptions.find((option) => option.value === params.account)?.value ?? ''}
      initialCategory={categoryOptions.find((option) => option.value === params.category)?.value ?? ''}
      samplePeriod={params.period === sampleMonth.key}
      budgetOnly={params.scope === 'budget'}
    />
  );
}

function TransactionFeed({ initialAccount, initialCategory, samplePeriod, budgetOnly }: {
  initialAccount: string;
  initialCategory: string;
  samplePeriod: boolean;
  budgetOnly: boolean;
}) {
  const { transactions } = useFixtures();
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [account, setAccount] = useState(initialAccount);
  const [category, setCategory] = useState(initialCategory);
  const [status, setStatus] = useState('');
  const [transfer, setTransfer] = useState('');
  const [from, setFrom] = useState(samplePeriod ? sampleMonth.start : '');
  const [to, setTo] = useState(samplePeriod ? sampleMonth.end : '');
  const [expensesOnly, setExpensesOnly] = useState(budgetOnly);
  const [visible, setVisible] = useState(pageSize);
  const hasFilters = Boolean(account || category || status || transfer || from || to || expensesOnly);
  const validRange = (!from || isDate(from)) && (!to || isDate(to)) && (!from || !to || from <= to);
  const query = search.trim().toLowerCase();

  function updateFilter<T>(setter: (value: T) => void, value: T) {
    setter(value);
    setVisible(pageSize);
  }

  const filtered = validRange ? transactions.filter((transaction) => {
    if (account && transaction.accountId !== account) return false;
    if (category && transaction.category !== category) return false;
    if (status && Boolean(transaction.pending) !== (status === 'pending')) return false;
    if (transfer && (transaction.cashflow === 'transfer') !== (transfer === 'only')) return false;
    if (expensesOnly && !isBudgetExpense(transaction)) return false;
    if ((from && transaction.date < from) || (to && transaction.date > to)) return false;
    return transaction.merchant.toLowerCase().includes(query);
  }) : [];

  function clearFilters() {
    setAccount('');
    setCategory('');
    setStatus('');
    setTransfer('');
    setFrom('');
    setTo('');
    setExpensesOnly(false);
    setVisible(pageSize);
  }

  return (
    <Screen title="Transactions" subtitle="Sample activity across your accounts">
      <LinkText href="/connected-activity">View connected activity</LinkText>
      <Card>
        <TextInput
          accessibilityLabel="Search merchants"
          value={search}
          onChangeText={(value) => updateFilter(setSearch, value)}
          placeholder="Search merchants"
          placeholderTextColor={palette.muted}
          style={styles.input}
          autoCorrect={false}
          returnKeyType="search"
        />
        <Action label={filtersOpen ? 'Hide filters' : 'Show filters'} onPress={() => setFiltersOpen(!filtersOpen)} />
        {hasFilters && (
          <>
            <Text style={styles.muted}>
              {[accountOptions.find((option) => option.value === account)?.label,
                categoryOptions.find((option) => option.value === category)?.label,
                statusOptions.find((option) => status && option.value === status)?.label,
                transferOptions.find((option) => transfer && option.value === transfer)?.label,
                from && `From ${from}`, to && `Through ${to}`, expensesOnly && 'Budget spending']
                .filter(Boolean).join(' · ')}
            </Text>
            <Action label="Clear filters" onPress={clearFilters} />
          </>
        )}
        {filtersOpen && (
          <>
            <ChoiceList label="Account" options={[{ value: '', label: 'All accounts' }, ...accountOptions]}
              selected={account} onSelect={(value) => updateFilter(setAccount, value)} />
            <ChoiceList label="Category" options={[{ value: '', label: 'All categories' }, ...categoryOptions]}
              selected={category} onSelect={(value) => updateFilter(setCategory, value)} />
            <ChoiceList label="Status" options={statusOptions} selected={status}
              onSelect={(value) => updateFilter(setStatus, value)} />
            <ChoiceList label="Transfers" options={transferOptions} selected={transfer}
              onSelect={(value) => updateFilter(setTransfer, value)} />
            <Text style={styles.inputLabel}>Date range</Text>
            <TextInput accessibilityLabel="From date" autoCapitalize="none" maxLength={10} onChangeText={(value) => updateFilter(setFrom, value)}
              placeholder="From · YYYY-MM-DD" placeholderTextColor={palette.muted} style={styles.input} value={from} />
            <TextInput accessibilityLabel="Through date" autoCapitalize="none" maxLength={10} onChangeText={(value) => updateFilter(setTo, value)}
              placeholder="Through · YYYY-MM-DD" placeholderTextColor={palette.muted} style={styles.input} value={to} />
          </>
        )}
      </Card>
      {!validRange && <Text accessibilityRole="alert" style={styles.error}>Enter valid dates in YYYY-MM-DD order, with the start before or on the end.</Text>}
      {validRange && (
        <Card>
          {filtered.length === 0 && <Text style={styles.body}>No transactions match your filters.</Text>}
          {filtered.slice(0, visible).map((transaction) => <TransactionRow key={transaction.id} transaction={transaction} />)}
          {filtered.length > visible && <Action label="Load more transactions" onPress={() => setVisible(visible + pageSize)} />}
        </Card>
      )}
    </Screen>
  );
}
