export type JsonObject = Record<string, unknown>;

export class RequestError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

export function object(value: unknown): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected an object");
  }
  return value as JsonObject;
}

export function requiredString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Expected a string");
  }
  return value;
}

export function secret(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new RequestError(503, "connection_unavailable");
  return value;
}

export async function jsonBody(request: Request): Promise<JsonObject> {
  try {
    return object(await request.json());
  } catch {
    throw new RequestError(400, "invalid_request");
  }
}

export function serve(handler: (request: Request) => Promise<unknown>) {
  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "no-store" };
    try {
      if (request.method !== "POST") {
        throw new RequestError(405, "method_not_allowed");
      }
      return Response.json(await handler(request), { headers });
    } catch (error) {
      if (error instanceof RequestError) {
        return Response.json({ code: error.code }, {
          status: error.status,
          headers,
        });
      }
      return Response.json({ code: "connection_unavailable" }, {
        status: 503,
        headers,
      });
    }
  };
}
