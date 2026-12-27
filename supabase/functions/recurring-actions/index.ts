import { checkOwner, environment } from "../_shared/environment.ts";
import {
  jsonBody,
  type JsonObject,
  RequestError,
  serve,
} from "../_shared/http.ts";
import { authenticatedUser, isUuid, rpc } from "../_shared/supabase.ts";

function valid(action: string, data: JsonObject) {
  const { frequency, name, transaction } = data;
  const cadence = typeof frequency === "string" &&
    ["weekly", "biweekly", "semimonthly", "monthly", "quarterly", "annual"]
      .includes(frequency);
  switch (action) {
    case "create_from_transaction":
      return cadence;
    case "edit":
      return (cadence || frequency === null) && typeof name === "string" &&
        name.length <= 160;
    case "exclude_transaction":
    case "restore_transaction":
      return isUuid(transaction);
    case "confirm":
    case "dismiss":
    case "restore":
      return true;
    default:
      return false;
  }
}

export const handler = serve(async (request) => {
  const user = await authenticatedUser(request);
  checkOwner(user);
  const { mode, id, version, action, data } = await jsonBody(request);
  if (
    mode !== environment() || !isUuid(id) || typeof action !== "string" ||
    typeof version !== "string" || version.length > 50 ||
    !Number.isFinite(Date.parse(version)) ||
    !data || typeof data !== "object" || Array.isArray(data) ||
    !valid(action, data as JsonObject)
  ) {
    throw new RequestError(400, "invalid_request");
  }

  const saved = await rpc("edit_recurring", {
    p_user: user,
    p_provider: mode === "production" ? "plaid" : "plaid_sandbox",
    p_id: id,
    p_version: version,
    p_action: action,
    p_data: data,
  });
  if (saved !== true) throw new RequestError(409, "refresh_required");
  return { saved };
});

if (import.meta.main) Deno.serve(handler);
