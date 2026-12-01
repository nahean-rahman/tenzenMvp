import type { Metadata } from "next";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { TradeListScreen } from "@/components/admin/trade/list-screen";
import { countryOptions } from "@/lib/countries";

export const metadata: Metadata = { title: "Quotation Monitoring | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-067 Quotation list (ATRD-05; spec 06 §8). View: admin.trade.view (every staff role but Finance). Reached directly
 * while FF_RELEASE_M3_QUOTING is off; the console sidebar entry arrives with T3-30.
 */
export default async function AdminQuotationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess("admin.trade.view", [] as const, ["FF_TRADE_HOLD", "FF_TRADE_ESCALATION"] as const);
  if (!access.ok) return <DeniedPage resource="Trade Monitoring" />;
  const sp = await searchParams;
  return (
    <TradeListScreen
      kind="quotation"
      holdOn={access.flags.FF_TRADE_HOLD}
      escalationOn={access.flags.FF_TRADE_ESCALATION}
      countries={countryOptions()}
      initial={{ signal: param(sp.signal), status: param(sp.status), flagged: param(sp.flagged) === "true", q: param(sp.q) }}
    />
  );
}
