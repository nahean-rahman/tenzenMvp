// BUY-03 list (every buyer role) / BUY-04 create (Owner only, BR-ACC-14; one default per type, BR-ACC-15).
import { addressCreateSchema, addressesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createBuyerAddress, listBuyerAddresses } from "@/server/services/buyer-account";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listBuyerAddresses(session, query) }), {
  auth: "user",
  permission: "buyer.company.view",
  query: addressesQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({
    status: 201,
    body: await createBuyerAddress(session, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.company.manage",
    body: addressCreateSchema,
    rateLimit: "write",
    operationId: "createBuyerAddress",
    idempotency: "optional",
  },
);
