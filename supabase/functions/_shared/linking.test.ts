import { deepStrictEqual, equal, rejects } from "node:assert/strict";
import { handler as createLinkToken } from "../create-link-token/index.ts";
import { handler as exchangePublicToken } from "../exchange-public-token/index.ts";
import { loadItemKey, openToken, sealToken } from "./token-encryption.ts";

const userId = "00000000-0000-0000-0000-000000000011";
const attemptId = "00000000-0000-0000-0000-000000000012";
const publicToken = "public-sandbox-example";

Deno.test("Link checkpoints the encrypted Item before discovery and resumes after a failure", async () => {
  const env = {
    SUPABASE_URL: "https://supabase.test",
    SUPABASE_PUBLISHABLE_KEYS: '{"default":"client-test-key"}',
    SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}',
    PLAID_CLIENT_ID: "test-client",
    PLAID_WEBHOOK_URL: "https://example.test/functions/v1/plaid-webhook",
    PLAID_SECRET: "test-secret",
    PLAID_ITEM_ENCRYPTION_KEY: btoa("a".repeat(32)),
  };
  const oldEnv = Object.keys(env).map((name) =>
    [name, Deno.env.get(name)] as const
  );
  const originalFetch = globalThis.fetch;
  let checkpoint: string | undefined;
  let exchanges = 0;
  let discoveryCalls = 0;
  let ready = false;
  let rejectCredentials = false;
  let failedAssertion: unknown;
  const request = (body: object, bearer = "owner.test.jwt") =>
    new Request("https://functions.test", {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(body),
    });

  try {
    for (const [name, value] of Object.entries(env)) Deno.env.set(name, value);
    const respond = (
      input: string | URL | Request,
      init?: RequestInit,
    ): Response => {
      try {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (url.pathname === "/auth/v1/user") {
          equal(headers.get("apikey"), "client-test-key");
          equal(headers.get("Authorization"), "Bearer owner.test.jwt");
          return Response.json({ id: userId, role: "authenticated" });
        }
        if (url.hostname === "supabase.test") {
          equal(headers.get("apikey"), "sb_secret_test");
          equal(headers.get("Authorization"), null);
          equal(body.p_user_id, userId);
          switch (url.pathname) {
            case "/rest/v1/rpc/create_plaid_link_attempt":
              equal(body.p_expires_at, "2026-12-12T00:00:00Z");
              return Response.json(attemptId);
            case "/rest/v1/rpc/claim_plaid_link_attempt":
              equal(body.p_has_token, !checkpoint);
              return Response.json(
                ready ? { status: "ready" } : checkpoint
                  ? {
                    status: "discover",
                    item_id: "item-test",
                    ciphertext: checkpoint,
                  }
                  : { status: "exchange" },
              );
            case "/rest/v1/rpc/save_plaid_link_item":
              equal(body.p_item_id, "item-test");
              equal(body.p_ciphertext.startsWith("v1."), true);
              equal(body.p_ciphertext.includes("access-sandbox-test"), false);
              checkpoint = body.p_ciphertext;
              return new Response(null, { status: 204 });
            case "/rest/v1/rpc/finish_plaid_account_discovery":
              equal(body.p_institution_id, "ins_test");
              equal(body.p_institution_name, "Sandbox bank");
              deepStrictEqual(
                body.p_accounts.map((account: Record<string, unknown>) => [
                  account.name,
                  account.current_balance_minor,
                  account.available_balance_minor,
                  account.currency_code,
                ]),
                [
                  ["Checking", "9007199254740993", "101", "USD"],
                  ["Card", "-543", null, "USD"],
                  ["Other", null, null, null],
                ],
              );
              ready = true;
              return new Response(null, { status: 204 });
            default:
              throw new Error("Unexpected database call");
          }
        }
        equal(url.hostname, "sandbox.plaid.com");
        equal(headers.get("PLAID-SECRET"), "test-secret");
        switch (url.pathname) {
          case "/link/token/create":
            equal(body.user.client_user_id, userId);
            deepStrictEqual(body.products, ["transactions"]);
            equal(body.webhook, env.PLAID_WEBHOOK_URL);
            if (rejectCredentials) {
              return Response.json({
                error_code: "INVALID_API_KEYS",
                error_message: "Provider details stay server-side",
              }, { status: 400 });
            }
            return Response.json({
              link_token: "link-sandbox-test",
              expiration: "2026-12-12T00:00:00Z",
            });
          case "/item/public_token/exchange":
            exchanges++;
            deepStrictEqual(body, { public_token: publicToken });
            return Response.json({
              access_token: "access-sandbox-test",
              item_id: "item-test",
            });
          case "/accounts/get":
            if (!checkpoint) {
              throw new Error(
                "Discovery must start from an encrypted checkpoint",
              );
            }
            equal(body.access_token, "access-sandbox-test");
            if (++discoveryCalls === 1) {
              return Response.json({ secret_detail: "provider payload" }, {
                status: 500,
              });
            }
            return new Response(
              `{"item":{"institution_id":"ins_test"},"accounts":[
              {"account_id":"a","name":"Checking","type":"depository",
                "balances":{"current":90071992547409.93,"available":1.005,"iso_currency_code":"USD"}},
              {"account_id":"b","name":"Card","type":"credit",
                "balances":{"current":5.43,"available":null,"iso_currency_code":"USD"}},
              {"account_id":"c","name":"Other","type":"other",
                "balances":{"current":5.43,"unofficial_currency_code":"POINTS"}}
            ]}`,
            );
          case "/institutions/get_by_id":
            equal(body.institution_id, "ins_test");
            return Response.json({ institution: { name: "Sandbox bank" } });
          default:
            throw new Error("Unexpected Plaid call");
        }
      } catch (error) {
        failedAssertion = error;
        throw error;
      }
    };
    globalThis.fetch = (input, init) =>
      Promise.resolve().then(() => respond(input, init));

    equal((await createLinkToken(request({}, "client-test-key"))).status, 401);
    deepStrictEqual(
      await (await createLinkToken(request({ user_id: "spoofed" }))).json(),
      {
        attemptId,
        linkToken: "link-sandbox-test",
      },
    );
    const invalid = await exchangePublicToken(
      request({ attemptId, publicToken: "public-production-example" }),
    );
    equal(invalid.status, 400);

    const failed = await exchangePublicToken(
      request({ attemptId, publicToken }),
    );
    equal(failed.status, 503);
    deepStrictEqual(await failed.json(), { code: "connection_unavailable" });
    deepStrictEqual(
      await (await exchangePublicToken(request({ attemptId }))).json(),
      { status: "ready" },
    );
    deepStrictEqual(
      await (await exchangePublicToken(request({ attemptId }))).json(),
      { status: "ready" },
    );
    equal(exchanges, 1);
    equal(discoveryCalls, 2);
    equal(failedAssertion, undefined);

    rejectCredentials = true;
    const rejected = await createLinkToken(request({}));
    equal(rejected.status, 503);
    deepStrictEqual(await rejected.json(), {
      code: "sandbox_credentials_rejected",
    });

    const key = await loadItemKey();
    const first = await sealToken(key, "test-token", userId, "item");
    const second = await sealToken(key, "test-token", userId, "item");
    equal(first === second, false);
    equal(await openToken(key, first, userId, "item"), "test-token");
    await rejects(openToken(key, first, userId, "different-item"));
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of oldEnv) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
