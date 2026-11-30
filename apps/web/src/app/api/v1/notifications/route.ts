// NTF-01: my notifications, newest first.
import { listNotificationsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listNotifications } from "@/server/services/notifications";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listNotifications(session.user.id, query) }), {
  auth: "user",
  permission: "account.notifications.manage",
  query: listNotificationsQuerySchema,
  rateLimit: "read",
});
