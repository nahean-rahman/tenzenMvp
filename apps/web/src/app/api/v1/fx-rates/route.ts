// FX-01 GET /api/v1/fx-rates: the latest effective display rate per direction (D-07, BR-GEN-04; WF-110/006/029).
// Display only: stored product prices are never converted (BR-DISC-01). The same values as CFG-01 `fxRates`.
import { route } from "@/server/http/route";
import { loadFxTable } from "@/server/catalog/fx";

export const dynamic = "force-dynamic";

export const GET = route(
  async () => {
    const fx = await loadFxTable();
    return { body: { items: fx.list() } };
  },
  { auth: "public", rateLimit: "public-read" },
);
