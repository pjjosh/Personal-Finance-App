import { deepStrictEqual, equal, rejects } from "node:assert/strict";
import { handler as create } from "../create-link-token/index.ts";
import { handler as retired } from "../exchange-public-token/index.ts";
import { handler as worker } from "../sync-transactions/index.ts";
import { loadItemKey, openToken, sealToken } from "./token-encryption.ts";
import { context, linkDigest } from "./hosted-link.ts";
import { plaidClient } from "./plaid.ts";

const user = "00000000-0000-0000-0000-000000000011";
const id = "00000000-0000-0000-0000-000000000012";
const url = "https://secure.plaid.com/hl/example";
const base = "https://project.supabase.co";
const post = (body: object, auth = true) =>
  new Request("https://edge.test", {
    method: "POST",
    headers: auth ? { Authorization: "Bearer owner.test.jwt" } : {},
    body: JSON.stringify(body),
  });
const run = () => worker(post({ kind: "link", ticket: id }, false));

async function setup(test: () => Promise<void>) {
  const env = {
    PLAID_ENV: "sandbox",
    PLAID_PRODUCTION_LINKING_ENABLED: "false",
    PLAID_OWNER_ID: user,
    PLAID_CLIENT_ID: "fake",
    PLAID_SECRET: "fake",
    PLAID_WEBHOOK_URL: base + "/functions/v1/plaid-webhook",
    PLAID_ITEM_ENCRYPTION_KEY: btoa("k".repeat(32)),
    SUPABASE_URL: base,
    SUPABASE_PUBLISHABLE_KEYS: '{"default":"client"}',
    SUPABASE_SECRET_KEYS: '{"default":"sb_secret_mock"}',
  };
  const old = Object.keys(env).map((k) => [k, Deno.env.get(k)] as const);
  const fetch = globalThis.fetch;
  try {
    for (const [k, v] of Object.entries(env)) Deno.env.set(k, v);
    await test();
  } finally {
    globalThis.fetch = fetch;
    for (const [k, v] of old) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
}

Deno.test("Hosted Link recovers a lost webhook, seals the Item and retries discovery without a second exchange", () =>
  setup(async () => {
    const key = await loadItemKey();
    let encrypted = "",
      checkpoint = "",
      exchanges = 0,
      discovery = 0,
      finishes = 0;
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = JSON.parse(String((init as RequestInit)?.body ?? "{}"));
      const headers = new Headers((init as RequestInit)?.headers);
      if (path.startsWith("/rest/")) {
        equal(headers.get("apikey"), "sb_secret_mock");
      }
      switch (path.split("/").pop()) {
        case "user":
          equal(headers.get("apikey"), "client");
          return Response.json({ id: user, role: "authenticated" });
        case "reserve_hosted_link":
          equal(body.p_user_id, user);
          equal(body.p_target, null);
          return Response.json({ id });
        case "create":
          deepStrictEqual(body.hosted_link, {
            url_lifetime_seconds: 900,
            is_mobile_app: false,
          });
          deepStrictEqual(body.products, ["transactions"]);
          equal(body.redirect_uri, undefined);
          return Response.json({
            hosted_link_url: url,
            link_token: "link-sandbox-test",
            expiration: "test",
          });
        case "publish_hosted_link":
          equal(body.p_digest, await linkDigest("link-sandbox-test"));
          encrypted = body.p_ciphertext;
          equal(
            await openToken(key, encrypted, user, context(id)),
            "link-sandbox-test",
          );
          await rejects(openToken(key, encrypted, user, id));
          return Response.json(null);
        case "claim_hosted_job":
          return Response.json({
            user_id: user,
            id,
            lease: id,
            update: false,
            ...(checkpoint
              ? { item_id: "item", ciphertext: checkpoint, institution: "bank" }
              : { encrypted_link: encrypted }),
          });
        case "begin_hosted_exchange":
          equal(body.p_institution, "bank");
          return Response.json(true);
        case "exchange":
          exchanges++;
          equal(body.public_token, "public-sandbox-test");
          return Response.json({
            item_id: "item",
            access_token: "access-sandbox-test",
          });
        case "checkpoint_hosted_item":
          checkpoint = body.p_ciphertext;
          equal(
            await openToken(key, checkpoint, user, "item"),
            "access-sandbox-test",
          );
          await rejects(openToken(key, checkpoint, id, "item"));
          return Response.json(null);
        case "get":
          if (path === "/link/token/get") {
            equal(body.link_token, "link-sandbox-test");
            return Response.json({
              link_token: body.link_token,
              link_sessions: [{
                finished_at: "now",
                results: {
                  item_add_results: [{
                    public_token: "public-sandbox-test",
                    institution: { institution_id: "bank" },
                  }],
                },
              }],
            });
          }
          equal(body.access_token, "access-sandbox-test");
          if (++discovery === 1) return new Response(null, { status: 500 });
          return new Response(
            '{"item":{"institution_id":"bank"},"accounts":[{"account_id":"acc","name":"Card","type":"credit","balances":{"iso_currency_code":"USD","current":90071992547409.93}}]}',
          );
        case "get_by_id":
          return Response.json({ institution: { name: "Bank" } });
        case "finish_hosted_job":
          equal(body.p_result, "ready");
          equal(body.p_accounts[0].current_balance_minor, "-9007199254740993");
          finishes++;
          return Response.json(null);
        default:
          throw Error("Unexpected API");
      }
    };
    equal((await create(post({}, false))).status, 401);
    equal((await retired(post({ publicToken: "test" }))).status, 410);
    const response = await create(
      post({ action: "connect", confirm: "sandbox" }),
    );
    deepStrictEqual(await response.json(), { id, url });
    equal((await run()).status, 503);
    equal((await run()).status, 200);
    equal(exchanges, 1);
    equal(finishes, 1);
  }));

