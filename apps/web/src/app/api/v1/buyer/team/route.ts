// BTEAM-01: buyer team members and pending / expired invitations (every buyer role views; `canManage` = Owner).
import { route } from "@/server/http/route";
import { listBuyerTeam } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await listBuyerTeam(session) }), {
  auth: "user",
  permission: "buyer.company.view",
  rateLimit: "read",
});
