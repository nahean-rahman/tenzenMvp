import type { Metadata } from "next";
import { Breadcrumbs } from "@tenzen/ui";
import { BuyerPageDenied, guardBuyerPage } from "@/components/buyer/page-guard";
import { RecentPanel } from "@/components/buyer/saved/saved-page";
import { inquiryViewerOf } from "@/components/inquiry";
import { getFlags } from "@/server/flags";

export const metadata: Metadata = { title: "Recently Viewed | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/buyer/recent` recently viewed products (F-DISC-15, spec 03 §C; no WF-ID, built from the WF-012 card grid).
 * Server guard: `account.saved.manage` (buyer Owner, Manager, Viewer); RECV-01 returns the caller's own views only.
 */
export default async function Page() {
  const r = await guardBuyerPage("account.saved.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="recently viewed products" />;
  let quote = false;
  try {
    quote = (await getFlags()).FF_PDP_REQUEST_QUOTE;
  } catch {
    quote = false;
  }
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="buyer-recent"
    >
      <Breadcrumbs items={[{ label: "Dashboard", href: "/buyer" }, { label: "Recently Viewed" }]} />
      <header className="flex flex-col gap-1">
        <h1 className="t-h1 text-ink">Recently Viewed</h1>
        <p className="t-body-lg text-ink-muted">Products you opened recently, newest first.</p>
      </header>
      <RecentPanel
        inquiryViewer={inquiryViewerOf(r.ctx)}
        quoteRequestEnabled={quote}
        currency={r.ctx.user.currency || null}
        readOnly={!!r.ctx.impersonation}
      />
    </div>
  );
}
