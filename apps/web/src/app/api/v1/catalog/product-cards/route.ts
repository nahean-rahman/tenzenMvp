// CATL-12 GET /api/v1/catalog/product-cards?ids=PRD-…: public product cards for the guest "Recently viewed" strip
// (WF-003 / WF-004; BR-DISC-19, B-63, approved D-31). Served only while FF_GUEST_RECENTLY_VIEWED is on (404 while off).
// Public; at most 10 ids; BR-DISC-05 public products only, in the order given; unknown or hidden ids are left out.
import { catalogProductCardsQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { guestRecentCards } from "@/server/services/recently-viewed";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_GUEST_RECENTLY_VIEWED",
  route(async ({ query }) => ({ body: await guestRecentCards(query) }), {
    auth: "public",
    query: catalogProductCardsQuerySchema,
    rateLimit: "public-read",
  }),
);
