// SINQ-13 GET assignable members (T4-F3; `supplier.inquiries.view`, Finance 403): the active members of the caller's
// supplier company as id, name, isCaller; never cached across companies (`private, no-store`).
import { route } from "@/server/http/route";
import { listSupplierInquiryAssignees } from "@/server/services/supplier-inquiry-assignees";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session }) => ({ body: await listSupplierInquiryAssignees(session), headers: { "Cache-Control": "private, no-store" } }),
  { auth: "user", permission: "supplier.inquiries.view", rateLimit: "read" },
);
