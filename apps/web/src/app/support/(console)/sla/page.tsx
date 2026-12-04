import type { Metadata } from "next";
import { SupportDenied } from "@/components/support/common";
import { supportPageAccess } from "@/components/support/access";
import { SlaScreen } from "@/components/support/sla-screen";

export const metadata: Metadata = { title: "SLA & Escalations | Support Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-081 SLA Dashboard & Escalation Rules `/support/sla` (F-SUPP-06, D-10; SLA-01, SLA-02, SLA-04…07). Super Admin and
 * Support (`support.dashboard.view`); rules need `support.settings.manage`. The dashboard and the rules sit behind
 * FF_SLA_ESCALATION_RULES; the read-only targets (SLA-02) always show.
 */
export default async function SupportSlaPage() {
  const access = await supportPageAccess(
    "support.dashboard.view",
    ["support.settings.manage"] as const,
    ["FF_SLA_ESCALATION_RULES"] as const,
  );
  if (!access.ok)
    return access.layout ? null : (
      <SupportDenied resource="the SLA dashboard" hint="SLA reporting is for the Support and Super Admin roles." />
    );
  return (
    <SlaScreen
      dashboardOn={access.flags.FF_SLA_ESCALATION_RULES}
      canManageRules={access.caps["support.settings.manage"]}
    />
  );
}
