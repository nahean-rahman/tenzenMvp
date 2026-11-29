// ME-01: current user, memberships, staff context and workspaces (D-13).
import { getFlags } from "@/server/flags";
import { route } from "@/server/http/route";
import { meDto } from "@/server/services/me";

export const dynamic = "force-dynamic";

// Staff sessions without 2FA get 403 two_factor_required from the wrapper (OpenAPI ME-01).
export const GET = route(async ({ session }) => ({ body: meDto(session, await getFlags()) }), {
  auth: "user",
  permission: "account.profile.manage",
  rateLimit: "read",
});
