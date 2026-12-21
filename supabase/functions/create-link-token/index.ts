import { serve } from "../_shared/http.ts";
import { plaidSandbox } from "../_shared/plaid.ts";
import { authenticatedUser, isUuid, rpc } from "../_shared/supabase.ts";
import { loadItemKey } from "../_shared/token-encryption.ts";

export const handler = serve(async (request) => {
  const userId = await authenticatedUser(request);
  const plaid = plaidSandbox();
  await loadItemKey();

  const { linkToken, expiration } = await plaid.createLinkToken(userId);
  const attemptId = await rpc("create_plaid_link_attempt", {
    p_user_id: userId,
    p_expires_at: expiration,
  });
  if (!isUuid(attemptId)) throw new Error("Link attempt unavailable");
  return { attemptId, linkToken };
});

if (import.meta.main) Deno.serve(handler);
