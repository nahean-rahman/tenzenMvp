// SSET-02 agent queues / max load / availability (WF-084, D-10; Super Admin): 404 while FF_SUPPORT_SETTINGS is off.
import { supportAgentUpdateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { updateSupportAgent } from "@/server/services/support/settings";

export const dynamic = "force-dynamic";

export const PATCH = flagGate(
  "FF_SUPPORT_SETTINGS",
  route(
    async ({ session, params, body, ip, userAgent }) => ({ body: await updateSupportAgent(session, uuidParam(params.userId, "Agent"), body, { ip, userAgent }) }),
    { auth: "staff", permission: "support.settings.manage", body: supportAgentUpdateSchema, rateLimit: "write" },
  ),
);
