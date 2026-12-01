// BQT-05 POST reject (BR-QT-06): any open quotation → rejected, reason per B-74. Guarded by the status machine.
import { quotationRejectRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { rejectQuotation } from "@/server/services/buyer-quotations";
import { quotationParam } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await rejectQuotation(session, quotationParam(params.quotationId), body, { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.quotations.respond", body: quotationRejectRequestSchema, rateLimit: "write" },
);
