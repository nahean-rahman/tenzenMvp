// RFQ-08 POST: close (Awarded → Closed). Before award: 409 while FF_RFQ_CLOSE_RULES is off (the buyer cancels,
// ADR-008 item 3); on → Cancelled with open quotations Not Selected (BR-RFQ-12 proposed, B-07).
import { route } from "@/server/http/route";
import { closeRfq, rfqParam } from "@/server/services/rfqs";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({ body: await closeRfq(session, rfqParam(params.rfqId), { ip, userAgent }) }),
  { auth: "user", permission: "buyer.rfqs.write", rateLimit: "write" },
);
