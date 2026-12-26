import { equal } from "node:assert/strict";
import { handler } from "../budget-actions/index.ts";

Deno.test("Budget actions validate exact targets and bind versions, owner and environment", async () => {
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
  const line = {
    category: owner,
    section: "Goals",
    target: "9007199254740993",
  };
  const body = {
    action: "save_budget",
    user_id: "forged",
    mode: "sandbox",
    currency: "USD",
    month: "2026-12-01",
    version: null,
    lines: [line],
  };
  const send = async (overrides: object = {}, auth = true) =>
    (await handler(
      new Request("https://budget.test", {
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
      equal(path, "/rest/v1/rpc/edit_budget");
      equal(payload.p_user, owner);
      equal(payload.p_provider, "plaid_sandbox");
      if (payload.p_action === "save_budget") {
        equal(payload.p_lines[0].target, line.target);
      } else equal(payload.p_lines, null);
      return Promise.resolve(Response.json(saved));
    };
    equal(await send({}, false), 401);
    for (
      const invalid of [
        { action: "delete_budget" },
        { action: "unknown" },
        { month: "2026-13-01" },
        { month: "2026-12-02" },
        { mode: "production" },
        { lines: [line, line] },
        { lines: [] },
        { lines: [{ ...line, section: "Unknown" }] },
        ...[-1, 100, "1.50", "-1", "9223372036854775808"].map((target) => ({
          lines: [{ ...line, target }],
        })),
      ]
    ) equal(await send(invalid), 400);
    equal(calls, 0);
    equal(await send(), 200);
    equal(await send({ action: "copy_previous_month" }), 200);
    equal(
      await send({
        action: "delete_budget",
        version: "2026-12-01T12:00:00.000010Z",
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
