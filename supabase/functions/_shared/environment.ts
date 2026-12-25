import { RequestError, secret } from "./http.ts";

export type Environment = "sandbox" | "production";

export function environment(): Environment {
  const value = Deno.env.get("PLAID_ENV") ?? "sandbox";
  if (value !== "sandbox" && value !== "production") {
    throw new RequestError(503, "invalid_environment");
  }
  return value;
}

export function linkingEnabled() {
  return environment() === "sandbox" ||
    Deno.env.get("PLAID_PRODUCTION_LINKING_ENABLED") === "true";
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
