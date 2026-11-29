// NTF-03: mark one of my notifications read (idempotent; someone else's is 404).
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { markRead } from "@/server/services/notifications";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await markRead(session.user.id, uuidParam(params.notificationId, "Notification"), { ip, userAgent }),
  }),
  { auth: "user", permission: "account.notifications.manage", rateLimit: "write" },
);
