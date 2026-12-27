import {
  checkOwner,
  environment,
  validateAccessToken,
  webhookUrl,
} from "../_shared/environment.ts";
import {
  jsonBody,
  object,
  RequestError,
  requiredString,
  serve,
} from "../_shared/http.ts";
import { readInvestments } from "../_shared/investments.ts";
import { plaidClient, PlaidError } from "../_shared/plaid.ts";
import { isUuid, rpc } from "../_shared/supabase.ts";
import { loadItemKey, openToken } from "../_shared/token-encryption.ts";
import { PaginationError } from "../_shared/transactions.ts";

export const handler = serve(async (request) => {
  const { ticket } = await jsonBody(request);
  if (!isUuid(ticket)) throw new RequestError(403, "invalid_dispatch");
  const claim = await rpc("claim_investment_sync", {
    p_ticket: ticket,
    p_environment: environment(),
  });
  if (!claim) throw new RequestError(403, "invalid_dispatch");
  const job = object(claim);
  const run = { p_run_id: requiredString(job.run_id) };
  let code = "token_unavailable";
  try {
    const user = requiredString(job.user_id);
    checkOwner(user);
    const token = await openToken(
      await loadItemKey(),
      requiredString(job.ciphertext),
      user,
      requiredString(job.plaid_item_id),
    );
    validateAccessToken(token);
    const client = plaidClient();
    code = "provider_error";
    const url = webhookUrl();
    if (url && url !== job.registered_webhook) {
      await client.registerWebhook(token, url);
    }
    code = "invalid_data";
    const batch = await readInvestments(client, token, job);
    code = "write_failed";
    await rpc("complete_investment_sync", {
      ...run,
      p_batch: batch,
      p_registered_webhook: url ?? job.registered_webhook,
    });
    return { status: "complete" };
  } catch (error) {
    if (error instanceof PlaidError) {
      code = error.loginRequired
        ? "login_required"
        : error.notReady
        ? "not_ready"
        : "provider_error";
    }
    if (error instanceof PaginationError) code = "pagination_error";
    await rpc("fail_investment_sync", { ...run, p_error: code });
    throw new RequestError(503, "sync_failed");
  }
});
if (import.meta.main) Deno.serve(handler);
