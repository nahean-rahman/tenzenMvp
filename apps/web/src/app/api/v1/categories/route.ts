// CAT-01: visible, active category tree (mega menu, category strip).
import { listCategoriesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { categoryTree } from "@/server/services/catalog-config";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ query }) => ({
    body: { items: await categoryTree(query.depth) },
    headers: { "Cache-Control": "public, max-age=60, s-maxage=300" },
  }),
  { auth: "public", query: listCategoriesQuerySchema, rateLimit: "public-read" },
);
