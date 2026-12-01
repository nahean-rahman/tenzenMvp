// SAVE-04 list / SAVE-05 create saved searches and filter sets (WF-013, D-10; 404 while FF_SAVED_SEARCHES is off).
// `account.saved.manage`: buyer owner, manager, viewer; supplier-only and staff 403.
import { savedSearchCreateSchema, savedSearchesQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { createSavedSearch, listSavedSearches } from "@/server/services/saved-searches";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_SAVED_SEARCHES",
  route(async ({ session, query }) => ({ body: await listSavedSearches(session, query) }), {
    auth: "user",
    permission: "account.saved.manage",
    query: savedSearchesQuerySchema,
    rateLimit: "read",
  }),
);

export const POST = flagGate(
  "FF_SAVED_SEARCHES",
  route(
    async ({ session, body, ip, userAgent }) => ({
      status: 201,
      body: await createSavedSearch(session, body, { ip, userAgent }),
    }),
    {
      auth: "user",
      permission: "account.saved.manage",
      body: savedSearchCreateSchema,
      rateLimit: "write",
      operationId: "createSavedSearch",
      idempotency: "optional",
    },
  ),
);
