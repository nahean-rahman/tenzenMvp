import type { Metadata } from "next";
import { Breadcrumbs } from "@tenzen/ui";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { quotationSort, quotationSource, searchText } from "@/components/buyer/inquiries/labels";
import { QuotationList } from "@/components/buyer/inquiries/quotation-list";

export const metadata: Metadata = { title: "Quotations | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/buyer/quotations` (F-QT-02, BQT-01; spec-only route, list pattern). Server guard: `buyer.quotations.view` (buyer
 * Owner, Manager, Viewer). Reached directly while FF_RELEASE_M3_QUOTING is off (ADR-007 §8; T3-30 adds entry points).
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("buyer.quotations.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="quotations" />;
  const sp = await searchParams;
  const source = quotationSource(sp.source);
  const sort = quotationSort(sp.sort);
  const q = searchText(sp.q);
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/buyer" }, { label: "Quotations" }]} />
      <QuotationList key={`${source}|${sort}|${q}`} source={source} sort={sort} q={q} />
    </div>
  );
}
