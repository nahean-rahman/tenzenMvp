// FX-03 PUT /api/v1/admin/settings/fx-rates/{pair} (WF-103, BR-FIN-15): a new rate row (history kept), audited.
import { fxRateSetSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { fxPairParam, setAdminFxRate } from "@/server/services/finance/fx-rates";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await setAdminFxRate(session, fxPairParam(params.pair), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.settings.fx_rates", body: fxRateSetSchema, rateLimit: "write" },
);
