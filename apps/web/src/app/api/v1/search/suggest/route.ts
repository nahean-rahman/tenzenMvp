// SRCH-01 GET /api/v1/search/suggest: global search overlay type-ahead (WF-113, WF-001 hero; ADR-006).
// Public; BR-DISC-05 public records only; budget p95 ≤ 150 ms reported in `Server-Timing`.
import { searchSuggestQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { catalogDeps } from "@/server/services/catalog/deps";
import { searchSuggest } from "@/server/services/catalog/suggest";
import { serverTiming } from "@/server/services/catalog/timing";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ query }) => {
    const t0 = performance.now();
    const body = await searchSuggest(query, await catalogDeps());
    return { body, headers: serverTiming(t0) };
  },
  { auth: "public", query: searchSuggestQuerySchema, rateLimit: "public-read" },
);
