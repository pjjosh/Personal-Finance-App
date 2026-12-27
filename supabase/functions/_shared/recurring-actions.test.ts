import { equal } from "node:assert/strict";
import { handler } from "../recurring-actions/index.ts";

Deno.test("Recurring actions validate schedules and bind versions, owner and environment", async () => {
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
  const body = {
    action: "confirm",
    id: owner,
    version: "2026-12-01T00:00:00.000123Z",
    data: {},
    user_id: "forged",
    mode: "sandbox",
  };
  const send = async (overrides: object = {}, auth = true) =>
    (await handler(
      new Request("https://recurring.test", {
        method: "POST",
        headers: auth ? { Authorization: "Bearer a.b.c" } : {},
        body: JSON.stringify({ ...body, ...overrides }),
      }),
    )).status;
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
      const payload = JSON.parse(String((init as RequestInit)?.body));
      equal(path, "/rest/v1/rpc/edit_recurring");
      equal(payload.p_user, owner);
      equal(payload.p_provider, "plaid_sandbox");
      equal(payload.p_version, body.version);
      equal(payload.p_id, owner);
      return Promise.resolve(Response.json(saved));
    };
    equal(await send({}, false), 401);
    for (
      const invalid of [
        { action: "unknown" },
        { version: null },
        { id: "fake" },
        { mode: "production" },
        { action: "exclude_transaction" },
        { action: "edit", data: { frequency: "sometimes", name: "" } },
        { action: "edit", data: { frequency: null, name: "a".repeat(161) } },
        { action: "create_from_transaction", data: { frequency: null } },
      ]
    ) equal(await send(invalid), 400);
    equal(calls, 0);
    equal(await send(), 200);
    equal(
      await send({
        action: "edit",
        data: { name: "Rent", frequency: "monthly" },
      }),
      200,
    );
    equal(
      await send({
        action: "exclude_transaction",
        data: { transaction: owner },
      }),
      200,
    );
    saved = false;
    equal(await send(), 409);
    Deno.env.set("PLAID_ENV", "production");
    equal(await send({ mode: "production" }), 403);
    equal(calls, 4);
  } finally {
    globalThis.fetch = fetch;
    for (const [key, value] of original) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});
