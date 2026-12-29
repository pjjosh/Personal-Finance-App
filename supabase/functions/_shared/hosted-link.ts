import {
  authorizationWindow,
  checkOwner,
  environment,
  investmentBanks,
  linkingEnabled,
  venmo,
  webhookUrl,
} from "./environment.ts";
import { object, RequestError, requiredString } from "./http.ts";
import { plaidClient } from "./plaid.ts";
import { rpc } from "./supabase.ts";
import { loadItemKey, openToken, sealToken } from "./token-encryption.ts";

export function context(id: string) {
  return "hosted:" + environment() + ":" + id;
}

export async function linkDigest(token: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(
    new Uint8Array(digest),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}

export async function recoverLink(ticket: string) {
  const mode = environment();
  const claim = await rpc("claim_hosted_job", {
    p_ticket: ticket,
    p_environment: mode,
  });
  if (!claim) throw new RequestError(403, "invalid_dispatch");
  const job = object(claim);
  const user = requiredString(job.user_id);
  checkOwner(user);
  const lease = { p_lease: requiredString(job.lease) };
  const finish = (result: string) =>
    rpc("finish_hosted_job", { ...lease, p_result: result });
  const key = await loadItemKey();
  const plaid = plaidClient();
  let institution = job.institution;
  const wallet = mode === "production" && institution === venmo;
  const expected = job.product === "investments"
    ? institution
    : wallet
    ? venmo
    : "ins_56";
  if (
    mode === "production" && job.product !== "investments" &&
    job.product !== "transactions"
  ) {
    return await finish("review");
  }
  if (
    mode === "production" && job.product === "investments" &&
    !Object.values(investmentBanks).some((id) => id === expected)
  ) return await finish("review");
  let token: string;
  // Once checkpointed, discovery is independent of URL expiry and the new-Item switch.
  if (job.encrypted_link) {
    const link = await openToken(
      key,
      requiredString(job.encrypted_link),
      user,
      context(requiredString(job.id)),
    );
    const session = await plaid.session(
      link,
      job.session_id,
      job.outcome,
      job.update === true,
    );
    if (session.state === "exchange") {
      if (
        job.update !== false || !linkingEnabled(expected) ||
        (wallet && job.window !== authorizationWindow(venmo))
      ) {
        return await finish("review");
      }
      webhookUrl();
      institution = session.institution;
      if (
        await rpc("begin_hosted_exchange", {
          ...lease,
          p_institution: institution,
        }) !== true
      ) return;
      if (
        wallet &&
        (institution !== venmo || !linkingEnabled(venmo) ||
          job.window !== authorizationWindow(venmo))
      ) {
        return await finish("review");
      }
      // There is deliberately no automatic retry across this single-use boundary.
      const exchange = await plaid.exchangePublicToken(session.publicToken);
      token = exchange.accessToken;
      await rpc("checkpoint_hosted_item", {
        ...lease,
        p_item_id: exchange.itemId,
        p_ciphertext: await sealToken(key, token, user, exchange.itemId),
      });
    } else if (session.state === "updated" && job.update === true) {
      token = await openToken(
        key,
        requiredString(job.ciphertext),
        user,
        requiredString(job.item_id),
      );
    } else return await finish(session.state);
  } else {
    token = await openToken(
      key,
      requiredString(job.ciphertext),
      user,
      requiredString(job.item_id),
    );
  }
  const bank = await plaid.discoverAccounts(token);
  if (
    wallet &&
    (!bank.accounts.length ||
      bank.accounts.some((a) => a.type !== "depository"))
  ) {
    return await finish("review");
  }
  if (job.product === "investments") {
    bank.accounts = bank.accounts.filter((a) => a.type === "investment");
    if (!bank.accounts.length) return await finish("review");
  }
  if (
    (mode === "production" && bank.institutionId !== expected) ||
    (!job.update && bank.institutionId !== institution)
  ) {
    // Never remove an existing Item during a repair.
    if (!job.update && mode === "production" && expected === "ins_56") {
      await plaid.removeItem(token);
    }
    return await finish("review");
  }
  await rpc("finish_hosted_job", {
    ...lease,
    p_result: "ready",
    p_institution: bank.institutionId,
    p_name: bank.institutionName,
    p_accounts: bank.accounts,
  });
}
