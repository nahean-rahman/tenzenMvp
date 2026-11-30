import type { Metadata } from "next";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { TeamAccess } from "@/components/supplier/team-access";

export const metadata: Metadata = { title: "Team & Access | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-037 `/supplier/settings/team` (TEAM-01..05, TEAM-07). Server guard: supplier.team.manage (Owner only, spec 12);
 * the API enforces the same key and the caller's company on every call.
 */
export default async function SupplierTeamPage() {
  const r = await guardSupplierPage("supplier.team.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="team & access" />;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <TeamAccess currentUserId={r.ctx.user.id} />
    </div>
  );
}
