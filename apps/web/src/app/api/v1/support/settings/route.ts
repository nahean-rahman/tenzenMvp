// SSET-03 / SSET-04 support settings (WF-084, D-10): 404 while FF_SUPPORT_SETTINGS is off. Hours are display-only.
import { supportSettingsUpdateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { getSupportSettings, updateSupportSettings } from "@/server/services/support/settings";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_SUPPORT_SETTINGS",
  route(async () => ({ body: await getSupportSettings() }), { auth: "staff", permission: "support.dashboard.view", rateLimit: "read" }),
);

export const PUT = flagGate(
  "FF_SUPPORT_SETTINGS",
  route(async ({ session, body, ip, userAgent }) => ({ body: await updateSupportSettings(session, body, { ip, userAgent }) }), {
    auth: "staff",
    permission: "support.settings.manage",
    body: supportSettingsUpdateSchema,
    rateLimit: "write",
  }),
);
