import { type JsonObject, object, requiredString } from "./http.ts";
import {
  currencyDigits,
  minorUnits,
  normalizeAccounts,
  type plaidClient,
  PlaidError,
} from "./plaid.ts";

type TransactionKey = {
  provider_account_id: string;
  provider_transaction_id: string;
};

export type TransactionChange =
  & TransactionKey
  & (
    | { operation: "removed" }
    | {
      operation: "added" | "modified";
      amount_minor: string;
      currency_code: string;
      transaction_date: string;
      authorized_at: string | null;
      posted_at: string | null;
      pending: boolean;
      pending_transaction_provider_id: string | null;
      description_raw: string | null;
      merchant_name_raw: string | null;
      provider_category_primary: string | null;
      provider_category_detailed: string | null;
    }
  );

function text(value: unknown) {
  return value == null || value === "" ? null : requiredString(value);
}

function timestamp(value: unknown) {
  const instant = text(value);
  if (
    instant && (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(instant) ||
      !Number.isFinite(Date.parse(instant)))
  ) throw new Error("Invalid timestamp");
  return instant;
}

function normalize(
  row: JsonObject,
  operation: TransactionChange["operation"],
  wallet: boolean,
): TransactionChange {
  const key = {
    provider_account_id: requiredString(row.account_id),
    provider_transaction_id: requiredString(row.transaction_id),
  };
  if (operation === "removed") return { ...key, operation };
  const currency = requiredString(row.iso_currency_code);
  // Plaid reports money leaving the account as positive, including card purchases.
  const amount = minorUnits(row.amount, currencyDigits(currency), true, true);
  const date = requiredString(row.date);
  if (
    amount === null || typeof row.pending !== "boolean" ||
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    new Date(date).toISOString().slice(0, 10) !== date
  ) throw new Error("Invalid transaction");
  const category = row.personal_finance_category == null
    ? {}
    : object(row.personal_finance_category);
  // Inspect optional provider fields without persisting participant details or memos.
  const present = (value: unknown) =>
    typeof value === "string" && !!value.trim();
  const meta = wallet && row.payment_meta ? object(row.payment_meta) : {};
  return {
    ...(wallet && {
      has_original: present(row.original_description),
      has_counterparty: Array.isArray(row.counterparties) &&
        row.counterparties.some((c) => c && present(c.name)),
      has_payer: present(meta.payer),
      has_payee: present(meta.payee),
      has_reason: present(meta.reason),
    }),
    ...key,
    operation,
    amount_minor: amount,
    currency_code: currency,
    transaction_date: date,
    authorized_at: timestamp(row.authorized_datetime),
    posted_at: row.pending ? null : timestamp(row.datetime),
    pending: row.pending,
    pending_transaction_provider_id: text(row.pending_transaction_id),
    description_raw: wallet ? text(row.name) : requiredString(row.name),
    merchant_name_raw: text(row.merchant_name),
    provider_category_primary: text(category.primary),
    provider_category_detailed: text(category.detailed),
  };
}

export function normalizePage(page: JsonObject, wallet = false) {
  const changes: TransactionChange[] = [];
  for (const operation of ["added", "modified", "removed"] as const) {
    const rows = page[operation];
    if (!Array.isArray(rows)) throw new Error("Missing changes");
    for (const row of rows) {
      changes.push(normalize(object(row), operation, wallet));
    }
  }
  if (
    typeof page.has_more !== "boolean" ||
    typeof page.next_cursor !== "string" ||
    (!page.next_cursor && (page.has_more || changes.length))
  ) throw new Error("Invalid pagination");
  // A page may omit accounts with no changes. Never clear them or use
  // available credit as a substitute for a missing current balance.
  const balances = normalizeAccounts(page.accounts ?? [])
    .filter((a) => a.current_balance_minor !== null && a.type !== "investment")
    .map((a) => ({
      account: a.provider_account_id,
      balance: a.current_balance_minor,
      available: a.available_balance_minor,
      currency: a.currency_code,
      as_of: a.balance_as_of,
    }));
  return {
    changes,
    balances,
    hasMore: page.has_more,
    nextCursor: page.next_cursor,
  };
}

export class InvalidData extends Error {}
export class PaginationError extends Error {}

export async function readChanges(
  plaid: ReturnType<typeof plaidClient>,
  accessToken: string,
  start: string | null,
  wallet = false,
) {
  // Discard the entire in-memory batch on a mutation. Other failures requeue
  // the run in Postgres, which still holds the original committed cursor.
  for (let attempt = 0; attempt < 3; attempt++) {
    const changes: TransactionChange[] = [];
    const balances = new Map<
      string,
      ReturnType<typeof normalizePage>["balances"][number]
    >();
    let cursor = start;
    const seen = new Set([start]);
    for (let pages = 1; pages <= 100; pages++) {
      let raw;
      try {
        raw = await plaid.transactionPage(accessToken, cursor);
      } catch (error) {
        if (error instanceof PlaidError && error.paginationChanged) break;
        throw error;
      }
      let page;
      try {
        page = normalizePage(raw, wallet);
      } catch {
        throw new InvalidData();
      }
      changes.push(...page.changes);
      for (const balance of page.balances) {
        const previous = balances.get(balance.account);
        if (
          previous?.as_of && balance.as_of &&
          Date.parse(previous.as_of) > Date.parse(balance.as_of)
        ) continue;
        balances.set(balance.account, balance);
      }
      cursor = page.nextCursor;
      if (!page.hasMore) {
        return { changes, pages, cursor, balances: [...balances.values()] };
      }
      if (seen.has(cursor) || pages === 100) throw new PaginationError();
      seen.add(cursor);
    }
  }
  throw new PaginationError();
}
