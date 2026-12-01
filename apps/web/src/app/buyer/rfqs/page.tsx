import { can } from "@tenzen/shared";
import type { Metadata } from "next";
import { Breadcrumbs } from "@tenzen/ui";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { rfqTab } from "@/components/buyer/rfqs/labels";
import { RfqList } from "@/components/buyer/rfqs/rfq-list";

export const metadata: Metadata = { title: "My RFQs | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-016 `/buyer/rfqs` (RFQ-04): the buyer company's own RFQs (BR-RFQ-20 rejected: no public feed). Server guard:
 * `buyer.rfqs.view` (buyer Owner, Manager, Viewer; supplier-only and staff see the layout's denial). Not linked from
 * any M2 screen while FF_RELEASE_M3_QUOTING is off (ADR-007 §8: the route keeps its own permission check, the switch
 * only hides entry points; T3-30 adds them).
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("buyer.rfqs.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="RFQs" />;
  const sp = await searchParams;
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q)?.trim().slice(0, 200) ?? "";
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/buyer" }, { label: "RFQs" }]} />
      <RfqList
        key={`${rfqTab(sp.tab)}|${q}`}
        tab={rfqTab(sp.tab)}
        q={q}
        readOnly={!!r.ctx.impersonation}
        // M3 D4: "Post an RFQ" only for members who may create one (buyer.rfqs.write; Viewer has view only).
        {...(can(r.ctx.principal, "buyer.rfqs.write") ? { createHref: "/buyer/rfqs/new" } : {})}
      />
    </div>
  );
}
