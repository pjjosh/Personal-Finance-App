import { object, RequestError, requiredString } from "./http.ts";
import { plaidClient, PlaidError } from "./plaid.ts";
import {
  checkOwner,
  environment,
  validateAccessToken,
  webhookUrl,
} from "./environment.ts";
import { rpc } from "./supabase.ts";
import { loadItemKey, openToken } from "./token-encryption.ts";
import { InvalidData, PaginationError, readChanges } from "./transactions.ts";

export async function synchronize(ticket: string) {
  const claim = await rpc("claim_transaction_sync", {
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
    const plaid = plaidClient();
    code = "webhook_registration_failed";
    const url = webhookUrl();
    if (url && url !== job.registered_webhook) {
      await plaid.registerWebhook(token, url);
    }
    code = "provider_error";
    const start = job.cursor === null ? null : requiredString(job.cursor);
    const batch = await readChanges(plaid, token, start, job.wallet === true);
    code = "write_failed";
    await rpc("complete_transaction_sync", {
      ...run,
      p_start_cursor: start,
      p_next_cursor: batch.cursor,
      p_pages: batch.pages,
      p_changes: batch.changes,
      p_balances: batch.balances,
      p_registered_webhook: url ?? job.registered_webhook,
    });
  } catch (error) {
    if (error instanceof PlaidError && error.loginRequired) {
      code = "login_required";
    }
    if (error instanceof InvalidData) code = "invalid_data";
    if (error instanceof PaginationError) code = "pagination_error";
    // If a response was lost after commit, the run is already closed and this
    // cannot requeue it. An unreachable database is covered by lease expiry.
    await rpc("fail_transaction_sync", { ...run, p_error: code });
    throw new RequestError(503, "sync_failed");
  }
}
