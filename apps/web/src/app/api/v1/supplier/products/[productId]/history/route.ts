// PRD-10 approval history, newest first (WF-039).
import { z } from "zod";
import { cursorSchema, limitSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { getSupplierProductHistory } from "@/server/services/products";

export const dynamic = "force-dynamic";

const query = z.object({ cursor: cursorSchema.optional(), limit: limitSchema });

export const GET = route(
  async ({ session, params, query: q }) => ({ body: await getSupplierProductHistory(session, productParam(params.productId), q) }),
  { auth: "user", permission: "supplier.products.view", query, rateLimit: "read" },
);
