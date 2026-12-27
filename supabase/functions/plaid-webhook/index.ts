import { linkDigest } from "../_shared/hosted-link.ts";
import { environment } from "../_shared/environment.ts";
import { RequestError, serve } from "../_shared/http.ts";
import { rpc } from "../_shared/supabase.ts";
import { verifiedWebhook } from "../_shared/webhook-verification.ts";

export const handler = serve(async (request) => {
  const event = await verifiedWebhook(request);
  if (event.environment !== environment()) {
    throw new RequestError(400, "invalid_environment");
  }
  const holdings = event.webhook_type === "HOLDINGS";
  const activity = event.webhook_type === "INVESTMENTS_TRANSACTIONS";
  const historical = activity && event.webhook_code === "HISTORICAL_UPDATE";
  if (
    historical ||
    ((holdings || activity) && event.webhook_code === "DEFAULT_UPDATE")
  ) {
    if (typeof event.item_id !== "string" || !event.item_id) {
      throw new RequestError(400, "invalid_event");
    }
    await rpc("queue_investment_webhook", {
      p_environment: environment(),
      p_plaid_item_id: event.item_id,
      p_stream: holdings ? "holdings" : "activity",
      p_full: historical ||
        (activity && event.cancelled_investments_transactions !== 0),
    });
  }
  if (
    event.webhook_type === "TRANSACTIONS" &&
    event.webhook_code === "SYNC_UPDATES_AVAILABLE"
  ) {
    if (typeof event.item_id !== "string" || !event.item_id) {
      throw new RequestError(400, "invalid_event");
    }
    await rpc("queue_plaid_webhook", {
      p_plaid_item_id: event.item_id,
      p_environment: environment(),
    });
  }
  if (
    event.webhook_type === "LINK" && event.webhook_code === "SESSION_FINISHED"
  ) {
    if (
      typeof event.link_token !== "string" ||
      !event.link_token.startsWith("link-" + environment() + "-") ||
      typeof event.link_session_id !== "string" || !event.link_session_id ||
      (event.status !== "success" && event.status !== "exited")
    ) throw new RequestError(400, "invalid_event");
    await rpc("hosted_event", {
      p_environment: environment(),
      p_digest: await linkDigest(event.link_token),
      p_session_id: event.link_session_id,
      p_status: event.status,
    });
  }
  if (event.webhook_type === "ITEM" && typeof event.item_id === "string") {
    const code = event.webhook_code;
    const reason = code === "ERROR" &&
        (event.error as { error_code?: string })?.error_code ===
          "ITEM_LOGIN_REQUIRED"
      ? "login_required"
      : code === "PENDING_DISCONNECT" || code === "PENDING_EXPIRATION"
      ? "consent_expiring"
      : code === "LOGIN_REPAIRED"
      ? null
      : undefined;
    if (reason !== undefined) {
      await rpc("item_attention", {
        p_environment: environment(),
        p_item: event.item_id,
        p_reason: reason,
      });
    }
  }
  return { received: true };
});

if (import.meta.main) Deno.serve(handler);
