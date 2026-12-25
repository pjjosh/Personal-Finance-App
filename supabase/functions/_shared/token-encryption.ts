import { RequestError, secret } from "./http.ts";

const encoder = new TextEncoder();

function decode(value: string) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

function encode(value: Uint8Array) {
  return btoa(String.fromCharCode(...value));
}

export async function loadItemKey() {
  let bytes: ReturnType<typeof decode>;
  try {
    bytes = decode(secret("PLAID_ITEM_ENCRYPTION_KEY"));
  } catch {
    throw new RequestError(503, "connection_unavailable");
  }
  if (bytes.length !== 32) throw new RequestError(503, "connection_unavailable");
  return await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function sealToken(
  key: CryptoKey,
  token: string,
  userId: string,
  itemId: string,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = encoder.encode(JSON.stringify([userId, itemId]));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    encoder.encode(token),
  );
  return `v1.${encode(iv)}.${encode(new Uint8Array(ciphertext))}`;
}

export async function openToken(
  key: CryptoKey,
  sealed: string,
  userId: string,
  itemId: string,
) {
  const [version, nonce, ciphertext, extra] = sealed.split(".");
  if (version !== "v1" || !nonce || !ciphertext || extra !== undefined) {
    throw new Error("Invalid encrypted Item token");
  }
  const additionalData = encoder.encode(JSON.stringify([userId, itemId]));
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: decode(nonce),
      additionalData,
    },
    key,
    decode(ciphertext),
  );
  return new TextDecoder().decode(plaintext);
}
