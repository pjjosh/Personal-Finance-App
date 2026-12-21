import { timingSafeEqual } from "node:crypto";
import { decodeProtectedHeader, importJWK, jwtVerify } from "npm:jose@6.1.3";
import { object, RequestError } from "./http.ts";
import { PlaidError, plaidSandbox } from "./plaid.ts";

export async function verifiedWebhook(request: Request) {
  const invalid = new RequestError(401, "invalid_webhook");
  const jwt = request.headers.get("Plaid-Verification");
  if (!jwt) throw invalid;
  let header;
  try {
    header = decodeProtectedHeader(jwt);
  } catch {
    throw invalid;
  }
  if (header.alg !== "ES256" || !header.kid || header.kid.length > 128) {
    throw invalid;
  }
  const raw = await request.arrayBuffer();
  const key = await plaidSandbox().verificationKey(header.kid).catch(
    (error) => {
      if (error instanceof PlaidError && error.status === 400) throw invalid;
      throw error;
    },
  );
  if (
    key.kid !== header.kid || key.alg !== "ES256" || key.kty !== "EC" ||
    key.crv !== "P-256" ||
    key.use !== "sig" || key.expired_at != null
  ) throw invalid;
  try {
    const { payload } = await jwtVerify(jwt, await importJWK(key, "ES256"), {
      algorithms: ["ES256"],
      maxTokenAge: 300,
    });
    const digest = await crypto.subtle.digest("SHA-256", raw);
    const hash = Array.from(
      new Uint8Array(digest),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const expected = payload.request_body_sha256;
    const encoder = new TextEncoder();
    if (
      typeof expected !== "string" ||
      !timingSafeEqual(encoder.encode(hash), encoder.encode(expected))
    ) throw invalid;
    return object(JSON.parse(new TextDecoder().decode(raw)));
  } catch {
    throw invalid;
  }
}
