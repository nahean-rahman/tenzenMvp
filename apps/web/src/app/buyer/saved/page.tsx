import type { Metadata } from "next";
import { Breadcrumbs } from "@tenzen/ui";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { SavedNav } from "@/components/buyer/saved/saved-nav";
import { SavedTabPanel } from "@/components/buyer/saved/saved-page";
import {
  deepLinkedSearch,
  savedTab,
  type SavedTab,
} from "@/components/buyer/saved/saved-search-view";
import { inquiryViewerOf } from "@/components/inquiry";
import { loadVisibility } from "@/server/catalog/visibility";
import { getFlags } from "@/server/flags";
import { loadPublicCategoryTree } from "@/server/services/catalog/categories";

export const metadata: Metadata = { title: "Saved | Tenzen.shop" };
export const dynamic = "force-dynamic";

const HEADINGS: Record<SavedTab, { title: string; lead: string }> = {
  products: {
    title: "Saved Products",
    lead: "Products you saved from search results and product pages.",
  },
  suppliers: {
    title: "Saved Suppliers",
    lead: "Suppliers you saved from the directory and their profiles.",
  },
  searches: {
    title: "Saved Searches & Filters",
    lead: "Get alerts when new products match your sourcing criteria.",
  },
};

async function flagsOrOff() {
  try {
    const f = await getFlags();
    return { searches: f.FF_SAVED_SEARCHES, quote: f.FF_PDP_REQUEST_QUOTE };
  } catch {
    return { searches: false, quote: false };
  }
}

/** Public category names by slug and id, for the saved-search filter chips (empty when the tree can't be read). */
async function categoryNames(): Promise<Record<string, string>> {
  try {
    const tree = await loadPublicCategoryTree(await loadVisibility());
    const out: Record<string, string> = {};
    for (const c of tree.byId.values()) {
      out[c.slug] = c.name;
      out[c.id] = c.name;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * WF-012 `/buyer/saved?tab=products|suppliers` and WF-013 `?tab=searches` (D-10, FF_SAVED_SEARCHES). Server guard:
 * `account.saved.manage` (buyer Owner, Manager, Viewer; supplier-only and staff see the layout's denial). The lists
 * are the caller's own (SAVE-01 / SAVE-04, BR-DISC-02). `search=<id>` is the saved-search alert deep link.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("account.saved.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="saved items" />;
  const sp = await searchParams;
  const flags = await flagsOrOff();
  const tab = savedTab(sp.tab, flags.searches);
  const heading = HEADINGS[tab];
  const names = tab === "searches" ? await categoryNames() : {};
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="buyer-saved"
    >
      <Breadcrumbs items={[{ label: "Dashboard", href: "/buyer" }, { label: "Saved" }]} />
      <header className="flex flex-col gap-1">
        <h1 className="t-h1 text-ink">{heading.title}</h1>
        <p className="t-body-lg text-ink-muted">{heading.lead}</p>
      </header>
      <SavedNav active={tab} searchesEnabled={flags.searches} />
      <div className="min-w-0">
        <SavedTabPanel
          tab={tab}
          inquiryViewer={inquiryViewerOf(r.ctx)}
          quoteRequestEnabled={flags.quote}
          currency={r.ctx.user.currency || null}
          readOnly={!!r.ctx.impersonation}
          categoryNames={names}
          highlightId={tab === "searches" ? deepLinkedSearch(sp.search) : null}
        />
      </div>
    </div>
  );
}
