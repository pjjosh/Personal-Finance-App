import {
  type JsonObject,
  object,
  RequestError,
  requiredString,
  secret,
} from "./http.ts";

const sandbox = "https://sandbox.plaid.com";
const supportedCurrencies = new Set(Intl.supportedValuesOf("currency"));
const maxBigInt = 9_223_372_036_854_775_807n;
const minBigInt = -9_223_372_036_854_775_808n;

export class PlaidError extends Error {
  constructor(readonly status: number, readonly paginationChanged = false) {
    super("Plaid request failed");
  }
}

export function webhookUrl(): string | undefined {
  const value = Deno.env.get("PLAID_WEBHOOK_URL")?.trim();
  if (!value) return undefined;
  const url = new URL(value);
  if (
    url.protocol !== "https:" || url.username || url.password || url.hash ||
    url.search
  ) {
    throw new RequestError(503, "invalid_webhook_url");
  }
  return url.href;
}

export function plaidSandbox() {
  const clientId = secret("PLAID_CLIENT_ID");
  const plaidSecret = secret("PLAID_SECRET");
  async function request(endpoint: string, body: JsonObject) {
    const response = await fetch(sandbox + endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PLAID-CLIENT-ID": clientId,
        "PLAID-SECRET": plaidSecret,
        "Plaid-Version": "2020-09-14",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      if (
        error?.error_code === "INVALID_API_KEYS" ||
        error?.error_code === "UNAUTHORIZED_ENVIRONMENT"
      ) {
        throw new RequestError(503, "sandbox_credentials_rejected");
      }
      throw new PlaidError(
        response.status,
        error?.error_code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION",
      );
    }
    return object(parsePlaidJson(await response.text()));
  }

  return {
    async createLinkToken(userId: string) {
      const result = await request("/link/token/create", {
        user: { client_user_id: userId },
        client_name: "Personal Finance",
        language: "en",
        country_codes: ["US"],
        products: ["transactions"],
        webhook: webhookUrl(),
      });
      return {
        linkToken: requiredString(result.link_token),
        expiration: requiredString(result.expiration),
      };
    },
    async verificationKey(keyId: string) {
      const result = await request("/webhook_verification_key/get", {
        key_id: keyId,
      });
      return object(result.key);
    },
    async registerWebhook(accessToken: string, webhook: string) {
      await request("/item/webhook/update", {
        access_token: accessToken,
        webhook,
      });
    },
    async transactionPage(accessToken: string, cursor: string | null) {
      return await request("/transactions/sync", {
        access_token: accessToken,
        cursor: cursor ?? undefined,
        count: 500,
      });
    },
    async exchangePublicToken(publicToken: string) {
      const result = await request("/item/public_token/exchange", {
        public_token: publicToken,
      });
      return {
        accessToken: requiredString(result.access_token),
        itemId: requiredString(result.item_id),
      };
    },
    async discoverAccounts(accessToken: string) {
      const result = await request("/accounts/get", {
        access_token: accessToken,
      });
      const institutionId = requiredString(object(result.item).institution_id);
      const institution = await request("/institutions/get_by_id", {
        institution_id: institutionId,
        country_codes: ["US"],
      });
      return {
        institutionId,
        institutionName: requiredString(object(institution.institution).name),
        accounts: normalizeAccounts(result.accounts),
      };
    },
  };
}

function parsePlaidJson(json: string): unknown {
  // Retain the original decimal text before converting to integer minor units.
  return JSON.parse(
    json,
    (key: string, value: unknown, context?: { source: string }) => {
      if (
        (key === "current" || key === "available" || key === "amount") &&
        typeof value === "number"
      ) {
        return requiredString(context?.source);
      }
      return value;
    },
  );
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function minorUnits(
  value: unknown,
  digits: number,
  negate = false,
  exact = false,
): string | null {
  if (value === null || value === undefined) return null;
  const decimal = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(
    requiredString(value),
  );
  if (!decimal) throw new Error("Invalid Plaid amount");
  const [, negative, whole, fraction = "", exponent = "0"] = decimal;
  const shift = Number(exponent) - fraction.length + digits;
  if (!Number.isSafeInteger(shift) || Math.abs(shift) > 400) {
    throw new Error("Unsupported Plaid amount");
  }
  let magnitude = BigInt(whole + fraction);
  if (shift >= 0) {
    magnitude *= 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    if (exact && magnitude % divisor !== 0n) {
      throw new Error("Fractional minor units");
    }
    magnitude = (magnitude + divisor / 2n) / divisor;
  }
  const balance = Boolean(negative) !== negate ? -magnitude : magnitude;
  if (balance > maxBigInt || balance < minBigInt) {
    throw new Error("Plaid amount out of range");
  }
  return balance.toString();
}

export function currencyDigits(currency: string): number {
  if (!supportedCurrencies.has(currency)) {
    throw new Error("Unsupported currency");
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency })
    .resolvedOptions().maximumFractionDigits!;
}

function normalizeAccounts(accounts: unknown) {
  if (!Array.isArray(accounts)) throw new Error("Missing Plaid accounts");
  return accounts.map((entry: unknown) => {
    const account = object(entry);
    const balances = object(account.balances);
    const type = requiredString(account.type);
    const currency = optionalString(balances.iso_currency_code);
    const currencyCode = currency && supportedCurrencies.has(currency)
      ? currency
      : null;
    const digits = currencyCode ? currencyDigits(currencyCode) : 0;
    const asOf = optionalString(balances.last_updated_datetime);

    return {
      provider_account_id: requiredString(account.account_id),
      name: requiredString(account.name),
      official_name: optionalString(account.official_name),
      type,
      subtype: optionalString(account.subtype),
      currency_code: currencyCode,
      current_balance_minor: currencyCode
        ? minorUnits(
          balances.current,
          digits,
          type === "credit" || type === "loan",
        )
        : null,
      available_balance_minor: currencyCode
        ? minorUnits(balances.available, digits)
        : null,
      balance_as_of: asOf && Number.isFinite(Date.parse(asOf)) ? asOf : null,
    };
  });
}
