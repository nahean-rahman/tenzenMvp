// Server-only read for the WF-044 assignee filter and the WF-045 "Assign to team member" picker (BR-INQ-10): the
// active members of the caller's own supplier company, id and name only. The contract has no member list for the
// non-owner roles that may assign (TEAM-01 is Owner-only), so the page reads it here with the same predicate SINQ-06
// enforces (active, not deleted, same supplier company; any role). Callers have passed the page guard
// (`supplier.inquiries.view`); SINQ-01/06 re-check the company on every request.
import { db } from "@/server/db";
import type { SessionContext } from "@/server/session";

export interface TeamMemberRef {
  id: string;
  name: string;
}

export async function inquiryTeamMembers(ctx: SessionContext): Promise<TeamMemberRef[]> {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m) return [];
  const rows = await db().membership.findMany({
    where: {
      companyKind: "supplier",
      supplierCompanyId: m.companyId,
      user: { status: "active", deletedAt: null },
    },
    select: { user: { select: { id: true, name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows
    .map((r) => ({ id: r.user.id, name: r.user.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}
