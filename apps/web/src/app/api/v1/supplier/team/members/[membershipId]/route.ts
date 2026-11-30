// TEAM-03 change a member's role, TEAM-04 remove a member (last Owner guarded, BR-ACC-04 default).
import { supplierMemberUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { removeSupplierMember, updateSupplierMember } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateSupplierMember(session, uuidParam(params.membershipId, "Team member"), body.role, { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.team.manage", body: supplierMemberUpdateSchema, rateLimit: "write" },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await removeSupplierMember(session, uuidParam(params.membershipId, "Team member"), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "user", permission: "supplier.team.manage", rateLimit: "write" },
);
