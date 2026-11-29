// CFG-01: public runtime config (maintenance, currencies, FX display rates, upload limits, feature flags).
import { getFlags } from "@/server/flags";
import { route } from "@/server/http/route";
import { publicConfig } from "@/server/services/catalog-config";

export const dynamic = "force-dynamic";

export const GET = route(
  async () => ({
    body: await publicConfig(await getFlags()),
    headers: { "Cache-Control": "public, max-age=60, s-maxage=60" },
  }),
  { auth: "public", rateLimit: "public-read" },
);
