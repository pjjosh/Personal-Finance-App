import {
  jsonBody,
  object,
  RequestError,
  requiredString,
  serve,
} from "../_shared/http.ts";
import { PlaidError, plaidSandbox } from "../_shared/plaid.ts";
import { authenticatedUser, isUuid, rpc } from "../_shared/supabase.ts";
import {
  loadItemKey,
  openToken,
  sealToken,
} from "../_shared/token-encryption.ts";

export const handler = serve(async (request) => {
  const userId = await authenticatedUser(request);
  const { attemptId, publicToken } = await jsonBody(request);
  if (
    !isUuid(attemptId) || (publicToken !== undefined &&
      (typeof publicToken !== "string" ||
        !/^public-sandbox-[\w-]{1,150}$/.test(publicToken)))
  ) {
    throw new RequestError(400, "invalid_request");
  }

  const plaid = plaidSandbox();
  const key = await loadItemKey();
  const attempt = { p_user_id: userId, p_attempt_id: attemptId };
  const claim = object(
    await rpc("claim_plaid_link_attempt", {
      ...attempt,
      p_has_token: publicToken !== undefined,
    }),
  );

  let accessToken: string;
  switch (claim.status) {
    case "ready":
    case "busy":
    case "restart":
      return { status: claim.status };
    case "exchange": {
      if (publicToken === undefined) throw new Error("Public token missing");
      let result;
      try {
        result = await plaid.exchangePublicToken(publicToken);
      } catch (error) {
        if (error instanceof PlaidError && error.status === 400) {
          return { status: "restart" };
        }
        throw error;
      }
      accessToken = result.accessToken;
      await rpc("save_plaid_link_item", {
        ...attempt,
        p_item_id: result.itemId,
        p_ciphertext: await sealToken(key, accessToken, userId, result.itemId),
      });
      break;
    }
    case "discover":
      accessToken = await openToken(
        key,
        requiredString(claim.ciphertext),
        userId,
        requiredString(claim.item_id),
      );
      break;
    default:
      throw new Error("Invalid link attempt state");
  }

  const { institutionId, institutionName, accounts } = await plaid
    .discoverAccounts(accessToken);
  await rpc("finish_plaid_account_discovery", {
    ...attempt,
    p_institution_id: institutionId,
    p_institution_name: institutionName,
    p_accounts: accounts,
  });
  return { status: "ready" };
});

if (import.meta.main) Deno.serve(handler);
