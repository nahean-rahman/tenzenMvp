// TEAM-01: team members and pending invitations (WF-037, Owner only).
import { route } from "@/server/http/route";
import { listSupplierTeam } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await listSupplierTeam(session) }), {
  auth: "user",
  permission: "supplier.team.manage",
  rateLimit: "read",
});
