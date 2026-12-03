// SET-01 read / SET-02 update a settings section (WF-075, 03 §E; CTO D12). The section key is checked in the service
// (system, security, marketplace: Super Admin; fees: + Finance; orders: + Operations). An unknown section is 404.
// Static siblings (roles, notification-templates, fx-rates) take precedence over this dynamic segment.
import { sectionParamsSchema, settingsUpdateSchema, type SettingsSection } from "@tenzen/shared";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getSettingsSection, updateSettingsSection } from "@/server/services/platform-settings";

export const dynamic = "force-dynamic";

function sectionOf(params: Record<string, string>): SettingsSection {
  const r = sectionParamsSchema.safeParse(params);
  if (!r.success) throw notFound("Settings section");
  return r.data.section;
}

export const GET = route(async ({ session, params }) => ({ body: await getSettingsSection(session, sectionOf(params)) }), {
  auth: "staff",
  rateLimit: "read",
});

export const PUT = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateSettingsSection(session, sectionOf(params), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    body: settingsUpdateSchema,
    rateLimit: "write",
    operationId: "adminUpdateSettings",
    idempotency: "optional",
  },
);
