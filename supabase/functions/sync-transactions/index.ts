import { jsonBody, RequestError, serve } from "../_shared/http.ts";
import { isUuid } from "../_shared/supabase.ts";
import { synchronize } from "../_shared/transaction-sync.ts";

export const handler = serve(async (request) => {
  const { ticket } = await jsonBody(request);
  if (!isUuid(ticket)) throw new RequestError(403, "invalid_dispatch");
  await synchronize(ticket);
  return { status: "complete" };
});

if (import.meta.main) Deno.serve(handler);
