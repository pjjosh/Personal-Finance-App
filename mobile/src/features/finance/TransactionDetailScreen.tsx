import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';

import { accounts, categories, type Category } from '../fixtures/data';
import { money, shortDate, type DemoTransaction } from '../fixtures/model';
import { useFixtures } from '../fixtures/session';
import { Action, Card, ChoiceList, HeroValue, LinkText, Metric, palette, Screen, Section, styles } from './ui';

const categoryOptions = Object.entries(categories).map(([value, label]) => ({ value, label }));

export function TransactionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { transactions } = useFixtures();
  const transaction = transactions.find((transaction) => transaction.id === id);
  if (!transaction) {
    return <Screen title="Transaction unavailable" detail><LinkText href="/transactions">Open Transactions</LinkText></Screen>;
  }
  return <TransactionDetail key={transaction.id} transaction={transaction} />;
}

function TransactionDetail({ transaction }: { transaction: DemoTransaction }) {
  const { editTransaction, transactions } = useFixtures();
  const [category, setCategory] = useState(transaction.category);
  const [override, setOverride] = useState(transaction.edit?.merchantOverride ?? '');
  const [note, setNote] = useState(transaction.edit?.note ?? '');
  const [transfer, setTransfer] = useState(transaction.cashflow === 'transfer');
  const [linkTransferDraft, setLinkTransferDraft] = useState<boolean>();
  const [recurring, setRecurring] = useState(Boolean(transaction.recurring));
  const [saved, setSaved] = useState(false);
  const account = accounts.find((account) => account.id === transaction.accountId);
  const purchase = transactions.find((entry) => entry.id === transaction.refundFor);
  const counterpart = transactions.find((entry) => entry.id === transaction.transferCounterpartId);
  const counterpartAccount = accounts.find((entry) => entry.id === counterpart?.accountId);
  const canLink = counterpart?.cashflow === 'transfer';
  const linkTransfer = linkTransferDraft ?? Boolean(transaction.linkedTransferId);

  function save() {
    editTransaction(transaction.id, {
      category: category !== transaction.category ? category : transaction.edit?.category,
      merchantOverride: override.trim(),
      note: note.trim(),
      transfer,
      linkTransfer: counterpart ? transfer && canLink && linkTransfer : undefined,
      recurring,
    });
    setLinkTransferDraft(undefined);
    setSaved(true);
  }

  return (
    <Screen title={transaction.merchant} subtitle={account?.name} detail>
      <Card hero>
        <Text style={styles.heroLabel}>{transaction.pending ? 'Pending' : 'Posted'} · {shortDate(transaction.date)}</Text>
        <HeroValue>{money(transaction.amount, true)}</HeroValue>
      </Card>
      <Card>
        <View style={styles.metrics}>
          <Metric label="Category" value={categories[transaction.category]} />
          <Metric label="Type" value={transaction.refundFor && transaction.cashflow === 'expense' ? 'Refund' : transaction.cashflow} />
        </View>
        {transaction.description && <Text style={styles.muted}>{transaction.description}</Text>}
        {purchase && (
          <LinkText href={{ pathname: '/transaction/[id]', params: { id: purchase.id } }}>View original purchase</LinkText>
        )}
        {transaction.linkedTransferId && (
          <LinkText href={{ pathname: '/transaction/[id]', params: { id: transaction.linkedTransferId } }}>
            View linked transfer
          </LinkText>
        )}
      </Card>
      <Section title="Edit transaction">
        <Card>
          <ChoiceList label="Category" options={categoryOptions} selected={category} onSelect={(value) => {
            setCategory(value as Category);
            setSaved(false);
          }} />
          <Text style={styles.inputLabel}>Merchant override</Text>
          <TextInput accessibilityLabel="Merchant override" placeholder="Use original merchant name" style={styles.input}
            placeholderTextColor={palette.muted} value={override} onChangeText={(value) => {
              setOverride(value);
              setSaved(false);
            }} />
          <Text style={styles.inputLabel}>Note</Text>
          <TextInput accessibilityLabel="Note" placeholder="Add a note" style={styles.input} multiline
            placeholderTextColor={palette.muted} value={note} onChangeText={(value) => {
              setNote(value);
              setSaved(false);
            }} />
          <View style={styles.row}>
            <Text style={[styles.rowTitle, styles.rowLabel]}>Mark as transfer</Text>
            <Switch accessibilityLabel="Mark as transfer" value={transfer} onValueChange={(value) => {
              setTransfer(value);
              if (!value) setLinkTransferDraft(false);
              setSaved(false);
            }} trackColor={{ true: palette.accent }} />
          </View>
          {transfer && canLink && (
            <View style={styles.row}>
              <View style={styles.rowLabel}>
                <Text style={styles.rowTitle}>Link transfer</Text>
                <Text style={styles.muted}>{counterpartAccount?.name} · {money(counterpart.amount, true)}</Text>
              </View>
              <Switch accessibilityLabel="Link transfer" value={linkTransfer} onValueChange={(value) => {
                setLinkTransferDraft(value);
                setSaved(false);
              }} trackColor={{ true: palette.accent }} />
            </View>
          )}
          <View style={styles.row}>
            <Text style={[styles.rowTitle, styles.rowLabel]}>Confirm recurring</Text>
            <Switch accessibilityLabel="Confirm recurring" value={recurring} onValueChange={(value) => {
              setRecurring(value);
              setSaved(false);
            }} trackColor={{ true: palette.accent }} />
          </View>
          <Action label="Save changes" onPress={save} emphasis />
          {saved && <Text accessibilityRole="alert" style={styles.muted}>Changes saved for this session.</Text>}
        </Card>
      </Section>
    </Screen>
  );
}
