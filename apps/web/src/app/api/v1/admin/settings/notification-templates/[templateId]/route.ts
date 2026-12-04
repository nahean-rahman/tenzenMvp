// NTPL-02: edit one template's subject / body or reset it to the registry default (unknown placeholder → 422).
import { notificationTemplateUpdateSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { updateNotificationTemplate } from "@/server/services/notification-templates";

export const dynamic = "force-dynamic";

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateNotificationTemplate(session, uuidParam(params.templateId, "Template"), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.settings.notifications",
    body: notificationTemplateUpdateSchema,
    rateLimit: "write",
    operationId: "adminUpdateNotificationTemplate",
    idempotency: "optional",
  },
);
