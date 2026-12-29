import { deepStrictEqual, equal, throws } from "node:assert/strict";
import { handler as worker } from "../sync-transactions/index.ts";
import { handler as invest } from "../sync-investments/index.ts";
import { handler as webhook } from "../plaid-webhook/index.ts";
import { exportJWK, generateKeyPair, SignJWT } from "npm:jose@6.1.3";
import { loadItemKey, sealToken } from "./token-encryption.ts";
import { normalizePage } from "./transactions.ts";
import { type JsonObject } from "./http.ts";

const ticket = "00000000-0000-0000-0000-000000000041";
const empty = {
  added: [],
  modified: [],
  removed: [],
  has_more: false,
  next_cursor: "",
};
const purchase = {
  account_id: "a",
  transaction_id: "b",
  name: "Cafe",
  date: "2026-12-01",
  amount: "4.50",
  iso_currency_code: "USD",
  pending: false,
};
const card = {
  name: "Card",
  account_id: "card",
  type: "credit",
  balances: { current: 12.34, iso_currency_code: "USD" },
};
const webhookUrl = "https://example.test/functions/v1/plaid-webhook";

async function mocked(
  respond: (url: URL, input: JsonObject) => Response,
  test: () => Promise<void>,
) {
  const env = {
    PLAID_ENV: "sandbox",
    PLAID_OWNER_ID: "owner",
    PLAID_PRODUCTION_LINKING_ENABLED: "false",
    SUPABASE_URL: "https://supabase.test",
    SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}',
    PLAID_CLIENT_ID: "test",
    PLAID_SECRET: "test",
    PLAID_ITEM_ENCRYPTION_KEY: btoa("k".repeat(32)),
    PLAID_WEBHOOK_URL: webhookUrl,
  };
  const saved = Object.keys(env).map((name) =>
    [name, Deno.env.get(name)] as const
  );
  const fetch = globalThis.fetch;
  let assertion: unknown;
  try {
    for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
    globalThis.fetch = (input, init) =>
      Promise.resolve().then(() => {
        try {
          const url = new URL(String(input));
          equal(
            url.hostname,
            url.pathname.startsWith("/rest/")
              ? "supabase.test"
              : Deno.env.get("PLAID_ENV") + ".plaid.com",
          );
          return respond(url, JSON.parse(String((init as RequestInit)?.body)));
        } catch (error) {
          assertion = error;
          throw error;
        }
      });
    await test();
    if (assertion) throw assertion;
  } finally {
    globalThis.fetch = fetch;
    for (const [name, value] of saved) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
}

