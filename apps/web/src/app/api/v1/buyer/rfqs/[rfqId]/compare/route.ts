// RFQ-07 GET: side-by-side comparison of 2–4 quotations of the caller's RFQ (WF-018; BR-RFQ-15, BR-QT-10).
import { rfqCompareQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { compareRfqQuotations } from "@/server/services/rfq-responses";
import { rfqParam } from "@/server/services/rfqs";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, query }) => ({
    body: await compareRfqQuotations(session, rfqParam(params.rfqId), query.quotationIds),
  }),
  { auth: "user", permission: "buyer.rfqs.view", query: rfqCompareQuerySchema, rateLimit: "read" },
);
