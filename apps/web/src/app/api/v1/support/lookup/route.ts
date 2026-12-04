// TKT-14 customer / record lookup (`/support/search`; no amounts, BR-TKT-11).
import { supportLookupQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { supportLookup } from "@/server/services/support/lookup";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await supportLookup(query) }), {
  auth: "staff",
  permission: "support.lookup",
  query: supportLookupQuerySchema,
  rateLimit: "read",
});
