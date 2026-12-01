// CATL-01 GET /api/v1/catalog/home: homepage sections (WF-001; spec 04 §1, D7). Public with an optional session
// (BR-DISC-09 personalisation runs only while FF_DISCOVERY_PERSONALIZATION is on). BR-DISC-05 on every list.
import { displayCurrencyQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { catalogDeps, optionalSession } from "@/server/services/catalog/deps";
import { catalogHome } from "@/server/services/catalog/home";
import { serverTiming } from "@/server/services/catalog/timing";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ req, query }) => {
    const t0 = performance.now();
    const [deps, session] = await Promise.all([catalogDeps(query.currency), optionalSession(req)]);
    const body = await catalogHome(deps, session);
    return { body, headers: serverTiming(t0) };
  },
  { auth: "public", query: displayCurrencyQuerySchema, rateLimit: "public-read" },
);
