import { useLocalSearchParams } from 'expo-router';
import { type ComponentRef, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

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
import { Action, AppText, BackButton, ChoiceList, Screen, Input } from '../../components/ui';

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
  const { account, review } = useLocalSearchParams<{ account?: string; review?: string }>();
  const { linkRevision } = useFinance();
  const initialAccount = typeof account === 'string' ? account : '';
  return <TransactionFeed key={JSON.stringify([initialAccount, review, linkRevision])} initialAccount={initialAccount} initialReview={review === '1'} />;
}

function TransactionFeed({ initialAccount, initialReview }: { initialAccount: string; initialReview: boolean }) {
  const { styles, colors } = useTheme();
  const accounts = useConnectedData(['accounts'], getConnectedAccounts);
  // The month report includes the owner's full category list and reporting currency.
  const budget = useConnectedData(['budget', null], getBudgetMonth);
  const trigger = useRef<ComponentRef<typeof Pressable>>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [merchant, setMerchant] = useState('');
  const [budgetOnly, setBudgetOnly] = useState(false);
  const [filters, setFilters] = useState({ ...allActivity, account: initialAccount, review: initialReview });
  const { account, category, status, transfers, from, to, review } = filters;
  const accountOptions = accounts.data?.map(a => ({ value: a.id, label: a.name })) ?? [];
  const categoryOptions = budget.data?.categories.map(c => ({ value: c.id, label: c.archived ? c.name + ' · Archived' : c.name })) ?? [];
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
  const onReview = (value: boolean) => update({ review: value });
  const unavailable = (accounts.failed || budget.failed) && <>
    <Text accessibilityRole="alert" style={styles.error}>Some filters are unavailable. Check your connection.</Text>
    {accounts.online && <Action label="Retry filters" onPress={() => { accounts.reload(); budget.reload(); }} />}
  </>;
  const ready = !missingOptions && query === merchant;
  return (
    <Screen core title="Activity">
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={[styles.input, styles.brandedHeading, { flex: 1, paddingVertical: 0 }]}>
          <Icon name="search" color={colors.textMuted} size={20} />
          <Input accessibilityLabel="Search merchants" value={search} onChangeText={setSearch}
            style={{ flex: 1, padding: 0, borderWidth: 0 }} placeholder="Search transactions"
            autoCorrect={false} autoCapitalize="none" returnKeyType="search" maxLength={160} />
        </View>
        <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel={open ? 'Hide filters' : 'Show filters'}
          accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
          style={[styles.action, { width: minimumTouchTarget, paddingHorizontal: 0, backgroundColor: colors.surface },
            !!(open || summary) && styles.selected]}>
          <Icon name="filters" />
        </Pressable>
      </View>
      {!!summary && <AppText variant="muted">{summary}</AppText>}
      {!!(summary || search || review) && <Action label="Clear filters" onPress={clear} />}
      <Modal visible={open} onRequestClose={() => setOpen(false)}
        onDismiss={() => { if (trigger.current) AccessibilityInfo.sendAccessibilityEvent(trigger.current, 'focus'); }}>
        {open && <FilterSheet initial={filters} search={search} budgetOnly={budgetOnly}
          accounts={accountOptions} categories={categoryOptions} cancel={() => setOpen(false)}
          apply={(draft, text, budget) => {
            setSearch(text);
            setMerchant(text.trim().toLowerCase());
            setFilters(draft);
            setBudgetOnly(budget);
            setOpen(false);
          }}>
          {unavailable}
        </FilterSheet>}
      </Modal>
      {!!missingOptions && unavailable}
      {ready ? <ActivityResults key={JSON.stringify([criteria, accounts.online])} filters={criteria} onReview={onReview} /> : <>
        <FeedSelector filters={criteria} onReview={onReview} />
        {missingOptions ? <AppText variant="muted">Selected filters unavailable. Clear filters to see all transactions.</AppText>
          : <AppText variant="muted">Searching…</AppText>}
      </>}
      <AppText variant="sectionTitle" accessibilityRole="header">Upcoming and recurring</AppText>
      <ListRow framed icon="calendar" title="Manage recurring payments" href="/recurring" />
      <ListRow icon="filters" title="Manage payment rules" href="/category-rules" />
    </Screen>
  );
}