Deno.test("Production owner, activation, project and confirmation gates. Update mode needs no new exchange", () =>
  setup(async () => {
    Deno.env.set("PLAID_ENV", "production");
    Deno.env.set("PLAID_OWNER_ID", id);
    let creates = 0, ready = false, encrypted = "";
    const key = await loadItemKey();
    const ciphertext = await sealToken(
      key,
      "access-production-test",
      user,
      "existing",
    );
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = JSON.parse(String((init as RequestInit)?.body ?? "{}"));
      switch (path.split("/").pop()) {
        case "user":
          return Response.json({ id: user, role: "authenticated" });
        case "reserve_hosted_link":
          if (!body.p_target) return Response.json(null);
          equal(body.p_target, id);
          return Response.json({ id, item_id: "existing", ciphertext });
        case "create":
          creates++;
          equal(body.access_token, "access-production-test");
          equal(body.products, undefined);
          return Response.json({
            link_token: "link-production-repair",
            hosted_link_url: url,
            expiration: "later",
          });
        case "publish_hosted_link":
          encrypted = body.p_ciphertext;
          return Response.json(null);
        case "claim_hosted_job":
          return Response.json({
            id,
            user_id: user,
            update: true,
            lease: id,
            item_id: "existing",
            ciphertext,
            encrypted_link: encrypted,
            session_id: "repair",
            outcome: "success",
          });
        case "get":
          if (path === "/link/token/get") {
            return Response.json({
              link_token: body.link_token,
              link_sessions: [
                { finished_at: "now", link_session_id: "repair", results: {} },
              ],
            });
          }
          equal(body.access_token, "access-production-test");
          return Response.json({
            item: { institution_id: "ins_56" },
            accounts: [{
              account_id: "1",
              type: "credit",
              name: "Card",
              balances: {},
            }],
          });
        case "get_by_id":
          return Response.json({ institution: { name: "Chase" } });
        case "finish_hosted_job":
          ready = body.p_result === "ready";
          return Response.json(null);
        default:
          throw Error("Unexpected request");
      }
    };
    const connect = () =>
      create(post({ action: "connect", confirm: "production" }));
    equal((await connect()).status, 403);
    Deno.env.set("PLAID_OWNER_ID", user);
    equal((await connect()).status, 409);
    Deno.env.set("PLAID_PRODUCTION_LINKING_ENABLED", "true");
    equal(
      (await create(post({ action: "connect", confirm: "sandbox" }))).status,
      409,
    );
    equal((await connect()).status, 409);
    Deno.env.set("PLAID_WEBHOOK_URL", "https://other.test/");
    equal((await connect()).status, 503);
    Deno.env.set("PLAID_WEBHOOK_URL", base + "/functions/v1/plaid-webhook");
    Deno.env.set("PLAID_PRODUCTION_LINKING_ENABLED", "false");
    equal(
      (await create(
        post({ action: "reauth", itemId: id, confirm: "production" }),
      )).status,
      200,
    );
    equal((await run()).status, 200);
    equal(ready, true);
    equal(creates, 1);
  }));

