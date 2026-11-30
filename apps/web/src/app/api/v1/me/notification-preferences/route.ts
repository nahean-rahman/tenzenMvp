// NPREF-01 / NPREF-02: my notification matrix, event x channel (BR-NOT-17; WF-029 / WF-055 Notifications tab).
import { notificationPreferencesUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { getNotificationPreferences, updateNotificationPreferences } from "@/server/services/account";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await getNotificationPreferences(session) }), {
  auth: "user",
  permission: "account.notifications.manage",
  rateLimit: "read",
});

export const PUT = route(
  async ({ session, body, ip, userAgent }) => ({
    body: await updateNotificationPreferences(session, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "account.notifications.manage",
    body: notificationPreferencesUpdateSchema,
    rateLimit: "write",
    operationId: "updateNotificationPreferences",
    idempotency: "optional",
  },
);
