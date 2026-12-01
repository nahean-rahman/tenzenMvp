// SAVE-01 my saved products or suppliers (also the heart state for `itemIds`) / SAVE-02 save (set-style: 201 new,
// 200 already saved). `account.saved.manage`: buyer owner, manager, viewer; supplier-only and staff 403.
import { savedItemCreateSchema, savedItemsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listSavedItems, saveItem } from "@/server/services/saved-items";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSavedItems(session, query) }), {
  auth: "user",
  permission: "account.saved.manage",
  query: savedItemsQuerySchema,
  rateLimit: "read",
});

export const POST = route(async ({ session, body, ip, userAgent }) => saveItem(session, body, { ip, userAgent }), {
  auth: "user",
  permission: "account.saved.manage",
  body: savedItemCreateSchema,
  rateLimit: "write",
});
