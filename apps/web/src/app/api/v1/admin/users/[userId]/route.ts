// AUSR-02: user detail with sessions, linked counts, recent activity and the caller's allowed actions (WF-060).
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { getUserDetail } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getUserDetail(session, uuidParam(params.userId, "User")) }), {
  auth: "staff",
  permission: "admin.users.view",
  rateLimit: "read",
});
