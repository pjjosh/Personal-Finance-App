import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Text } from 'react-native';

import { getSandboxAccounts, sandboxBalance } from '../../repositories/sandbox-accounts';
import { accounts, type AccountGroup } from '../fixtures/data';
import { money, netWorth } from '../fixtures/model';
import { Action, Card, HeroValue, LinkText, Row, Screen, Section, styles } from './ui';

const groups: readonly AccountGroup[] = ['Cash', 'Credit', 'Retirement', 'Investments', 'Other'];

export function AccountsScreen() {
  const [sandboxAccounts, setSandboxAccounts] = useState<Awaited<ReturnType<typeof getSandboxAccounts>>>();
  const [failed, setFailed] = useState(false);
  const currentRequest = useRef<AbortController>(null);
  const loadAccounts = useCallback(() => {
    currentRequest.current?.abort();
    const controller = new AbortController();
    currentRequest.current = controller;
    setFailed(false);
    void getSandboxAccounts(controller.signal).then((connected) => {
      if (controller.signal.aborted) return;
      setSandboxAccounts(connected);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
  }, []);

  useFocusEffect(useCallback(() => {
    loadAccounts();
    return () => currentRequest.current?.abort();
  }, [loadAccounts]));

  return (
    <Screen title="Accounts">
      <Section title="Sandbox connections">
        <Card>
          <LinkText href="/connect">Connect Sandbox institution</LinkText>
          {failed && (
            <>
              <Text accessibilityRole="alert" style={styles.error}>Could not load Sandbox accounts.</Text>
              <Action label="Retry loading accounts" onPress={loadAccounts} />
            </>
          )}
          {!sandboxAccounts && !failed && <Text style={styles.muted}>Loading Sandbox accounts…</Text>}
          {sandboxAccounts?.length === 0 && !failed && <Text style={styles.muted}>No Sandbox accounts connected.</Text>}
          {sandboxAccounts?.map((account) => (
            <Row key={account.id} title={account.name} subtitle={account.institution}
              value={sandboxBalance(account.balanceMinor, account.currency)} />
          ))}
        </Card>
      </Section>
      <Card hero>
        <Text style={styles.heroLabel}>Sample net worth</Text>
        <HeroValue>{money(netWorth)}</HeroValue>
      </Card>
      {groups.map((group) => {
        const matching = accounts.filter((account) => account.group === group);
        if (matching.length === 0) return null;
        return (
          <Section key={group} title={group}>
            <Card>
              {matching.map((account) => (
                <Row key={account.id} title={account.name} subtitle={account.institution} value={money(account.balance)}
                  badge={account.health === 'Stale' ? account.health : undefined}
                  href={{ pathname: '/account/[id]', params: { id: account.id } }} />
              ))}
            </Card>
          </Section>
        );
      })}
    </Screen>
  );
}
