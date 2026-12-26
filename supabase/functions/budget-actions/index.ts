import { checkOwner, environment } from "../_shared/environment.ts";
import { jsonBody, RequestError, serve } from "../_shared/http.ts";
import { authenticatedUser, isUuid, rpc } from "../_shared/supabase.ts";

function validLines(lines: unknown) {
  if (!Array.isArray(lines) || !lines.length) return false;
  const seen = new Set<string>();
  for (const line of lines) {
    if (
      !line || !isUuid(line.category) ||
      seen.has(line.category.toLowerCase()) ||
      !["Fixed", "Flexible", "Goals"].includes(line.section) ||
      typeof line.target !== "string" ||
      !/^(0|[1-9]\d{0,18})$/.test(line.target) ||
      BigInt(line.target) > 9223372036854775807n
    ) return false;
    seen.add(line.category.toLowerCase());
  }
  return true;
}

export const handler = serve(async (request) => {
  const user = await authenticatedUser(request);
  checkOwner(user);
  const { mode, action, month, currency, version, lines } = await jsonBody(
    request,
  );
  if (
    mode !== environment() || typeof month !== "string" ||
    !/^[1-9]\d{3}-(0[1-9]|1[0-2])-01$/.test(month) ||
    typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency) ||
    !(version === null || (typeof version === "string" && version.length < 50 &&
      Number.isFinite(Date.parse(version)))) ||
    !(action === "save_budget" && validLines(lines) ||
      action === "copy_previous_month" && version === null ||
      action === "delete_budget" && version !== null)
  ) throw new RequestError(400, "invalid_request");

  const saved = await rpc("edit_budget", {
    p_user: user,
    p_provider: mode === "production" ? "plaid" : "plaid_sandbox",
    p_month: month,
    p_currency: currency,
    p_version: version,
    p_action: action,
    p_lines: action === "save_budget" ? lines : null,
  });
  if (saved !== true) throw new RequestError(409, "refresh_required");
  return { saved };
});

if (import.meta.main) Deno.serve(handler);
