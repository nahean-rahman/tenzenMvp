// RFQ-06 GET: supplier responses on the caller's RFQ (WF-017). Never draft quotations (BR-QT-09).
import { rfqQuotationsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listRfqQuotations } from "@/server/services/rfq-responses";
import { rfqParam } from "@/server/services/rfqs";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, query }) => ({ body: await listRfqQuotations(session, rfqParam(params.rfqId), query) }),
  { auth: "user", permission: "buyer.rfqs.view", query: rfqQuotationsQuerySchema, rateLimit: "read" },
);
