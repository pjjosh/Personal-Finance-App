import { type JsonObject, object, requiredString } from "./http.ts";
import {
  currencyDigits,
  minorUnits,
  normalizeAccounts,
  type plaidClient,
} from "./plaid.ts";
import { InvalidData, PaginationError } from "./transactions.ts";

function list(value: unknown) {
  if (!Array.isArray(value)) throw new InvalidData();
  return value.map(object);
}

function optional(value: unknown) {
  return value == null || value === "" ? null : requiredString(value);
}

function decimal(value: unknown) {
  const raw = optional(value);
  if (raw && !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/.test(raw)) {
    throw new InvalidData();
  }
  return raw;
}

function currencyOf(row: JsonObject) {
  const currency = optional(row.iso_currency_code);
  if (currency) currencyDigits(currency);
  return currency;
}

function security(row: JsonObject) {
  return {
    security: requiredString(row.security_id),
    name: optional(row.name),
    ticker: optional(row.ticker_symbol),
    type: optional(row.type),
    subtype: optional(row.subtype),
    cash: row.is_cash_equivalent === true,
    currency: currencyOf(row),
    price: decimal(row.close_price),
    as_of: optional(row.close_price_as_of),
  };
}

function accounts(page: JsonObject) {
  const result = normalizeAccounts(page.accounts).filter((a) =>
    a.type === "investment"
  )
    .map((a) => ({
      account: a.provider_account_id,
      balance: a.current_balance_minor,
      available: a.available_balance_minor,
      currency: a.currency_code,
      as_of: a.balance_as_of,
    }));
  if (!result.length) throw new InvalidData();
  return result;
}

function holding(row: JsonObject) {
  const currency = currencyOf(row);
  const money = (value: unknown) =>
    currency ? minorUnits(value, currencyDigits(currency)) : null;
  return {
    account: requiredString(row.account_id),
    security: requiredString(row.security_id),
    quantity: requiredString(decimal(row.quantity)),
    price: decimal(row.institution_price),
    value: money(row.institution_value),
    basis: money(row.cost_basis),
    as_of: optional(row.institution_price_as_of),
    currency,
  };
}

function classify(type: unknown, subtype: string | null) {
  if (subtype?.endsWith("reinvestment")) return "reinvestment";
  if (subtype?.endsWith("dividend")) return "dividend";
  if (subtype === "interest") return "interest";
  if (
    type === "buy" || type === "sell" || type === "fee" || type === "transfer"
  ) return type;
  if (
    ["contribution", "deposit", "withdrawal", "distribution", "transfer"]
      .includes(subtype ?? "")
  ) return "transfer";
  return "other";
}

function transaction(row: JsonObject) {
  const currency = currencyOf(row);
  const subtype = optional(row.subtype);
  const date = requiredString(row.date);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    new Date(date).toISOString().slice(0, 10) !== date
  ) throw new InvalidData();
  return {
    account: requiredString(row.account_id),
    security: optional(row.security_id),
    transaction_id: requiredString(row.investment_transaction_id),
    date,
    kind: classify(row.type, subtype),
    subtype,
    description: optional(row.name),
    quantity: decimal(row.quantity),
    price: decimal(row.price),
    currency,
    // Cash debits are positive at Plaid. Share quantity already uses the desired sign.
    amount: currency
      ? minorUnits(row.amount, currencyDigits(currency), true)
      : null,
    fees: currency ? minorUnits(row.fees, currencyDigits(currency)) : null,
  };
}

type Client = Pick<
  ReturnType<typeof plaidClient>,
  "holdings" | "investmentPage"
>;

export async function readInvestments(
  client: Client,
  token: string,
  job: JsonObject,
) {
  const stream = job.stream;
  if (stream === "holdings") {
    const page = await client.holdings(token);
    const rows = list(page.holdings).map(holding);
    return {
      stream,
      accounts: accounts(page),
      securities: list(page.securities).map(security),
      rows,
      pages: 1,
      total: rows.length,
    };
  }
  if (stream !== "activity") throw new InvalidData();
  const start = requiredString(job.start), end = requiredString(job.end);
  const rows: ReturnType<typeof transaction>[] = [];
  const seen = new Set<string>();
  const securities = new Map<string, ReturnType<typeof security>>();
  let scope: string | undefined;
  let total: number | undefined;
  for (let pages = 1;; pages++) {
    const page = await client.investmentPage(token, start, end, rows.length);
    const count = page.total_investment_transactions;
    const mapped = accounts(page);
    const ids = JSON.stringify(mapped.map((a) => a.account).sort());
    if (
      typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 ||
      (total !== undefined && count !== total) ||
      (scope !== undefined && scope !== ids)
    ) throw new PaginationError();
    total = count;
    scope = ids;
    for (const entry of list(page.securities).map(security)) {
      securities.set(entry.security, entry);
    }
    const batch = list(page.investment_transactions).map(transaction);
    for (const entry of batch) {
      if (seen.has(entry.transaction_id)) throw new PaginationError();
      seen.add(entry.transaction_id);
      rows.push(entry);
    }
    if (rows.length === total) {
      return {
        stream,
        accounts: mapped,
        securities: [...securities.values()],
        rows,
        pages,
        total,
      };
    }
    if (!batch.length || rows.length > total) throw new PaginationError();
  }
}
