// SSET-01 support team (WF-084, D-10): 404 while FF_SUPPORT_SETTINGS is off.
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { getSupportTeam } from "@/server/services/support/settings";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_SUPPORT_SETTINGS",
  route(async () => ({ body: await getSupportTeam() }), { auth: "staff", permission: "support.dashboard.view", rateLimit: "read" }),
);