function run(body: object = { ticket }) {
  return worker(
    new Request("https://worker.test", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
}

Deno.test("Transaction normalization preserves pending references and exact currency precision", () => {
  const page = normalizePage({
    ...empty,
    next_cursor: "done",
    added: [{
      ...purchase,
      pending_transaction_id: "before",
      merchant_name: "Cafe",
      personal_finance_category: { primary: "FOOD" },
    }],
    modified: [{ ...purchase, amount: "-123", iso_currency_code: "JPY" }],
    removed: [{ account_id: "a", transaction_id: "before" }],
  });
  const [added, modified, removed] = page.changes;
  if (added.operation !== "added" || modified.operation !== "modified") {
    throw new Error();
  }
  equal(added.amount_minor, "-450");
  equal(added.pending_transaction_provider_id, "before");
  equal(added.provider_category_primary, "FOOD");
  equal(modified.amount_minor, "123");
  equal(removed.operation, "removed");
  for (
    const bad of [
      { amount: "1.001" },
      { amount: "92233720368547759" },
      { iso_currency_code: null },
      { iso_currency_code: "POINTS" },
      { date: "2026-02-30" },
      { pending: 1 },
      { account_id: null },
    ]
  ) {
    throws(() =>
      normalizePage({
        ...empty,
        next_cursor: "done",
        added: [{ ...purchase, ...bad }],
      })
    );
  }
});

Deno.test("Balances distinguish loans, overpayments, missing amounts and unknown currencies", () => {
  const accounts = [
    {
      ...card,
      type: "loan",
      balances: { ...card.balances, current: "90071992547409.93" },
    },
    {
      ...card,
      account_id: "paid",
      balances: { ...card.balances, current: "-2" },
    },
    {
      ...card,
      balances: { current: null, available: "100", iso_currency_code: "USD" },
    },
    { ...card, balances: { current: "12", iso_currency_code: null } },
  ];
  deepStrictEqual(
    normalizePage({ ...empty, accounts }).balances.map((b) => b.balance),
    ["-9007199254740993", "200"],
  );
});

Deno.test("Worker restarts pagination at saved cursor and commits only the complete batch", async () => {
  let ciphertext = "";
  const cursors: unknown[] = [];
  let commits = 0;
  let registrations = 0;
  await mocked(({ pathname }, body) => {
    switch (pathname) {
      case "/rest/v1/rpc/claim_transaction_sync":
        deepStrictEqual(body, { p_ticket: ticket, p_environment: "sandbox" });
        return Response.json({
          run_id: "run",
          user_id: "owner",
          plaid_item_id: "item",
          ciphertext,
          cursor: "start",
        });
      case "/item/webhook/update":
        registrations++;
        equal(body.webhook, webhookUrl);
        return Response.json({});
      case "/transactions/sync":
        cursors.push(body.cursor);
        if (cursors.length === 1) {
          return Response.json({
            ...empty,
            has_more: true,
            next_cursor: "discard",
            accounts: [{ ...card, account_id: "discard" }],
            removed: [{ transaction_id: "discard", account_id: "a" }],
          });
        }
        if (cursors.length === 2) {
          return Response.json({
            error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION",
          }, { status: 400 });
        }
        if (cursors.length === 3) {
          return new Response(
            JSON.stringify({
              ...empty,
              added: [purchase],
              accounts: [card, {
                ...card,
                type: "depository",
                account_id: "a",
              }],
              has_more: true,
              next_cursor: "second",
            })
              .replace('"4.50"', "90071992547409.93"),
          );
        }
        return Response.json({
          ...empty,
          modified: [{ ...purchase, amount: -8.25 }],
          accounts: [{ ...card, balances: { ...card.balances, current: 7 } }],
          next_cursor: "last",
        });
      case "/rest/v1/rpc/complete_transaction_sync": {
        commits++;
        equal(body.p_start_cursor, "start");
        equal(body.p_next_cursor, "last");
        equal(body.p_pages, 2);
        deepStrictEqual(body.p_balances, [
          {
            account: "card",
            balance: "-700",
            available: null,
            currency: "USD",
            as_of: null,
          },
          {
            account: "a",
            balance: "1234",
            available: null,
            currency: "USD",
            as_of: null,
          },
        ]);
        deepStrictEqual(
          (body.p_changes as JsonObject[]).map((c) => c.amount_minor),
          ["-9007199254740993", "825"],
        );
        return new Response(null, { status: 204 });
      }
      default:
        throw new Error("Unexpected endpoint");
    }
  }, async () => {
    ciphertext = await sealToken(
      await loadItemKey(),
      "access-sandbox-test",
      "owner",
      "item",
    );
    equal((await run({ itemId: "spoof" })).status, 403);
    deepStrictEqual(await (await run()).json(), { status: "complete" });
    deepStrictEqual(cursors, ["start", "discard", "start", "second"]);
    equal(commits, 1);
    equal(registrations, 1);
  });
});

Deno.test("Initial sync handles an empty cursor, rejects invalid dispatches and sanitizes failure reports", async () => {
  let ciphertext = "";
  let scenario = "denied";
  const failures: unknown[] = [];
  let mutations = 0;
  await mocked(({ pathname }, body) => {
    switch (pathname) {
      case "/rest/v1/rpc/claim_transaction_sync":
        return Response.json(
          scenario === "denied" ? null : {
            run_id: "run",
            user_id: "owner",
            plaid_item_id: "item",
            ciphertext,
            cursor: null,
            registered_webhook: webhookUrl,
          },
        );
      case "/transactions/sync":
        equal("cursor" in body, false);
        if (scenario === "pagination_error") {
          mutations++;
          return Response.json({
            error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION",
          }, { status: 400 });
        }
        if (scenario === "invalid_data") {
          return Response.json({ ...empty, added: [{}] });
        }
        if (scenario === "provider_error") {
          return Response.json({ error_message: "private detail" }, {
            status: 500,
          });
        }
        return Response.json(empty);
      case "/rest/v1/rpc/complete_transaction_sync":
        equal(body.p_next_cursor, "");
        deepStrictEqual(body.p_changes, []);
        deepStrictEqual(body.p_balances, []);
        return new Response(null, {
          status: scenario === "write_failed" ? 500 : 204,
        });
      case "/rest/v1/rpc/fail_transaction_sync":
        failures.push(body.p_error);
        return new Response(null, { status: 204 });
      default:
        throw new Error("Unexpected endpoint");
    }
  }, async () => {
    ciphertext = await sealToken(
      await loadItemKey(),
      "access-sandbox-test",
      "owner",
      "item",
    );
    equal((await run()).status, 403);
    scenario = "empty";
    equal((await run()).status, 200);
    const expected = [
      "invalid_data",
      "provider_error",
      "write_failed",
      "pagination_error",
      "token_unavailable",
    ];
    for (scenario of expected) {
      if (scenario === "token_unavailable") {
        ciphertext = await sealToken(
          await loadItemKey(),
          "access-production-test",
          "owner",
          "item",
        );
      }
      const response = await run();
      equal(response.status, 503);
      deepStrictEqual(await response.json(), { code: "sync_failed" });
    }
    deepStrictEqual(failures, expected);
    equal(mutations, 3);
  });
});

Deno.test("Webhook verifies exact body, fresh signature and environment before queueing", async () => {
  const pair = await generateKeyPair("ES256");
  const key = {
    ...await exportJWK(pair.publicKey),
    kid: "test",
    alg: "ES256",
    use: "sig",
    expired_at: null,
  };
  const event = {
    environment: "sandbox",
    webhook_type: "TRANSACTIONS",
    webhook_code: "SYNC_UPDATES_AVAILABLE",
    item_id: "item",
  };
  const raw = JSON.stringify(event, null, 2);
  async function sign(body: string, age = 0) {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(body),
    );
    const hash = Array.from(
      new Uint8Array(digest),
      (v) => v.toString(16).padStart(2, "0"),
    ).join("");
    return await new SignJWT({ request_body_sha256: hash }).setProtectedHeader({
      alg: "ES256",
      kid: "test",
    })
      .setIssuedAt(Math.floor(Date.now() / 1000) - age).sign(pair.privateKey);
  }
  function send(body: string, jwt: string) {
    return webhook(
      new Request("https://webhook.test", {
        method: "POST",
        headers: { "plaid-verification": jwt },
        body,
      }),
    );
  }
  let count = 0;
  let expired = false;
  await mocked(({ pathname }, body) => {
    if (pathname === "/webhook_verification_key/get") {
      equal(body.key_id, "test");
      return Response.json({ key: { ...key, expired_at: expired ? 1 : null } });
    }
    if (pathname.endsWith("/hosted_event")) {
      equal(body.p_status, "success");
      equal(String(body.p_digest).length, 64);
      equal(JSON.stringify(body).includes("sandbox-secret"), false);
      count++;
      return Response.json(null);
    }
    if (pathname.endsWith("/item_attention")) {
      equal(body.p_reason, "login_required");
      count++;
      return Response.json(null);
    }
    if (pathname.endsWith("/queue_investment_webhook")) {
      equal(body.p_plaid_item_id, "item");
      equal(body.p_full, count === 5 || count === 6);
      equal(body.p_stream, count === 4 ? "holdings" : "activity");
      count++;
      return Response.json(null);
    }
    equal(pathname, "/rest/v1/rpc/queue_plaid_webhook");
    deepStrictEqual(body, {
      p_plaid_item_id: "item",
      p_environment: Deno.env.get("PLAID_ENV"),
    });
    count++;
    return new Response(null, { status: 204 });
  }, async () => {
    const signed = await sign(raw);
    equal((await send(raw, "")).status, 401);
    equal((await send(raw, signed + "xx")).status, 401);
    equal((await send(raw + " ", signed)).status, 401);
    equal((await send(raw, await sign(raw, 360))).status, 401);
    expired = true;
    equal((await send(raw, signed)).status, 401);
    expired = false;
    const production = raw.replace("sandbox", "production");
    equal((await send(production, await sign(production))).status, 400);
    const legacy = raw.replace("SYNC_UPDATES_AVAILABLE", "DEFAULT_UPDATE");
    equal((await send(legacy, await sign(legacy))).status, 200);
    equal(count, 0);
    equal((await send(raw, signed)).status, 200);
    equal(count, 1);
    Deno.env.set("PLAID_ENV", "production");
    equal((await send(raw, signed)).status, 400);
    equal((await send(production, await sign(production))).status, 200);
    equal(count, 2);
    Deno.env.set("PLAID_ENV", "sandbox");
    const link = JSON.stringify({
      environment: "sandbox",
      webhook_type: "LINK",
      webhook_code: "SESSION_FINISHED",
      status: "success",
      link_token: "link-sandbox-secret",
      link_session_id: "session",
      public_tokens: ["public-sandbox-secret"],
    });
    equal((await send(link, signed)).status, 401);
    equal((await send(link, await sign(link))).status, 200);
    const login = JSON.stringify({
      ...event,
      webhook_type: "ITEM",
      webhook_code: "ERROR",
      error: { error_code: "ITEM_LOGIN_REQUIRED" },
    });
    equal((await send(login, await sign(login))).status, 200);
    equal(count, 4);
    for (
      const [webhook_type, webhook_code, cancelled_investments_transactions]
        of [
          ["HOLDINGS", "DEFAULT_UPDATE", 0],
          ["INVESTMENTS_TRANSACTIONS", "HISTORICAL_UPDATE", 0],
          ["INVESTMENTS_TRANSACTIONS", "DEFAULT_UPDATE", 1],
          ["INVESTMENTS_TRANSACTIONS", "DEFAULT_UPDATE", 0],
        ]
    ) {
      const body = JSON.stringify({
        ...event,
        webhook_type,
        webhook_code,
        cancelled_investments_transactions,
      });
      equal((await send(body, await sign(body))).status, 200);
    }
    equal(count, 8);
  });
});

Deno.test("A Production worker keeps importing with new links disabled", async () => {
  let ciphertext = "";
  let commits = 0;
  await mocked(({ pathname }, body) => {
    switch (pathname) {
      case "/rest/v1/rpc/claim_transaction_sync":
        deepStrictEqual(body, {
          p_environment: "production",
          p_ticket: ticket,
        });
        return Response.json({
          run_id: "run",
          user_id: "owner",
          plaid_item_id: "item",
          cursor: null,
          ciphertext,
          registered_webhook: Deno.env.get("PLAID_WEBHOOK_URL"),
        });
      case "/transactions/sync":
        equal(body.access_token, "access-production-test");
        return Response.json({
          ...empty,
          next_cursor: "ready",
          added: [purchase],
        });
      case "/rest/v1/rpc/complete_transaction_sync":
        equal((body.p_changes as JsonObject[])[0].amount_minor, "-450");
        commits++;
        return new Response(null, { status: 204 });
      default:
        throw new Error("Unexpected endpoint");
    }
  }, async () => {
    Deno.env.set("PLAID_ENV", "production");
    Deno.env.set(
      "PLAID_WEBHOOK_URL",
      "https://supabase.test/functions/v1/plaid-webhook",
    );
    ciphertext = await sealToken(
      await loadItemKey(),
      "access-production-test",
      "owner",
      "item",
    );
    equal((await run()).status, 200);
    equal(commits, 1);
  });
});

Deno.test("Investment jobs preserve exact fields, paginate, and fail closed on inconsistent history", async () => {
  let ciphertext = "";
  let scenario = "holdings";
  const commits: JsonObject[] = [];
  const failures: unknown[] = [];
  const accounts = [{
    account_id: "acct",
    type: "investment",
    name: "Schwab",
    balances: { current: 120, iso_currency_code: "USD" },
  }];
  const securities = [{ security_id: "s", name: "Fund" }];
  await mocked(({ pathname }, body) => {
    switch (pathname) {
      case "/rest/v1/rpc/claim_investment_sync":
        return Response.json(
          scenario === "stale" ? null : {
            run_id: "run",
            user_id: "owner",
            plaid_item_id: "item",
            registered_webhook: webhookUrl,
            ciphertext,
            stream: scenario === "holdings" ? "holdings" : "activity",
            start: "2026-01-01",
            end: "2026-12-31",
          },
        );
      case "/investments/holdings/get":
        return new Response(
          JSON.stringify({
            accounts,
            securities,
            holdings: [{
              account_id: "acct",
              security_id: "s",
              iso_currency_code: "USD",
              quantity: "Q",
              institution_value: "V",
              cost_basis: null,
              institution_price: "P",
            }],
          }).replace('"Q"', "0.1234567890123456789")
            .replace('"V"', "90071992547409.93").replace('"P"', "0.00000123"),
        );
      case "/investments/transactions/get": {
        if (scenario === "pending") {
          return Response.json({ error_code: "PRODUCT_NOT_READY" }, {
            status: 400,
          });
        }
        if (scenario === "login") {
          return Response.json({ error_code: "ITEM_LOGIN_REQUIRED" }, {
            status: 400,
          });
        }
        equal(body.start_date, "2026-01-01");
        const offset = (body.options as JsonObject).offset;
        const first = offset === 0;
        return Response.json({
          accounts,
          securities,
          total_investment_transactions: !first && scenario === "changing"
            ? 3
            : 2,
          investment_transactions: !first && scenario === "missing" ? [] : [{
            investment_transaction_id: first || scenario === "duplicate"
              ? "one"
              : "two",
            account_id: "acct",
            date: "2026-12-01",
            security_id: first ? "s" : null,
            iso_currency_code: "USD",
            amount: first ? 12.34 : -4.5,
            type: first ? "buy" : "cash",
            subtype: first ? "buy" : "qualified dividend",
            fees: first ? 0.02 : null,
          }],
        });
      }
      case "/rest/v1/rpc/complete_investment_sync":
        commits.push(body.p_batch as JsonObject);
        return Response.json(null);
      case "/rest/v1/rpc/fail_investment_sync":
        failures.push(body.p_error);
        return Response.json(null);
      default:
        throw Error("Unexpected investment call");
    }
  }, async () => {
    ciphertext = await sealToken(
      await loadItemKey(),
      "access-sandbox-test",
      "owner",
      "item",
    );
    const runInvestment = async () =>
      (await invest(
        new Request("https://worker.test", {
          method: "POST",
          body: JSON.stringify({ ticket }),
        }),
      )).status;
    equal(await runInvestment(), 200);
    const position = (commits[0].rows as JsonObject[])[0];
    equal(position.quantity, "0.1234567890123456789");
    equal(position.price, "0.00000123");
    equal(position.value, "9007199254740993");
    equal(position.basis, null);
    scenario = "history";
    equal(await runInvestment(), 200);
    equal(commits[1].pages, 2);
    const [buy, dividend] = commits[1].rows as JsonObject[];
    equal(buy.amount, "-1234");
    equal(buy.fees, "2");
    equal(dividend.amount, "450");
    equal(dividend.kind, "dividend");
    equal(dividend.security, null);
    for (scenario of ["changing", "missing", "duplicate", "pending", "login"]) {
      equal(await runInvestment(), 503);
    }
    scenario = "stale";
    equal(await runInvestment(), 403);
    equal(commits.length, 2);
    deepStrictEqual(failures, [
      "pagination_error",
      "pagination_error",
      "pagination_error",
      "not_ready",
      "login_required",
    ]);
  });
});

Deno.test("Wallet import tolerates absent names and counts optional fields without retaining participant metadata", () => {
  const page = normalizePage({
    ...empty,
    next_cursor: "next",
    added: [{
      ...purchase,
      amount: "-19.05",
      name: null,
      payment_meta: { payer: "sensitive payer", reason: "sensitive note" },
      counterparties: [{ name: "sensitive participant" }],
      original_description: "sensitive description",
    }],
  }, true);
  const change = page.changes[0];
  if (change.operation !== "added") throw Error();
  equal(change.amount_minor, "1905");
  equal(change.description_raw, null);
  equal(change.merchant_name_raw, null);
  equal(JSON.stringify(change).includes("sensitive"), false);
  const flags = JSON.parse(JSON.stringify(change));
  equal(flags.has_counterparty, true);
  equal(flags.has_payer, true);
  equal(flags.has_payee, false);
  equal(flags.has_reason, true);
  equal(flags.has_original, true);
});
