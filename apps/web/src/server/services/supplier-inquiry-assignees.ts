// SINQ-13 GET /api/v1/supplier/inquiries/assignees (T4-F3; carry-over C3 from M3 T3-26; KNOWN_ISSUES "Assignable
// members read (M3)"): the people an inquiry may be assigned to (BR-INQ-10), i.e. exactly the set SINQ-06 accepts as
// `assigneeUserId`: active, not deleted users with a membership of the caller's active supplier company, any role.
// Id, name and `isCaller` only (no e-mail, phone, role, membership id or status). Sorted by name (English collation),
// then id; not paged. The WF-044 assignee filter and the WF-045 picker read it through the SINQ-13 route; this is the
// only implementation of the predicate (the M3 server read `app/supplier/inquiries/team-members.ts` was removed in T4-32).
import { forbidden } from "../http/errors";
import { db } from "../db";
import type { SessionContext } from "../session";

export interface SupplierInquiryAssignee {
  id: string;
  name: string;
  isCaller: boolean;
}

/** The assignable members of the caller's supplier company (403 without a supplier membership). */
export async function listSupplierInquiryAssignees(ctx: SessionContext): Promise<{ items: SupplierInquiryAssignee[] }> {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m) throw forbidden("missing_permission");
  const rows = await db().membership.findMany({
    where: { companyKind: "supplier", supplierCompanyId: m.companyId, user: { status: "active", deletedAt: null } },
    select: { user: { select: { id: true, name: true } } },
  });
  const items = rows
    .map((r) => ({ id: r.user.id, name: r.user.name ?? "", isCaller: r.user.id === ctx.user.id }))
    .sort((a, b) => a.name.localeCompare(b.name, "en") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { items };
}
