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
    case "merchant_refund":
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

function specificTerm(term: unknown) {
  if (typeof term !== "string" || term.length > 160) return false;
  const generic = new Set(
    "zelle venmo plaid chase schwab fidelity bank payment payments to from for transfer received sent debit credit online purchase transaction ach p2p usd"
      .split(" "),
  );
  return term.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) =>
    word.length >= 2 && /\p{L}/u.test(word) && !generic.has(word) &&
    !"venmo".includes(word) && !"zelle".includes(word)
  );
}

function validRule(data: JsonObject) {
  const {
    category,
    account,
    direction,
    flow,
    channel,
    amount,
    currency,
    priority,
    kind,
  } = data;
  if (
    typeof data.history !== "boolean" || typeof data.active !== "boolean" ||
    typeof priority !== "number" || !Number.isInteger(priority) ||
    priority < 0 || priority > 9999 ||
    (account !== null && !isUuid(account)) ||
    (category !== null && !isUuid(category)) ||
    (category === null && flow === null)
  ) return false;
  if (kind === "account") {
    return isUuid(account) && data.term === null && flow === null &&
      direction === null && channel === null && amount === null &&
      currency === null;
  }
  if (
    typeof kind !== "string" ||
    !["merchant_exact", "merchant_contains", "description_contains"].includes(
      kind,
    ) ||
    !specificTerm(data.term)
  ) return false;
  if (
    channel !== null && channel !== "venmo" && channel !== "zelle" &&
    channel !== "other"
  ) return false;
  if (
    direction !== null && direction !== "incoming" && direction !== "outgoing"
  ) return false;
  if (
    flow !== null &&
    (!direction || !(flow === "transfer" || flow === "adjustment" ||
      (flow === "income" && direction === "incoming") ||
      (flow === "expense" && direction === "outgoing")))
  ) return false;
  return amount === null
    ? currency === null
    : typeof amount === "string" && /^[1-9][0-9]{0,18}$/.test(amount) &&
      BigInt(amount) <= 9223372036854775807n &&
      typeof currency === "string" && /^[A-Z]{3}$/.test(currency);
}

function validData(action: string, data: JsonObject) {
  switch (action) {
    case "create_category":
    case "rename_category":
      return Object.keys(data).length === 1 &&
        typeof data.name === "string" && !!data.name.trim() &&
        !/\p{Cc}/u.test(data.name) &&
        Array.from(data.name.normalize().trim().replace(/\s+/gu, " ")).length <=
          60;
    case "archive_category":
    case "restore_category":
      return Object.keys(data).length === 0;
    case "allocate":
      return typeof data.currency === "string" &&
        /^[A-Z]{3}$/.test(data.currency) &&
        Array.isArray(data.lines) && data.lines.length <= 50 &&
        data.lines.every(validLine);
    case "reject_reimbursement":
      return isUuid(data.expense) && validVersion(data.version);
    case "preview_rule":
      return data.remove === true
        ? Object.keys(data).length === 1
        : validRule(data);
    case "save_rule":
      return validRule(data);
    case "purchase":
      return Object.keys(data).length === 1 && isUuid(data.category);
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
      return typeof data.stamp === "string" &&
        /^[0-9a-f]{64}$/.test(data.stamp);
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
  const creating = id === null && version === null;
  if (
    mode !== environment() || typeof action !== "string" ||
    !(creating
      ? ["save_rule", "preview_rule", "create_category"].includes(action)
      : action !== "create_category" && isUuid(id) && validVersion(version)) ||
    !data || typeof data !== "object" || Array.isArray(data) ||
    !validData(action, data as JsonObject)
  ) {
    throw new RequestError(400, "invalid_request");
  }
  const rule = ["preview_rule", "save_rule", "delete_rule"].includes(action);
  const category = action.endsWith("_category");
  const fields = data as JsonObject;
  if (
    (action === "preview_rule" && fields.remove === true && id === null) ||
    (action === "save_rule" && (id !== null || fields.history) &&
      !(typeof fields.stamp === "string" &&
        /^[0-9a-f]{64}$/.test(fields.stamp)))
  ) {
    throw new RequestError(400, "invalid_request");
  }
  const saved = await rpc(
    category
      ? "manage_category"
      : rule
      ? "manage_payment_rule"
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
  if (category) {
    const item = saved as JsonObject | null;
    if (item?.duplicate === true) {
      throw new RequestError(409, "duplicate_category");
    }
    if (!item || !isUuid(item.id) || typeof item.name !== "string") {
      throw new RequestError(409, "refresh_required");
    }
    return { category: { id: item.id, name: item.name } };
  }
  if (rule && saved && typeof saved === "object") {
    const result = saved as JsonObject;
    if (action === "preview_rule" && typeof result.stamp === "string") {
      return { preview: result };
    }
    if (result.saved === true) return { saved: true };
  }
  if (saved !== true) throw new RequestError(409, "refresh_required");
  return { saved };
});
if (import.meta.main) Deno.serve(handler);
