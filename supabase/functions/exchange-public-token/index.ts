// Deploy over the legacy endpoint so old clients cannot submit arbitrary tokens.
import { RequestError, serve } from "../_shared/http.ts";
export const handler = serve(async () => {
  throw new RequestError(410, "hosted_link_required");
});
if (import.meta.main) Deno.serve(handler);
