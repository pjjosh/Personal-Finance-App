import {
  type JsonObject,
  object,
  RequestError,
  requiredString,
  secret,
} from "./http.ts";

import {
  environment,
  validateAccessToken,
  venmo,
  webhookUrl,
} from "./environment.ts";
const supportedCurrencies = new Set(Intl.supportedValuesOf("currency"));
const maxBigInt = 9_223_372_036_854_775_807n;
const minBigInt = -9_223_372_036_854_775_808n;

export class PlaidError extends Error {
  constructor(
    readonly status: number,
    readonly paginationChanged = false,
    readonly loginRequired = false,
    readonly notReady = false,
  ) {
    super("Plaid request failed");
  }
}

export function plaidClient() {
  const host = `https://${environment()}.plaid.com`;
  const clientId = secret("PLAID_CLIENT_ID");
  const plaidSecret = secret("PLAID_SECRET");
  async function request(endpoint: string, body: JsonObject) {
    const response = await fetch(host + endpoint, {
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
        throw new RequestError(503, "credentials_rejected");
      }
      throw new PlaidError(
        response.status,
        error?.error_code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION",
        error?.error_code === "ITEM_LOGIN_REQUIRED",
        error?.error_code === "PRODUCT_NOT_READY",
      );
    }
    return object(parsePlaidJson(await response.text()));
  }

  return {
    async verifyVenmo() {
      if (environment() !== "production") {
        throw new RequestError(409, "linking_disabled");
      }
      const response = await request("/institutions/get_by_id", {
        institution_id: venmo,
        country_codes: ["US"],
      });
      const bank = object(response.institution);
      if (
        bank.institution_id !== venmo || bank.name !== "Venmo - Personal" ||
        !Array.isArray(bank.products) || !bank.products.includes("transactions")
      ) {
        throw new RequestError(409, "institution_unavailable");
      }
      return { institution: venmo, name: bank.name, product: "transactions" };
    },
    async createHostedLink(
      userId: string,
      accessToken?: string,
      product: "transactions" | "investments" = "transactions",
    ) {
      if (accessToken !== undefined) validateAccessToken(accessToken);
      const result = await request("/link/token/create", {
        user: { client_user_id: userId },
        client_name: "Personal Finance",
        language: "en",
        country_codes: ["US"],
        ...(accessToken ? { access_token: accessToken } : {
          products: [product],
          ...(product === "investments" &&
            { investments: { async_update: true } }),
        }),
        webhook: webhookUrl(),
        hosted_link: { is_mobile_app: false, url_lifetime_seconds: 900 },
      });
      const linkToken = requiredString(result.link_token);
      const url = new URL(requiredString(result.hosted_link_url));
      if (
        !linkToken.startsWith("link-" + environment() + "-") ||
        url.origin !== "https://secure.plaid.com" ||
        url.username || url.password || !url.pathname.startsWith("/hl/")
      ) throw new Error("Invalid Hosted Link");
      return {
        linkToken,
        url: url.href,
        expiration: requiredString(result.expiration),
      };
    },
    async session(
      linkToken: string,
      sessionId: unknown,
      outcome: unknown,
      update: boolean,
    ) {
      if (!linkToken.startsWith("link-" + environment() + "-")) {
        throw new Error("Invalid environment");
      }
      const result = await request("/link/token/get", {
        link_token: linkToken,
      });
      if (result.link_token !== linkToken) throw new Error("Session mismatch");
      const sessions = Array.isArray(result.link_sessions)
        ? result.link_sessions.map(object)
        : [];
      const completed = sessions.filter((s) => s.finished_at);
      if (completed.length > 1) return { state: "review" } as const;
      const s = completed[0];
      if (!s || (sessionId && s.link_session_id !== sessionId)) {
        return { state: "waiting" } as const;
      }
      if (s.exit || s.on_exit || outcome === "exited") {
        return { state: "exited" } as const;
      }
      const adds = object(s.results ?? {}).item_add_results;
      if (update) {
        const handoff = Array.isArray(s.events) &&
          s.events.some((e) => object(e).event_name === "HANDOFF");
        if (
          outcome === "success" || handoff || s.on_success ||
          (Array.isArray(adds) && adds.length === 1)
        ) {
          return { state: "updated" } as const;
        }
        return { state: "waiting" } as const;
      }
      if (!Array.isArray(adds) || !adds.length) {
        return { state: "waiting" } as const;
      }
      if (adds.length !== 1) return { state: "review" } as const;
      const add = object(adds[0]);
      const publicToken = requiredString(add.public_token);
      if (!publicToken.startsWith("public-" + environment() + "-")) {
        return { state: "review" } as const;
      }
      return {
        state: "exchange",
        publicToken,
        institution: requiredString(object(add.institution).institution_id),
      } as const;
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
    holdings(accessToken: string) {
      return request("/investments/holdings/get", {
        access_token: accessToken,
      });
    },
    investmentPage(
      accessToken: string,
      start: string,
      end: string,
      offset: number,
    ) {
      return request("/investments/transactions/get", {
        access_token: accessToken,
        start_date: start,
        end_date: end,
        options: { count: 500, offset },
      });
    },
    async exchangePublicToken(publicToken: string) {
      const result = await request("/item/public_token/exchange", {
        public_token: publicToken,
      });
      const accessToken = requiredString(result.access_token);
      validateAccessToken(accessToken);
      return {
        accessToken,
        itemId: requiredString(result.item_id),
      };
    },
    async removeItem(accessToken: string) {
      validateAccessToken(accessToken);
      await request("/item/remove", { access_token: accessToken });
    },
    async discoverAccounts(accessToken: string) {
      validateAccessToken(accessToken);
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

const exactFields = new Set([
  "current",
  "available",
  "amount",
  "quantity",
  "price",
  "fees",
  "institution_price",
  "institution_value",
  "cost_basis",
  "close_price",
]);

function parsePlaidJson(json: string): unknown {
  // Retain the original decimal text before converting to integer minor units.
  return JSON.parse(
    json,
    (key: string, value: unknown, context?: { source: string }) => {
      if (
        exactFields.has(key) &&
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

export function normalizeAccounts(accounts: unknown) {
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
