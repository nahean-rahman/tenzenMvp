import type { Metadata } from "next";
import { can } from "@tenzen/shared";
import { Breadcrumbs } from "@tenzen/ui";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { quotationTab } from "@/components/supplier/quotations/labels";
import { QuotationList } from "@/components/supplier/quotations/quotation-list";
import { isEnabled } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";

export const metadata: Metadata = privateMetadata("Quotations");
export const dynamic = "force-dynamic";

/**
 * WF-048 `/supplier/quotations` (SQT-01, SQT-06, SQT-08). Server guard: `supplier.quotations.view` (Owner, Manager,
 * Sales, Finance, Viewer; Logistics sees this page's denial, buyer-only and staff users the layout's). Withdraw,
 * delete, edit and revise need `supplier.quotations.write` (Owner, Manager, Sales) and are not offered in view-as
 * sessions; the API enforces the same keys and the company on every call. Reachable directly while
 * FF_RELEASE_M3_QUOTING is off: the switch only hides entry points (ADR-007 §8, T3-30).
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardSupplierPage("supplier.quotations.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="quotations" />;
  const sp = await searchParams;
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q)?.trim().slice(0, 200) ?? "";
  const tab = quotationTab(sp.tab);
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/supplier" }, { label: "Quotations" }]} />
      <QuotationList
        key={`${tab}|${q}`}
        tab={tab}
        q={q}
        canWrite={can(r.ctx.principal, "supplier.quotations.write") && !r.ctx.impersonation}
        ordersLive={await isEnabled("FF_RELEASE_M4_ORDERS")}
      />
    </div>
  );
}
