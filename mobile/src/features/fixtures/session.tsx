import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import { demoTransactions, monthSummary, type TransactionEdit } from './model';

type FixtureSession = {
  email?: string;
  transactions: ReturnType<typeof demoTransactions>;
  summary: ReturnType<typeof monthSummary>;
  editTransaction: (id: string, patch: TransactionEdit) => void;
};

const FixtureContext = createContext<FixtureSession | undefined>(undefined);

export function FixtureSessionProvider({ email, children }: { email?: string; children: ReactNode }) {
  const [edits, setEdits] = useState<Record<string, TransactionEdit>>({});

  const value = useMemo<FixtureSession>(() => {
    const transactions = demoTransactions(edits);
    return {
      email,
      transactions,
      summary: monthSummary(transactions),
      editTransaction(id, patch) {
        const counterpart = transactions.find((transaction) => transaction.id === id)?.transferCounterpartId;
        setEdits((current) => {
          const updated = { ...current, [id]: { ...current[id], ...patch } };
          if (counterpart && patch.linkTransfer !== undefined) {
            updated[counterpart] = { ...current[counterpart], linkTransfer: patch.linkTransfer };
          }
          return updated;
        });
      },
    };
  }, [edits, email]);

  return <FixtureContext.Provider value={value}>{children}</FixtureContext.Provider>;
}

export function useFixtures() {
  const fixtures = useContext(FixtureContext);
  if (!fixtures) throw new Error('Fixture session is unavailable');
  return fixtures;
}
