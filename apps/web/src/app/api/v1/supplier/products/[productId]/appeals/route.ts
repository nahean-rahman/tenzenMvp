// PRD-16 appeal a rejection (WF-043; D-10 FF_MODERATION_APPEALS, BR-PRD-19). 404 while the flag is off.
import { appealCreateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { createAppeal } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_MODERATION_APPEALS",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      status: 201,
      body: await createAppeal(session, productParam(params.productId), body, { ip, userAgent }),
    }),
    {
      auth: "user",
      permission: "supplier.products.write",
      body: appealCreateSchema,
      rateLimit: "write",
      operationId: "createModerationAppeal",
      idempotency: "optional",
    },
  ),
);
