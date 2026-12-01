// SAVE-03 unsave (hard delete). Ownership: saved_item.user_id = caller; another user's id or one already removed is 404.
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { unsaveItem } from "@/server/services/saved-items";

export const dynamic = "force-dynamic";

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await unsaveItem(session, uuidParam(params.savedItemId, "Saved item"), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "user", permission: "account.saved.manage", rateLimit: "write" },
);
