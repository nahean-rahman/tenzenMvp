// RFQ-01 POST /api/v1/buyer/rfqs: create an RFQ draft (WF-014 "Save as draft" / first autosave; BR-GEN-13, BR-RFQ-16).
// RFQ-04 GET: the buyer's own RFQs with tabs and counts (WF-016; BR-RFQ-20 rejected: no public board).
// Guests 401 (`/rfq/new` prompts sign-in, BR-RFQ-17 / BR-AUTH-16); write 60/min per user (C11).
import { buyerRfqsQuerySchema, rfqCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createRfq, listBuyerRfqs } from "@/server/services/rfqs";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createRfq(session, body, { ip, userAgent }) }),
  {
    auth: "user",
    permission: "buyer.rfqs.write",
    body: rfqCreateSchema,
    rateLimit: "write",
    operationId: "createRfq",
    idempotency: "optional",
  },
);

export const GET = route(async ({ session, query }) => ({ body: await listBuyerRfqs(session, query) }), {
  auth: "user",
  permission: "buyer.rfqs.view",
  query: buyerRfqsQuerySchema,
  rateLimit: "read",
});
