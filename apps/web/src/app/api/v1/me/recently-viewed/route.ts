// RECV-01 my recently viewed products / RECV-02 record a product view (BR-DISC-03 upsert; guest-history merge only
// while FF_GUEST_RECENTLY_VIEWED is on). `account.saved.manage`: buyer owner, manager, viewer; others 403.
import { recentlyViewedQuerySchema, recentViewCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listRecentlyViewed, recordRecentView } from "@/server/services/recently-viewed";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listRecentlyViewed(session, query) }), {
  auth: "user",
  permission: "account.saved.manage",
  query: recentlyViewedQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => {
    await recordRecentView(session, body, { ip, userAgent });
    return { status: 204 };
  },
  { auth: "user", permission: "account.saved.manage", body: recentViewCreateSchema, rateLimit: "write" },
);
