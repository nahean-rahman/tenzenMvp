// Server part of the supplier RFQ feed pages (WF-046 `/supplier/rfqs`, `/supplier/rfqs/saved`): the page guard, the
// filter reference data (public category tree as CAT-01 serves it, ISO country list) and the flags the screen needs.
import { Suspense } from "react";
import { can } from "@tenzen/shared";
import { Breadcrumbs, LoadingRegion, RfqOpportunityCardSkeleton } from "@tenzen/ui";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { countryOptions } from "@/lib/countries";
import { isEnabled } from "@/server/flags";
import { categoryTree } from "@/server/services/catalog-config";
import type { CategoryOption } from "./feed-filters";
import type { FeedMode } from "./feed-query";
import { RfqFeed } from "./rfq-feed";

type Node = { slug: string; name: string; children?: Node[] };

function flatten(nodes: readonly Node[], depth = 0, out: CategoryOption[] = []): CategoryOption[] {
  for (const n of nodes) {
    out.push({ value: n.slug, label: n.name, ...(depth ? { depth } : {}) });
    if (n.children?.length) flatten(n.children, depth + 1, out);
  }
  return out;
}

/**
 * Server guard: `supplier.rfqs.view` (Owner, Manager, Sales, Logistics, Viewer; Finance sees this page's denial,
 * buyer-only and staff users the layout's). Save / Not interested need `supplier.rfqs.write` and are not offered in
 * view-as sessions; SRFQ-01…06 enforce the same keys, RFQ_VISIBLE and the company on the server. Reachable directly
 * while FF_RELEASE_M3_QUOTING is off: the switch only hides entry points (ADR-007 §8, T3-30).
 */
export async function RfqFeedPage({ mode }: { mode: FeedMode }) {
  const r = await guardSupplierPage("supplier.rfqs.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="the RFQ marketplace" />;
  const [tree, feedRules] = await Promise.all([categoryTree(3), isEnabled("FF_RFQ_FEED_RULES")]);
  const label = mode === "saved" ? "Saved RFQs" : "RFQ Marketplace";
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      <Breadcrumbs
        items={[
          { label: "Dashboard", href: "/supplier" },
          ...(mode === "saved"
            ? [{ label: "RFQ Marketplace", href: "/supplier/rfqs" }, { label }]
            : [{ label }]),
        ]}
      />
      <Suspense
        fallback={
          <LoadingRegion label="Loading RFQs" className="flex flex-col gap-4">
            <RfqOpportunityCardSkeleton />
            <RfqOpportunityCardSkeleton />
          </LoadingRegion>
        }
      >
        <RfqFeed
          mode={mode}
          categories={flatten(tree)}
          countries={countryOptions()}
          canWrite={can(r.ctx.principal, "supplier.rfqs.write") && !r.ctx.impersonation}
          canQuote={can(r.ctx.principal, "supplier.quotations.write") && !r.ctx.impersonation}
          canViewQuotations={can(r.ctx.principal, "supplier.quotations.view")}
          feedRules={feedRules}
          accountPending={
            r.ctx.memberships.find((m) => m.companyKind === "supplier")?.companyStatus === "pending"
          }
        />
      </Suspense>
    </div>
  );
}
