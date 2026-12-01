// ME-01: current user, memberships, staff context and workspaces (D-13).
// ME-03: update my profile, display currency and time zone (WF-029 / WF-055; `units` only with FF_UNIT_PREFERENCE).
import { meUpdateSchema } from "@tenzen/shared";
import { getFlags } from "@/server/flags";
import { route } from "@/server/http/route";
import { updateMe } from "@/server/services/account";
import { meDto } from "@/server/services/me";

export const dynamic = "force-dynamic";

// Staff sessions without 2FA get 403 two_factor_required from the wrapper (OpenAPI ME-01).
export const GET = route(async ({ session }) => ({ body: meDto(session, await getFlags()) }), {
  auth: "user",
  permission: "account.profile.manage",
  rateLimit: "read",
});

export const PATCH = route(
  async ({ session, body, ip, userAgent }) => ({ body: await updateMe(session, body, { ip, userAgent }) }),
  {
    auth: "user",
    permission: "account.profile.manage",
    body: meUpdateSchema,
    rateLimit: "write",
    operationId: "updateMe",
    idempotency: "optional",
  },
);
