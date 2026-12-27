import { checkOwner, environment } from "../_shared/environment.ts";
import {
  jsonBody,
  object,
  RequestError,
  requiredString,
  serve,
} from "../_shared/http.ts";
import { authenticatedUser, isUuid, rpc } from "../_shared/supabase.ts";
import { loadItemKey, openToken } from "../_shared/token-encryption.ts";
import { plaidClient } from "../_shared/plaid.ts";

// Only after /auth/v1/user validates this exact bearer. The database checks
// session creation time, independent of access token refresh or other devices.
function verifiedSession(request: Request) {
  try {
    const payload = request.headers.get("Authorization")!.split(".")[1];
    const { session_id } = JSON.parse(
      atob(payload.replaceAll("-", "+").replaceAll("_", "/")),
    );
    if (isUuid(session_id)) return session_id;
  } catch { /* missing session claim */ }
  throw new RequestError(401, "sign_in_required");
}

export const handler = serve(async (request) => {
  const user = await authenticatedUser(request);
  checkOwner(user);
  const { mode, action, id, after, phrase } = await jsonBody(request);
  const invalid = new RequestError(400, "invalid_request");
  if (typeof mode !== "string" || mode !== environment()) throw invalid;
  const scope = { p_user: user, p_environment: mode };
  if (
    action === "csv" || action === "json" || action === "page" ||
    action === "release"
  ) {
    const args = { ...scope, p_action: action };
    if (action === "page" || action === "release") {
      if (!isUuid(id)) throw invalid;
      if (
        action === "page" &&
        (typeof after !== "string" || !/^\d{1,19}$/.test(after))
      ) throw invalid;
      Object.assign(args, {
        p_id: id,
        p_after: action === "page" ? after : "0",
      });
    }
    const data = await rpc("finance_export", args);
    if (!data) throw new RequestError(409, "expired");
    return { data };
  }

  if (action !== "preview" && action !== "confirm") throw invalid;
  if (
    action === "confirm" &&
    (!isUuid(id) || phrase !== "DELETE " + mode.toUpperCase())
  ) throw invalid;
  const args = {
    ...scope,
    p_session: verifiedSession(request),
    p_request: action === "confirm" ? id : null,
  };
  const result = object(
    await rpc("finance_delete", { ...args, p_action: action }),
  );
  if (result.state === "ready" && action === "preview") {
    const {
      state,
      request,
      resuming,
      items,
      institutions,
      accounts,
      transactions,
    } = result;
    return {
      state,
      request,
      resuming,
      items,
      institutions,
      accounts,
      transactions,
    };
  }
  if (result.state === "remove" && action === "confirm" && isUuid(result.id)) {
    const token = await openToken(
      await loadItemKey(),
      requiredString(result.ciphertext),
      user,
      requiredString(result.item),
    );
    await plaidClient().removeItem(token);
    const saved = await rpc("finance_delete", {
      ...args,
      p_action: "ack",
      p_removed: result.id,
    });
    if (saved !== true) throw new RequestError(409, "review");
    return { state: "next" };
  }
  if (
    ["deleted", "reauth", "link", "busy", "review"].includes(
      String(result.state),
    )
  ) {
    return { state: requiredString(result.state) };
  }
  throw new RequestError(409, "refresh_required");
});
if (import.meta.main) Deno.serve(handler);
