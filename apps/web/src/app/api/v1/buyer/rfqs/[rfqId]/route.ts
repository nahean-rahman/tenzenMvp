// RFQ-02 PATCH (draft autosave, edit, extend deadline; ADR-005 version), RFQ-05 GET (detail, timeline, actions),
// RFQ-10 DELETE (draft only, `?version=`). Another company's or a deleted RFQ is 404.
import { rfqDeleteQuerySchema, rfqUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { deleteRfqDraft, getBuyerRfq, rfqParam, updateRfq } from "@/server/services/rfqs";

export const dynamic = "force-dynamic";

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateRfq(session, rfqParam(params.rfqId), body, { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.rfqs.write", body: rfqUpdateSchema, rateLimit: "write" },
);

export const GET = route(async ({ session, params }) => ({ body: await getBuyerRfq(session, rfqParam(params.rfqId)) }), {
  auth: "user",
  permission: "buyer.rfqs.view",
  rateLimit: "read",
});

export const DELETE = route(
  async ({ session, params, query, ip, userAgent }) => {
    await deleteRfqDraft(session, rfqParam(params.rfqId), query.version, { ip, userAgent });
    return { status: 204 };
  },
  { auth: "user", permission: "buyer.rfqs.write", query: rfqDeleteQuerySchema, rateLimit: "write" },
);
