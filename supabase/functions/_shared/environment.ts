import { RequestError, secret } from "./http.ts";

export type Environment = "sandbox" | "production";

export const venmo = "ins_132083";

export const investmentBanks = {
  fidelity: "ins_12",
  schwab: "ins_11",
} as const;

export function environment(): Environment {
  const value = Deno.env.get("PLAID_ENV") ?? "sandbox";
  if (value !== "sandbox" && value !== "production") {
    throw new RequestError(503, "invalid_environment");
  }
  return value;
}

export function linkingEnabled(institution: unknown = "ins_56") {
  if (environment() === "sandbox") return true;
  const gate = Deno.env.get("PLAID_PRODUCTION_LINKING_ENABLED");
  if (institution === "ins_56") return gate === "true";
  return authorizationWindow(institution) !== null;
}

export function authorizationWindow(institution: unknown) {
  const gate = Deno.env.get("PLAID_PRODUCTION_LINKING_ENABLED");
  // Production windows are institution-specific and expire even if the operator
  // disconnects. The same gate applies at reservation and before exchange.
  const match = /^(ins_12|ins_11|ins_132083):(\d{10})$/.exec(gate ?? "");
  if (!match || match[1] !== institution) return null;
  const remaining = Number(match[2]) * 1000 - Date.now();
  return remaining > 0 && remaining <= 15 * 60 * 1000 ? Number(match[2]) : null;
}

export function checkOwner(userId: string) {
  if (environment() === "production" && userId !== secret("PLAID_OWNER_ID")) {
    throw new RequestError(403, "owner_required");
  }
}

function callback(name: string): string | undefined {
  const value = Deno.env.get(name)?.trim();
  if (!value && environment() === "sandbox") return undefined;
  if (value && URL.canParse(value)) {
    const url = new URL(value);
    if (
      url.protocol === "https:" && !url.username && !url.password &&
      !url.hash && !url.search && url.href === value
    ) return value;
  }
  throw new RequestError(503, "invalid_callback");
}

export function webhookUrl() {
  const url = callback("PLAID_WEBHOOK_URL");
  if (
    environment() === "production" &&
    url !== secret("SUPABASE_URL") + "/functions/v1/plaid-webhook"
  ) {
    throw new RequestError(503, "invalid_callback");
  }
  return url;
}

export function validateAccessToken(token: string) {
  if (!token.startsWith(`access-${environment()}-`)) {
    throw new RequestError(503, "invalid_environment");
  }
}
