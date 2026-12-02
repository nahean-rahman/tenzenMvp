// SQT-03 detail with versions and diff, SQT-04 edit draft (edit_version, ADR-005), SQT-08 delete draft.
import { quotationUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import {
  deleteQuotationDraft,
  getSupplierQuotation,
  quotationParam,
  updateQuotationDraft,
} from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => ({ body: await getSupplierQuotation(session, quotationParam(params.quotationId)) }),
  { auth: "user", permission: "supplier.quotations.view", rateLimit: "read" },
);

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateQuotationDraft(session, quotationParam(params.quotationId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.quotations.write",
    body: quotationUpdateSchema,
    rateLimit: "write",
    operationId: "updateQuotationDraft",
    idempotency: "optional",
  },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await deleteQuotationDraft(session, quotationParam(params.quotationId), { ip, userAgent });
    return { status: 204 };
  },
  {
    auth: "user",
    permission: "supplier.quotations.write",
    rateLimit: "write",
    operationId: "deleteQuotationDraft",
    idempotency: "optional",
  },
);
