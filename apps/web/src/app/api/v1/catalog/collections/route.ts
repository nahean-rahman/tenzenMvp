// CATL-10 GET /api/v1/catalog/collections: published, in-window collections with public items (WF-010 "More
// Collections", header "Collections" link). D-10, BR-DISC-15 proposed (B-62): 404 while FF_COLLECTIONS is off.
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { listCollections } from "@/server/services/discovery-hub";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_COLLECTIONS",
  route(async () => ({ body: await listCollections() }), { auth: "public", rateLimit: "public-read" }),
);
