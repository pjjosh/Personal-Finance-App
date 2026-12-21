import { RequestError, serve } from "../_shared/http.ts";
import { rpc } from "../_shared/supabase.ts";
import { verifiedWebhook } from "../_shared/webhook-verification.ts";

export const handler = serve(async (request) => {
  const event = await verifiedWebhook(request);
  if (event.environment !== "sandbox") {
    throw new RequestError(400, "invalid_environment");
  }
  if (
    event.webhook_type === "TRANSACTIONS" &&
    event.webhook_code === "SYNC_UPDATES_AVAILABLE"
  ) {
    if (typeof event.item_id !== "string" || !event.item_id) {
      throw new RequestError(400, "invalid_event");
    }
    await rpc("queue_plaid_webhook", { p_plaid_item_id: event.item_id });
  }
  return { received: true };
});

if (import.meta.main) Deno.serve(handler);
