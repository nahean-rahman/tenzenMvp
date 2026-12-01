// CATL-06 GET /api/v1/catalog/suppliers/{supplierId}: public supplier profile (WF-009). Public with an optional
// session: the contact block depends on the caller (BR-ACC-10). Suspended / deleted / unknown → 404 (BR-SUP-02).
import { route } from "@/server/http/route";
import { catalogDeps, optionalSession } from "@/server/services/catalog/deps";
import { supplierProfile } from "@/server/services/catalog/detail";
import { supplierIdParam } from "@/server/services/catalog/params";
import { serverTiming } from "@/server/services/catalog/timing";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ req, params }) => {
    const t0 = performance.now();
    const id = supplierIdParam(params);
    const [deps, session] = await Promise.all([catalogDeps(), optionalSession(req)]);
    const body = await supplierProfile(id, deps, session);
    return { body, headers: serverTiming(t0) };
  },
  { auth: "public", rateLimit: "public-read" },
);
