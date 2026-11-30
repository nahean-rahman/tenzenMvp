// BUY-05 edit / make default, BUY-06 soft delete (Owner only, BR-ACC-14; ADR-005 version; another company's address 404).
import { addressDeleteQuerySchema, addressUpdateSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { deleteBuyerAddress, updateBuyerAddress } from "@/server/services/buyer-account";

export const dynamic = "force-dynamic";

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateBuyerAddress(session, uuidParam(params.addressId, "Address"), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.company.manage",
    body: addressUpdateSchema,
    rateLimit: "write",
    operationId: "updateBuyerAddress",
    idempotency: "optional",
  },
);

export const DELETE = route(
  async ({ session, params, query, ip, userAgent }) => {
    await deleteBuyerAddress(session, uuidParam(params.addressId, "Address"), query.version, { ip, userAgent });
    return { status: 204 };
  },
  {
    auth: "user",
    permission: "buyer.company.manage",
    query: addressDeleteQuerySchema,
    rateLimit: "write",
    operationId: "deleteBuyerAddress",
    idempotency: "optional",
  },
);
