import { checkOwner, environment } from "../_shared/environment.ts";
import {
  jsonBody,
  type JsonObject,
  RequestError,
  serve,
} from "../_shared/http.ts";
import { authenticatedUser, isUuid, rpc } from "../_shared/supabase.ts";

function validVersion(v: unknown) {
  return typeof v === "string" && v.length < 50 &&
    Number.isFinite(Date.parse(v));
}

function validLine(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const line = value as JsonObject;
  if (
    typeof line.amount !== "string" ||
    !/^[1-9][0-9]{0,18}$/.test(line.amount) ||
    BigInt(line.amount) > 9223372036854775807n
  ) return false;
  const fields = Object.keys(line).length;
  switch (line.kind) {
    case "linked_expense":
      return fields === 4 && isUuid(line.expense) && validVersion(line.version);
    case "category_only":
      return fields === 3 && isUuid(line.category);
    case "income":
    case "adjustment":
      return fields === 2;
    default:
      return false;
  }
}

function validData(action: string, data: JsonObject) {
  switch (action) {
    case "allocate":
      return typeof data.currency === "string" &&
        /^[A-Z]{3}$/.test(data.currency) &&
        Array.isArray(data.lines) && data.lines.length <= 50 &&
        data.lines.every(validLine);
    case "reject_reimbursement":
      return isUuid(data.expense) && validVersion(data.version);
    case "save_rule":
      return isUuid(data.category) && typeof data.active === "boolean" &&
        typeof data.priority === "number" && Number.isInteger(data.priority) &&
        data.priority >= 0 && data.priority <= 9999 &&
        (data.kind === "account"
          ? isUuid(data.account) && data.term === null
          : typeof data.kind === "string" &&
            ["merchant_exact", "merchant_contains", "description_contains"]
              .includes(data.kind) &&
            data.account === null && typeof data.term === "string" &&
            data.term.trim().length > 0 && data.term.length <= 160);
    case "edit":
      if ("excluded" in data && typeof data.excluded !== "boolean") {
        return false;
      }
      return (data.category === null || isUuid(data.category)) &&
        typeof data.merchant === "string" && data.merchant.length <= 160 &&
        typeof data.note === "string" && data.note.length <= 2000 &&
        typeof data.flow === "string" &&
        ["auto", "expense", "income", "transfer", "investment", "adjustment"]
          .includes(data.flow);
    case "confirm":
    case "reject":
      return isUuid(data.other) && validVersion(data.otherVersion);
    case "delete_rule":
    case "unlink":
      return true;
    default:
      return false;
  }
}

export const handler = serve(async (request) => {
  const user = await authenticatedUser(request);
  checkOwner(user);
  const { action, id, version, data, mode } = await jsonBody(request);
  if (
    mode !== environment() || typeof action !== "string" ||
    !(action === "save_rule" && id === null && version === null ||
      isUuid(id) && validVersion(version)) ||
    !data || typeof data !== "object" || Array.isArray(data) ||
    !validData(action, data as JsonObject)
  ) {
    throw new RequestError(400, "invalid_request");
  }
  const rule = action === "save_rule" || action === "delete_rule";
  const saved = await rpc(
    rule
      ? "edit_category_rule"
      : action === "allocate" || action === "reject_reimbursement"
      ? "edit_reimbursements"
      : "edit_connected_transaction",
    {
      p_user: user,
      p_provider: mode === "production" ? "plaid" : "plaid_sandbox",
      p_id: id,
      p_version: version,
      p_action: action,
      p_data: data,
    },
  );
  if (saved !== true) throw new RequestError(409, "refresh_required");
  return { saved };
});
if (import.meta.main) Deno.serve(handler);
