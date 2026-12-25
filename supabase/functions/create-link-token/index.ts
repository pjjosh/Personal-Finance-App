import {
  checkOwner,
  environment,
  linkingEnabled,
  webhookUrl,
} from "../_shared/environment.ts";
import {
  jsonBody,
  object,
  RequestError,
  requiredString,
  secret,
  serve,
} from "../_shared/http.ts";
import { context, linkDigest } from "../_shared/hosted-link.ts";
import { plaidClient } from "../_shared/plaid.ts";
import { authenticatedUser, isUuid, rpc } from "../_shared/supabase.ts";
import {
  loadItemKey,
  openToken,
  sealToken,
} from "../_shared/token-encryption.ts";

export const handler = serve(async (request) => {
  const user = await authenticatedUser(request);
  checkOwner(user);
  const { action, itemId, confirm } = await jsonBody(request);
  const mode = environment();
  const scope = {
    p_user_id: user,
    p_environment: mode,
    p_worker_url: secret("SUPABASE_URL") + "/functions/v1/sync-transactions",
  };
  if (action === "status") {
    const state = object(await rpc("hosted_status", scope));
    const latest = state.latest ? object(state.latest) : null;
    const busy = !!latest &&
      ["creating", "waiting", "exchanging", "discovering", "review"].includes(
        requiredString(latest.state),
      );
    if (!Array.isArray(state.items)) throw new Error("Invalid state");
    return {
      mode,
      enabled: linkingEnabled() && state.available === true &&
        state.configured === true && !busy,
      linked: state.items.length > 0,
      items: state.items,
      latest,
      busy,
      configured: state.configured,
    };
  }
  const update = action === "reauth";
  if (
    confirm !== mode ||
    (update
      ? !isUuid(itemId)
      : action !== "connect" || itemId !== undefined || !linkingEnabled())
  ) {
    throw new RequestError(409, "linking_disabled");
  }
  webhookUrl();
  const key = await loadItemKey();
  const plaid = plaidClient();
  const reservation = await rpc("reserve_hosted_link", {
    ...scope,
    p_target: update ? itemId : null,
  });
  if (!reservation) throw new RequestError(409, "link_unavailable");
  const attempt = object(reservation);
  const id = requiredString(attempt.id);
  const access = update
    ? await openToken(
      key,
      requiredString(attempt.ciphertext),
      user,
      requiredString(attempt.item_id),
    )
    : undefined;
  const { linkToken, url, expiration } = await plaid.createHostedLink(
    user,
    access,
  );
  await rpc("publish_hosted_link", {
    p_attempt: id,
    p_digest: await linkDigest(linkToken),
    p_ciphertext: await sealToken(key, linkToken, user, context(id)),
    p_expiration: expiration,
  });
  return { id, url };
});
if (import.meta.main) Deno.serve(handler);