Deno.test("Reject ambiguous results and wait for matching completion", () =>
  setup(async () => {
    const token = "link-sandbox-id";
    const session = (sessions: object[], update = false) => {
      globalThis.fetch = () =>
        Promise.resolve(
          Response.json({ link_token: token, link_sessions: sessions }),
        );
      return plaidClient().session(token, "session", null, update);
    };
    const s = { link_session_id: "session", finished_at: "now" };
    equal((await session([])).state, "waiting");
    equal(
      (await session([{ ...s, link_session_id: "wrong" }])).state,
      "waiting",
    );
    equal((await session([{ ...s, exit: {} }])).state, "exited");
    equal((await session([s, s])).state, "review");
    equal(
      (await session([{ ...s, results: { item_add_results: [{}, {}] } }]))
        .state,
      "review",
    );
    equal(
      (await session([{ ...s, events: [{ event_name: "HANDOFF" }] }], true))
        .state,
      "updated",
    );
  }));

Deno.test("Sandbox investments cannot create an unspecified live connection or change products", () =>
  setup(async () => {
    const paths: string[] = [];
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/user")) {
        return Response.json({ id: user, role: "authenticated" });
      }
      paths.push(path);
      if (path.endsWith("/reserve_investment_link")) {
        return Response.json({ id });
      }
      if (path.endsWith("/create")) {
        const body = JSON.parse(String((init as RequestInit)?.body));
        deepStrictEqual(body.products, ["investments"]);
        equal(body.investments.async_update, true);
        return Response.json({
          hosted_link_url: url,
          link_token: "link-sandbox-example",
          expiration: "test",
        });
      }
      return Response.json(null);
    };
    const connect = {
      action: "connect",
      confirm: "sandbox",
      product: "investments",
    };
    equal(
      (await create(post({ ...connect, action: "reauth", itemId: id }))).status,
      409,
    );
    Deno.env.set("PLAID_ENV", "production");
    Deno.env.set("PLAID_PRODUCTION_LINKING_ENABLED", "true");
    equal(
      (await create(post({ ...connect, confirm: "production" }))).status,
      409,
    );
    equal(paths.length, 0);
    Deno.env.set("PLAID_ENV", "sandbox");
    equal((await create(post(connect))).status, 200);
    deepStrictEqual(paths, [
      "/rest/v1/rpc/reserve_investment_link",
      "/link/token/create",
      "/rest/v1/rpc/publish_hosted_link",
    ]);
  }));

Deno.test("Live investments require both the switch and a supported institution", () =>
  setup(async () => {
    Deno.env.set("PLAID_ENV", "production");
    let target = "";
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/user")) {
        return Response.json({ id: user, role: "authenticated" });
      }
      const body = JSON.parse(String((init as RequestInit).body));
      if (path.endsWith("/hosted_status")) {
        return Response.json({
          configured: true,
          available: false,
          investment_targets: ["ins_12", "ins_11"],
          items: [{ bank: "chase" }],
        });
      }
      if (path.endsWith("/reserve_live_investment_link")) {
        target = body.p_institution;
        return Response.json({ id });
      }
      if (path.endsWith("/create")) {
        deepStrictEqual(body.products, ["investments"]);
        return Response.json({
          hosted_link_url: url,
          link_token: "link-production-test",
          expiration: "test",
        });
      }
      if (path.endsWith("/publish_hosted_link")) return Response.json(null);
      throw Error("Unexpected endpoint");
    };
    const connect = (bank: string) =>
      create(
        post({
          action: "connect",
          product: "investments",
          confirm: "production",
          bank,
        }),
      );
    const status = await (await create(post({ action: "status" }))).json();
    deepStrictEqual(status.investmentBanks, ["fidelity", "schwab"]);
    equal(status.investmentLinking, false);
    equal((await connect("fidelity")).status, 409);
    Deno.env.set("PLAID_PRODUCTION_LINKING_ENABLED", "true");
    equal((await connect("other")).status, 409);
    equal((await connect("fidelity")).status, 409);
    const now = Math.floor(Date.now() / 1000);
    const windowFor = (id: string, seconds: number) =>
      Deno.env.set(
        "PLAID_PRODUCTION_LINKING_ENABLED",
        id + ":" + (now + seconds),
      );
    windowFor("ins_12", -1);
    equal((await connect("fidelity")).status, 409);
    windowFor("ins_12", 3600);
    equal((await connect("fidelity")).status, 409);
    windowFor("ins_12", 600);
    equal((await connect("schwab")).status, 409);
    equal(
      (await (await create(post({ action: "status" }))).json())
        .investmentLinking,
      true,
    );
    equal(target, "");
    equal((await connect("fidelity")).status, 200);
    equal(target, "ins_12");
    windowFor("ins_11", 600);
    equal((await connect("schwab")).status, 200);
    equal(target, "ins_11");
  }));
