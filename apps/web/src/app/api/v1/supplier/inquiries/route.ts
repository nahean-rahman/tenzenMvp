// SINQ-01 GET /api/v1/supplier/inquiries (WF-044): the company's inquiries with tabs, counts, assignee filter and the
// 24 h response indicator (BR-INQ-11); `supplier.inquiries.view` (Finance has none → 403); read rate limit.
import { supplierInquiriesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listSupplierInquiries } from "@/server/services/supplier-inquiries";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupplierInquiries(session, query) }), {
  auth: "user",
  permission: "supplier.inquiries.view",
  query: supplierInquiriesQuerySchema,
  rateLimit: "read",
});
