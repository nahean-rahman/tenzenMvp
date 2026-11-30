// NTF-04: mark all (optionally by workspace / category) of my notifications read.
import { readAllSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { markAllRead } from "@/server/services/notifications";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({
    body: await markAllRead(session.user.id, body.workspace, body.category, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "account.notifications.manage",
    body: readAllSchema,
    optionalBody: true,
    rateLimit: "write",
  },
);
