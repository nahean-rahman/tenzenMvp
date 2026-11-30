// SAVE-06 update (rename, query, alerts, mark seen) / SAVE-07 soft delete a saved search (WF-013, D-10; 404 while
// FF_SAVED_SEARCHES is off). Ownership: saved_search.user_id = caller, another user's id is 404.
import { savedSearchUpdateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { deleteSavedSearch, updateSavedSearch } from "@/server/services/saved-searches";

export const dynamic = "force-dynamic";

export const PATCH = flagGate(
  "FF_SAVED_SEARCHES",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await updateSavedSearch(session, uuidParam(params.savedSearchId, "Saved search"), body, { ip, userAgent }),
    }),
    {
      auth: "user",
      permission: "account.saved.manage",
      body: savedSearchUpdateSchema,
      rateLimit: "write",
    },
  ),
);

export const DELETE = flagGate(
  "FF_SAVED_SEARCHES",
  route(
    async ({ session, params, ip, userAgent }) => {
      await deleteSavedSearch(session, uuidParam(params.savedSearchId, "Saved search"), { ip, userAgent });
      return { status: 204 };
    },
    { auth: "user", permission: "account.saved.manage", rateLimit: "write" },
  ),
);
