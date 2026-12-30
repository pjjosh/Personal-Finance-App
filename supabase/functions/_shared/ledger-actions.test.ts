import { equal } from "node:assert/strict";
import { handler } from "../ledger-actions/index.ts";

Deno.test("Ledger mutations bind owner and environment, validate actions and report stale versions", async () => {
  const owner = "00000000-0000-0000-0000-000000000001";
  const env = {
    PLAID_ENV: "sandbox",
    SUPABASE_URL: "https://supabase.test",
    SUPABASE_PUBLISHABLE_KEYS: '{"default":"test"}',
    SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}',
    PLAID_OWNER_ID: "different",
  };
  const original = Object.keys(env).map((k) => [k, Deno.env.get(k)] as const);
  const fetch = globalThis.fetch;
  const edit = {
    action: "edit",
    id: owner,
    version: "2026-12-01T12:00:00.000010Z",
    mode: "sandbox",
    user_id: "forged",
    data: { category: null, flow: "auto", merchant: "", note: "Keep" },
  };
  const send = (body: object, auth = true) =>
    handler(
      new Request("https://ledger.test", {
        method: "POST",
        headers: auth ? { Authorization: "Bearer a.b.c" } : {},
        body: JSON.stringify(body),
      }),
    );
  let calls = 0;
  let saved = true;
  try {
    for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
    globalThis.fetch = (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === "/auth/v1/user") {
        return Promise.resolve(
          Response.json({ id: owner, role: "authenticated" }),
        );
      }
      calls++;
      const body = JSON.parse(String((init as RequestInit)?.body));
      if (body.p_action.endsWith("_category")) {
        equal(path, "/rest/v1/rpc/manage_category");
        equal(body.p_user, owner);
        equal(body.p_provider, "plaid_sandbox");
        if (!saved) return Promise.resolve(Response.json(null));
        return Promise.resolve(
          Response.json(
            body.p_data.name === "Taken"
              ? { duplicate: true }
              : { id: owner, name: "Books", user_id: owner },
          ),
        );
      }
      equal(
        path,
        body.p_action.endsWith("_rule")
          ? "/rest/v1/rpc/manage_payment_rule"
          : ["allocate", "reject_reimbursement"].includes(body.p_action)
          ? "/rest/v1/rpc/edit_reimbursements"
          : "/rest/v1/rpc/edit_connected_transaction",
      );
      equal(body.p_user, owner);
      equal(body.p_provider, "plaid_sandbox");
      if (body.p_action.endsWith("_rule")) {
        return Promise.resolve(Response.json(
          !saved ? null : body.p_action === "preview_rule"
            ? {
              stamp: "a".repeat(64),
              count: 3,
              unchanged: 0,
              totals: [{ currency: "USD", afterSpending: "780000" }],
              examples: [],
            }
            : { saved: true },
        ));
      }
      return Promise.resolve(Response.json(saved));
    };
    equal((await send(edit, false)).status, 401);
    equal((await send({ ...edit, mode: "production" })).status, 400);
    equal(
      (await send({ ...edit, data: { ...edit.data, flow: "invalid" } })).status,
      400,
    );
    equal((await send({ ...edit, action: "confirm" })).status, 400);
    equal(
      (await send({ ...edit, action: "save_rule", data: { kind: "regex" } }))
        .status,
      400,
    );
    equal(calls, 0);
    equal((await send(edit)).status, 200);
    equal(
      (await send({
        ...edit,
        action: "save_rule",
        id: null,
        version: null,
        data: {
          kind: "merchant_exact",
          term: "Shop",
          history: false,
          channel: null,
          direction: null,
          flow: null,
          amount: null,
          currency: null,
          account: null,
          category: owner,
          priority: 5,
          active: true,
        },
      })).status,
      200,
    );
    const draft = {
      kind: "description_contains",
      term: "Example Property",
      category: owner,
      priority: 5,
      active: true,
      history: true,
      channel: "zelle",
      direction: "outgoing",
      flow: "expense",
      account: owner,
      amount: "260000",
      currency: "USD",
    };
    const preview = {
      ...edit,
      id: null,
      version: null,
      action: "preview_rule",
      data: draft,
    };
    for (
      const bad of [
        { term: "Zelle payment to" },
        { term: "$2600" },
        { term: "venmo" },
        { amount: 260000 },
        { currency: null },
        { direction: null },
        { direction: "incoming" },
        { flow: "reimbursement" },
        { account: "other" },
        { channel: "invalid" },
      ]
    ) {
      equal(
        (await send({ ...preview, data: { ...draft, ...bad } })).status,
        400,
      );
    }
    equal((await send({ ...preview, action: "save_rule" })).status, 400);
    const response = await send(preview);
    equal(response.status, 200);
    const { stamp, count, totals } = (await response.json()).preview;
    equal(totals[0].afterSpending, "780000");
    equal(count, 3);
    equal(
      (await send({
        ...preview,
        action: "save_rule",
        data: { ...draft, stamp },
      })).status,
      200,
    );
    equal(
      (await send({ ...edit, action: "delete_rule", data: {} })).status,
      400,
    );
    equal(
      (await send({ ...edit, action: "delete_rule", data: { stamp } })).status,
      200,
    );
    const target = { expense: owner, version: edit.version };
    const part = { ...target, kind: "linked_expense", amount: "4000" };
    const allocate = (lines: unknown[], currency = "USD") =>
      send({ ...edit, action: "allocate", data: { currency, lines } });
    for (
      const amount of [0, 1, "-1", "0", "1.5", "1e4", "9223372036854775808"]
    ) {
      equal((await allocate([{ ...part, amount }])).status, 400);
    }
    for (
      const line of [{ ...part, category: owner }, { ...part, version: "" }, {
        ...part,
        kind: "income",
      }, null]
    ) {
      equal((await allocate([line])).status, 400);
    }
    equal((await allocate(Array(51).fill(part))).status, 400);
    equal((await allocate([part], "usd")).status, 400);
    equal(
      (await allocate([
        part,
        { kind: "category_only", category: owner, amount: "1" },
        { kind: "income", amount: "2" },
        { kind: "adjustment", amount: "3" },
      ])).status,
      200,
    );
    const refund = { ...part, kind: "merchant_refund" };
    equal((await allocate([refund])).status, 200);
    equal((await allocate([{ ...refund, category: owner }])).status, 400);
    equal((await allocate([{ ...refund, version: null }])).status, 400);
    const purchase = { ...edit, action: "purchase", data: { category: owner } };
    equal((await send(purchase)).status, 200);
    equal((await send({ ...purchase, data: {} })).status, 400);
    equal(
      (await send({ ...purchase, data: { category: owner, flow: "income" } }))
        .status,
      400,
    );
    equal((await allocate([])).status, 200);
    equal(
      (await send({ ...edit, action: "reject_reimbursement", data: target }))
        .status,
      200,
    );
    const create = {
      ...edit,
      id: null,
      version: null,
      action: "create_category",
      data: { name: "Books" },
    };
    const rename = { ...edit, action: "rename_category", data: create.data };
    for (
      const bad of [
        { ...create, id: owner, version: edit.version },
        { ...create, action: "rename_category" },
        { ...create, action: "archive_category", data: {} },
        { ...create, data: { name: "Books", category_key: "income" } },
        { ...rename, version: null },
        { ...rename, action: "restore_category" },
        ...[null, 123, "   ", "abc\nxyz", "x".repeat(61)].map((name) => ({
          ...rename,
          data: { name },
        })),
      ]
    ) equal((await send(bad)).status, 400);
    equal((await send(create, false)).status, 401);
    const category = (await (await send(create)).json()).category;
    equal(category.id, owner);
    equal(category.user_id, undefined);
    equal((await send(rename)).status, 200);
    for (const action of ["archive_category", "restore_category"]) {
      equal((await send({ ...edit, action, data: {} })).status, 200);
    }
    const duplicate = await send({ ...create, data: { name: "Taken" } });
    equal(duplicate.status, 409);
    equal((await duplicate.json()).code, "duplicate_category");
    saved = false;
    equal((await send(rename)).status, 409);
    equal((await allocate([part])).status, 409);
    equal((await send(edit)).status, 409);
    Deno.env.set("PLAID_ENV", "production");
    equal((await send({ ...edit, mode: "production" })).status, 403);
    equal((await send({ ...create, mode: "production" })).status, 403);
    equal(calls, 18);
  } finally {
    globalThis.fetch = fetch;
    for (const [key, value] of original) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});