type Options = { value: string; label: string }[];

function FilterSheet({ initial, search, budgetOnly, accounts, categories, apply, cancel, children }: {
  initial: ActivityFilters; search: string; budgetOnly: boolean; accounts: Options; categories: Options;
  apply: (draft: ActivityFilters, search: string, budget: boolean) => void; cancel: () => void; children: ReactNode;
}) {
  const { styles, colors } = useTheme();
  const [draft, setDraft] = useState(initial);
  const [text, setText] = useState(search);
  const [budget, setBudget] = useState(budgetOnly);
  const [expanded, expand] = useState<'account' | 'category'>();
  function update(patch: Partial<ActivityFilters>) {
    setDraft(current => ({ ...current, ...patch }));
  }
  const valid = validDates(draft);
  return <SafeAreaProvider style={{ backgroundColor: colors.background }}>
    <SafeAreaView style={styles.screen} accessibilityViewIsModal onAccessibilityEscape={cancel}>
      <ScrollView contentContainerStyle={[styles.content, styles.detailContent]} keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag">
        <View style={styles.brandedHeading}>
          <BackButton label="Cancel filters" onPress={cancel} />
          <AppText accessibilityRole="header" variant="title">Filters</AppText>
        </View>
        <Input accessibilityLabel="Filter by merchant" value={text} onChangeText={setText} maxLength={160}
          autoCorrect={false} autoCapitalize="none" placeholder="Search merchants" />
        <FeedSelector filters={draft} onReview={review => update({ review })} />
        {children}
        <View>
          {(['account', 'category'] as const).map(key => {
            const options = key === 'account' ? accounts : categories;
            const title = key === 'account' ? 'Account' : 'Category';
            const all = key === 'account' ? 'All accounts' : 'All categories';
            const selected = draft[key] ? options.find(o => o.value === draft[key])?.label ?? 'Unavailable' : all;
            return <View key={key}>
              <ListRow icon={key === 'account' ? 'accounts' : 'budget'} title={title} value={selected}
                divider expanded={expanded === key} onPress={() => expand(expanded === key ? undefined : key)} />
              {expanded === key && <ChoiceList label={'Choose ' + key} selected={draft[key]}
                options={[{ value: '', label: all }, ...options]} onSelect={value => {
                  update({ [key]: value });
                  expand(undefined);
                }} />}
            </View>;
          })}
        </View>
        <View style={styles.metrics}>
          {(['from', 'to'] as const).map(key => {
            const label = key === 'from' ? 'From' : 'Through';
            return <View key={key} style={[styles.metric, { minWidth: 156, maxWidth: '100%' }]}>
              <Text style={styles.inputLabel}>{label}</Text>
              <Input accessibilityLabel={label + ' date'} autoCapitalize="none" maxLength={10} placeholder="YYYY-MM-DD"
                value={draft[key]} onChangeText={value => update({ [key]: value })} />
            </View>;
          })}
        </View>
        {!valid && <Text accessibilityRole="alert" style={styles.error}>Enter valid dates in YYYY-MM-DD order, with the start before or on the end.</Text>}
        <ChoiceList label="Status" options={statusOptions} selected={draft.status}
          onSelect={status => update({ status: status as ActivityFilters['status'] })} />
        <ChoiceList label="Transfers" options={transferOptions} selected={draft.transfers}
          onSelect={transfers => update({ transfers: transfers as ActivityFilters['transfers'] })} />
        <ChoiceList label="Scope" selected={budget ? 'budget' : 'all'}
          options={[{ value: 'all', label: 'All transactions' }, { value: 'budget', label: 'Budget spending' }]}
          onSelect={value => setBudget(value === 'budget')} />
        <Action label="Show transactions" emphasis disabled={!valid} onPress={() => apply(draft, text, budget)} />
        <Action label="Clear all" onPress={() => { setDraft(allActivity); setText(''); setBudget(false); expand(undefined); }} />
      </ScrollView>
    </SafeAreaView>
  </SafeAreaProvider>;
}
