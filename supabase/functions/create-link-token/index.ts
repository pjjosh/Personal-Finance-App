import {
  authorizationWindow,
  checkOwner,
  environment,
  investmentBanks,
  linkingEnabled,
  venmo,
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
  const { action, itemId, confirm, product, bank } = await jsonBody(request);
  const mode = environment();
  const scope = {
    p_user_id: user,
    p_environment: mode,
    p_worker_url: secret("SUPABASE_URL") + "/functions/v1/sync-transactions",
  };
  if (action === "verify" && bank === "venmo" && mode === "production") {
    return await plaidClient().verifyVenmo();
  }
  if (action === "status") {
    const state = object(await rpc("hosted_status", scope));
    const latest = state.latest ? object(state.latest) : null;
    const busy = !!latest &&
      ["creating", "waiting", "exchanging", "discovering", "review"].includes(
        requiredString(latest.state),
      );
    if (!Array.isArray(state.items)) throw new Error("Invalid state");
    const targets = Array.isArray(state.investment_targets)
      ? state.investment_targets
      : [];
    return {
      mode,
      venmoAvailable: mode === "production" && state.venmo_available === true,
      venmoLinking: mode === "production" && state.venmo_available === true &&
        state.configured === true && !busy && linkingEnabled(venmo),
      investmentBanks: Object.entries(investmentBanks).filter(([, id]) =>
        targets.includes(id)
      ).map(([name]) => name),
      investmentLinking: mode === "production" && targets.some((id) =>
        linkingEnabled(id)
      ) &&
        state.configured === true && !busy,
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
  const investments = product === "investments";
  const wallet = bank === "venmo";
  const target = wallet
    ? venmo
    : bank === "fidelity" || bank === "schwab"
    ? investmentBanks[bank]
    : null;
  if (
    (update && (product !== undefined || bank !== undefined)) ||
    (bank !== undefined &&
      (mode !== "production" || !target || (!wallet && !investments))) ||
    (wallet
      ? product !== "transactions"
      : product !== undefined && !investments) ||
    (investments && mode === "production" && !target)
  ) {
    throw new RequestError(409, "linking_disabled");
  }
  if (
    confirm !== mode ||
    (update ? !isUuid(itemId) : action !== "connect" || itemId !== undefined ||
      !linkingEnabled(target ?? "ins_56"))
  ) {
    throw new RequestError(409, "linking_disabled");
  }
  webhookUrl();
  const key = await loadItemKey();
  const plaid = plaidClient();
  // Server-owned ID only. Fail closed before allocating a session.
  if (wallet) await plaid.verifyVenmo();
  const reservation = wallet
    ? await rpc("reserve_venmo_link", {
      ...scope,
      p_window: authorizationWindow(venmo),
    })
    : target
    ? await rpc("reserve_live_investment_link", {
      ...scope,
      p_institution: target,
    })
    : investments
    ? await rpc("reserve_investment_link", scope)
    : await rpc("reserve_hosted_link", {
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
    investments ? "investments" : "transactions",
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
