// NTPL-01: notification templates per event and channel (06 §14, WF-109; ADR-011 item 7). `admin.settings.notifications`.
import { adminListNotificationTemplatesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listNotificationTemplates } from "@/server/services/notification-templates";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await listNotificationTemplates(query) }), {
  auth: "staff",
  permission: "admin.settings.notifications",
  query: adminListNotificationTemplatesQuerySchema,
  rateLimit: "read",
});
