// CATL-08 GET /api/v1/catalog/collections/{slug}: one served collection with a numbered page of public products and up
// to 4 other collections (WF-010). D-10, BR-DISC-15 proposed (B-62): 404 while FF_COLLECTIONS is off; a draft,
// archived, out-of-window or unknown collection is 404.
import { collectionParamsSchema, collectionQuerySchema } from "@tenzen/shared";
import { notFound } from "@/server/http/errors";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { getCollection } from "@/server/services/discovery-hub";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_COLLECTIONS",
  route(
    async ({ params, query }) => {
      const p = collectionParamsSchema.safeParse(params);
      if (!p.success) throw notFound("Collection");
      return { body: await getCollection(p.data.slug, query) };
    },
    { auth: "public", query: collectionQuerySchema, rateLimit: "public-read" },
  ),
);
