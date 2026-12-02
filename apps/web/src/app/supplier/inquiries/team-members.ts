// WF-044 assignee filter and WF-045 "Assign to team member" picker (BR-INQ-10). T4-F3: the members come from the SINQ-13
// service (`GET /api/v1/supplier/inquiries/assignees`), the one implementation of "who may be assigned" (the predicate
// SINQ-06 enforces); this server component helper only adapts its shape for the existing screens. Callers have passed
// the page guard (`supplier.inquiries.view`); SINQ-01/06 re-check the company on every request.
import type { SessionContext } from "@/server/session";
import { listSupplierInquiryAssignees } from "@/server/services/supplier-inquiry-assignees";

export interface TeamMemberRef {
  id: string;
  name: string;
}

export async function inquiryTeamMembers(ctx: SessionContext): Promise<TeamMemberRef[]> {
  if (!ctx.memberships.some((x) => x.companyKind === "supplier")) return [];
  const { items } = await listSupplierInquiryAssignees(ctx);
  return items.map(({ id, name }) => ({ id, name }));
}
