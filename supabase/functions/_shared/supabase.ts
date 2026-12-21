import { type JsonObject, object, RequestError, secret } from "./http.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

function apiKey(name: "PUBLISHABLE" | "SECRET", legacy: string): string {
  const keys = Deno.env.get(`SUPABASE_${name}_KEYS`);
  if (keys) {
    const key = object(JSON.parse(keys)).default;
    if (typeof key === "string" && key) return key;
  }
  return secret(legacy);
}

export async function authenticatedUser(request: Request): Promise<string> {
  const authorization = request.headers.get("Authorization");
  if (!authorization?.match(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/i)) {
    throw new RequestError(401, "sign_in_required");
  }
  const response = await fetch(`${secret("SUPABASE_URL")}/auth/v1/user`, {
    headers: {
      Authorization: authorization,
      apikey: apiKey("PUBLISHABLE", "SUPABASE_ANON_KEY"),
    },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401 || response.status === 403) {
    throw new RequestError(401, "sign_in_required");
  }
  if (!response.ok) throw new Error("Auth unavailable");
  const user = object(await response.json());
  if (
    !isUuid(user.id) || user.is_anonymous === true ||
    user.role !== "authenticated"
  ) {
    throw new RequestError(401, "sign_in_required");
  }
  return user.id;
}

export async function rpc(name: string, body: JsonObject): Promise<unknown> {
  const key = apiKey("SECRET", "SUPABASE_SERVICE_ROLE_KEY");
  const headers = new Headers({
    apikey: key,
    "Content-Type": "application/json",
  });
  if (!key.startsWith("sb_secret_")) {
    headers.set("Authorization", `Bearer ${key}`);
  }

  const response = await fetch(
    `${secret("SUPABASE_URL")}/rest/v1/rpc/${name}`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new Error("Database operation failed");
  const data = await response.text();
  return data ? JSON.parse(data) : null;
}
