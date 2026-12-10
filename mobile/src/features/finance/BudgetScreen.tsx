import { Text, View } from 'react-native';

import { budgetLines, categories, sampleMonth } from '../fixtures/data';
import { money, percent, toBasisPoints } from '../fixtures/model';
import { useFixtures } from '../fixtures/session';
import { Card, Metric, Progress, Row, Screen, Section, styles } from './ui';

const sections = ['Fixed', 'Flexible', 'Goals'] as const;

export function BudgetScreen() {
  const { summary } = useFixtures();
  return (
    <Screen title="Budget" subtitle={sampleMonth.label}>
      <Card>
        <View style={styles.metrics}>
          <Metric label="Income" value={money(summary.income)} />
          <Metric label="Posted spending" value={money(summary.posted)} />
          <Metric label="Saved" value={money(summary.saved)} />
          <Metric label="Savings rate" value={summary.savingsRateBps === null ? '—' : percent(summary.savingsRateBps)} />
          <Metric label="Unallocated budget" value={money(summary.unallocated)} />
        </View>
      </Card>
      {sections.map((section) => (
        <Section key={section} title={section}>
          {budgetLines.filter((line) => line.section === section).map(({ category, target }) => {
            const { posted, pending } = summary.spendByCategory.get(category) ?? { posted: 0, pending: 0 };
            const remaining = target - posted - pending;
            return (
              <Card key={category}>
                <Row
                  title={categories[category]}
                  value={`${money(remaining)} remaining`}
                  href={{ pathname: '/transactions', params: { category, period: sampleMonth.key, scope: 'budget' } }}
                />
                <Progress label={`${categories[category]} budget committed`} basisPoints={toBasisPoints(posted + pending, target)} />
                <Text style={styles.muted}>{money(posted)} posted · {money(pending)} pending · {money(target)} target</Text>
              </Card>
            );
          })}
        </Section>
      ))}
    </Screen>
  );
}
