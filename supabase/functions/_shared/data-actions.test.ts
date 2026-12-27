import { deepEqual, equal } from "node:assert/strict";
import { handler } from "../data-actions/index.ts";
import { loadItemKey, sealToken } from "./token-encryption.ts";

Deno.test("Data actions authenticate, bind the verified session, and never return Item material", async () => {
  const owner = crypto.randomUUID(),
    sid = crypto.randomUUID(),
    id = crypto.randomUUID();
  const token = "access-sandbox-synthetic";
  const env = {
    PLAID_ENV: "sandbox",
    SUPABASE_URL: "https://supabase.test",
    SUPABASE_PUBLISHABLE_KEYS: '{"default":"test"}',
    SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}',
    PLAID_OWNER_ID: "different",
    PLAID_SECRET: "test",
    PLAID_CLIENT_ID: "test",
    PLAID_ITEM_ENCRYPTION_KEY: btoa("x".repeat(32)),
  };
  const old = Object.keys(env).map((k) => [k, Deno.env.get(k)] as const);
  const fetch = globalThis.fetch;
  const auth = "Bearer a." +
    btoa(JSON.stringify({ session_id: sid })).replace(/=+$/, "") + ".c";
  const send = (args: object, header = auth) =>
    handler(
      new Request("https://test/", {
        method: "POST",
        headers: { Authorization: header },
        body: JSON.stringify({
          mode: "sandbox",
          user_id: "wrong",
          session_id: "wrong",
          ...args,
        }),
      }),
    );
  let calls = 0, acks = 0, fail = false;
  try {
    for (const [k, v] of Object.entries(env)) Deno.env.set(k, v);
    const ciphertext = await sealToken(
      await loadItemKey(),
      token,
      owner,
      "provider-item",
    );
    globalThis.fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/auth/v1/user") {
        return Promise.resolve(
          Response.json({ id: owner, role: "authenticated" }),
        );
      }
      const body = JSON.parse(String((init as RequestInit).body));
      if (url.pathname === "/item/remove") {
        equal(url.host, "sandbox.plaid.com");
        equal(body.access_token, token);
        return Promise.resolve(
          fail
            ? new Response("unavailable", { status: 503 })
            : Response.json({}),
        );
      }
      calls++;
      equal(body.p_user, owner);
      equal(body.p_environment, "sandbox");
      if (url.pathname.endsWith("/finance_export")) {
        return Promise.resolve(Response.json({ id, count: 1 }));
      }
      equal(url.pathname, "/rest/v1/rpc/finance_delete");
      equal(body.p_session, sid);
      if (body.p_action === "preview") {
        return Promise.resolve(
          Response.json({ state: "ready", request: id, ciphertext }),
        );
      }
      equal(body.p_request, id);
      if (body.p_action === "ack") {
        equal(body.p_removed, id);
        acks++;
        return Promise.resolve(Response.json(true));
      }
      return Promise.resolve(
        Response.json({
          state: "remove",
          id,
          item: "provider-item",
          ciphertext,
        }),
      );
    };
    const confirm = { action: "confirm", id, phrase: "DELETE SANDBOX" };
    equal((await send({ action: "csv" }, "")).status, 401);
    equal((await send({ action: "preview" }, "Bearer a.b.c")).status, 401);
    for (
      const invalid of [
        { action: "ack" },
        { action: "json", mode: "production" },
        { action: "page", id, after: "-1" },
        { ...confirm, phrase: "DELETE PRODUCTION" },
        { ...confirm, id: "bad" },
      ]
    ) equal((await send(invalid)).status, 400);
    equal(calls, 0);
    const response = await send({ action: "json" });
    equal(response.headers.get("cache-control"), "no-store");
    deepEqual(await response.json(), { data: { id, count: 1 } });
    deepEqual(await (await send({ action: "preview" })).json(), {
      state: "ready",
      request: id,
    });
    deepEqual(await (await send(confirm)).json(), { state: "next" });
    equal(acks, 1);
    fail = true;
    deepEqual(await (await send(confirm)).json(), {
      code: "connection_unavailable",
    });
    equal(acks, 1);
    Deno.env.set("PLAID_ENV", "production");
    equal((await send({ mode: "production", action: "json" })).status, 403);
  } finally {
    globalThis.fetch = fetch;
    for (const [k, v] of old) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
});
