// NTF-02: unread badge count.
import { unreadCountQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { unreadCountFor } from "@/server/services/notifications";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, query }) => ({ body: { unreadCount: await unreadCountFor(session.user.id, query.workspace) } }),
  { auth: "user", permission: "account.notifications.manage", query: unreadCountQuerySchema, rateLimit: "read" },
);
