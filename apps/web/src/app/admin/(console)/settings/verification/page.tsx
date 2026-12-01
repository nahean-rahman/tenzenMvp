import type { Metadata } from "next";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { FlagRulesScreen } from "@/components/admin/flag-rules/flag-rules-screen";

export const metadata: Metadata = { title: "Automated Flagging Rules | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-090 Automated flagging rules editor (FLAG-01..05; D-09 rule-based, no scoring). FLAG-01..04 need
 * admin.settings.verification (Super Admin, Verification, B-27). Warn sender and the 30-day dry run are proposed
 * extras behind FF_FLAG_RULE_EXTRAS (BR-PRD-22, B-51). `hold` on inquiry, RFQ and message rules is offered only while
 * FF_TRADE_HOLD is on (CTO D3, B-70), matching FLAG-02/03.
 */
export default async function AdminFlagRulesPage() {
  const access = await adminPageAccess("admin.settings.verification", [] as const, ["FF_FLAG_RULE_EXTRAS", "FF_TRADE_HOLD"] as const);
  if (!access.ok) {
    return (
      <DeniedPage
        resource="Automated Flagging Rules"
        hint="Super Admins and Verification Officers edit flagging rules. Ask a Super Admin if you need access."
      />
    );
  }
  return <FlagRulesScreen extrasOn={access.flags.FF_FLAG_RULE_EXTRAS} tradeHoldOn={access.flags.FF_TRADE_HOLD} />;
}
