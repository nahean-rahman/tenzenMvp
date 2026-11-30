import { Minus, Sparkles, TrendingDown, TrendingUp } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Breadcrumbs,
  Button,
  EmptyState,
  ErrorState,
  InlineAlert,
  RecordId,
  VerificationBadge,
  formatCount,
  type VerificationLevel,
} from "@tenzen/ui";
import type { SearchParams } from "@/components/discovery/category-data";
import { supplierHref } from "@/components/discovery/catalog-view";
import { loadHub, loadHubFlags, type HubDto } from "@/components/discovery/hub-data";
import { SavedItemsProvider } from "@/components/discovery/save-actions";
import { loadDiscoveryViewers } from "@/components/discovery/supplier-data";
import { SupplierCardGrid } from "@/components/discovery/supplier-results";
import { InquiryProvider } from "@/components/inquiry";
import { JsonLd } from "@/components/seo/json-ld";
import { absoluteUrl, publicMetadata } from "@/server/seo/metadata";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<SearchParams> };

const PATH = "/suppliers/featured";
const one = (v: string | string[] | undefined) =>
  typeof v === "string" && v !== "" ? v : undefined;

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  if (!(await loadHubFlags()).featuredHub) return { title: "Page not found | Tenzen.shop" };
  const category = one((await searchParams).category);
  return publicMetadata({
    title: "Trending & Featured Suppliers",
    description:
      "Featured verified suppliers picked by Tenzen and the suppliers buyers contact most, ranked by inquiries in the last 30 days.",
    canonicalPath: PATH,
    noindexFollow: !!category,
  });
}

const LEVELS: readonly VerificationLevel[] = [
  "unverified",
  "verified",
  "verified_exporter",
  "audited",
];
const levelOf = (v: string): VerificationLevel =>
  (LEVELS as readonly string[]).includes(v) ? (v as VerificationLevel) : "unverified";

/**
 * WF-011 trending & featured suppliers `/suppliers/featured` (F-DISC-11, D-10; proposed BR-DISC-16 behind
 * FF_FEATURED_SUPPLIERS_HUB, on in staging, B-62). CATL-09: "Featured This Week" (suppliers flagged featured, seed
 * until M5) and "Trending by Inquiries" (inquiries received in the last 30 days and the change against the previous 30;
 * empty until buyers send inquiries). A category link narrows both lists. 404 while the flag is off. The wireframe's
 * "Last 90 Days" period, ratings and response times have no approved data (B-23, B-62) and are not drawn.
 */
export default async function FeaturedSuppliersPage({ searchParams }: Props) {
  const category = one((await searchParams).category);
  const load = await loadHub(category);
  if (load.kind === "not_found") notFound();
  const [viewers, flags] = await Promise.all([loadDiscoveryViewers(), loadHubFlags()]);

  return (
    <SavedItemsProvider viewer={viewers.save}>
      <InquiryProvider viewer={viewers.inquiry} quoteRequestEnabled={flags.quoteRequest}>
        <div
          className="mx-auto flex w-full max-w-[1280px] flex-col gap-8 px-4 py-6 md:px-8 md:py-10"
          data-testid="featured-hub-page"
        >
          <JsonLd
            id="jsonld-breadcrumbs"
            data={{
              "@context": "https://schema.org",
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "Home", item: absoluteUrl("/") },
                {
                  "@type": "ListItem",
                  position: 2,
                  name: "Suppliers",
                  item: absoluteUrl("/suppliers"),
                },
                {
                  "@type": "ListItem",
                  position: 3,
                  name: "Trending & Featured",
                  item: absoluteUrl(PATH),
                },
              ],
            }}
          />
          <Breadcrumbs
            items={[
              { label: "Home", href: "/" },
              { label: "Suppliers", href: "/suppliers" },
              { label: "Trending & Featured" },
            ]}
          />
          <header className="flex flex-col gap-2">
            <h1 className="t-h1 text-ink">
              Trending &amp; Featured Suppliers
              {load.kind === "ok" && load.category ? (
                <span className="t-h3 block text-ink-muted">in {load.category.name}</span>
              ) : null}
            </h1>
            <p className="t-body-lg max-w-3xl text-ink-muted">
              Suppliers buyers are contacting most this month, plus featured picks from Tenzen.
              Every supplier here has passed verification.
            </p>
          </header>

          {load.kind === "error" ? (
            <div data-testid="featured-hub-error">
              <ErrorState
                title="We couldn't load featured suppliers"
                message="Something went wrong on our side. Reload the page in a moment."
                errorRef={load.ref}
                supportHref="/help"
                headingLevel={2}
              />
            </div>
          ) : (
            <>
              {load.invalidCategory ? (
                <div data-testid="featured-hub-invalid-category">
                  <InlineAlert tone="warning" title="That category isn't available">
                    We show suppliers from every category instead.
                  </InlineAlert>
                </div>
              ) : null}
              {load.categories.length ? (
                <nav aria-label="Filter by category" data-testid="featured-hub-categories">
                  <ul className="flex flex-wrap gap-2">
                    <li>
                      <CategoryChip href={PATH} on={!load.category}>
                        All categories
                      </CategoryChip>
                    </li>
                    {load.categories.map((c) => (
                      <li key={c.slug}>
                        <CategoryChip
                          href={`${PATH}?${new URLSearchParams({ category: c.slug }).toString()}`}
                          on={load.category?.slug === c.slug}
                        >
                          {c.name}
                        </CategoryChip>
                      </li>
                    ))}
                  </ul>
                </nav>
              ) : null}
              <Featured hub={load.hub} filtered={!!load.category} />
              <Trending hub={load.hub} filtered={!!load.category} />
            </>
          )}
        </div>
      </InquiryProvider>
    </SavedItemsProvider>
  );
}

function CategoryChip({
  href,
  on,
  children,
}: {
  href: string;
  on: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={`t-small inline-flex min-h-9 items-center rounded-pill border px-3 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:min-h-11 ${
        on
          ? "border-ink bg-ink text-on-night"
          : "border-line bg-surface text-ink hover:bg-neutral-100"
      }`}
    >
      {children}
    </Link>
  );
}

function Featured({ hub, filtered }: { hub: HubDto; filtered: boolean }) {
  return (
    <section
      aria-labelledby="hub-featured"
      className="flex flex-col gap-4"
      data-testid="hub-featured"
    >
      <h2 id="hub-featured" className="t-h2 flex items-center gap-2 text-ink">
        <Sparkles aria-hidden="true" size={22} className="text-brand-orange-ink" />
        Featured This Week
      </h2>
      {hub.featured.length ? (
        <SupplierCardGrid
          items={hub.featured}
          label="Featured suppliers"
          testId="hub-featured-list"
        />
      ) : (
        <div data-testid="hub-featured-empty">
          <EmptyState
            title={
              filtered
                ? "No featured suppliers in this category"
                : "No featured suppliers right now"
            }
            description="Featured picks change regularly. Browse the full directory of verified suppliers meanwhile."
            headingLevel={3}
            action={
              <Button asChild variant="secondary">
                <Link href="/suppliers">Browse All Suppliers</Link>
              </Button>
            }
          />
        </div>
      )}
    </section>
  );
}

function TrendCell({ pct, cur }: { pct: number | null; cur: number }) {
  if (pct === null) {
    return (
      <span className="inline-flex items-center gap-1 text-ink">
        <Sparkles aria-hidden="true" size={16} />
        New
        <span className="sr-only">: no inquiries in the previous 30 days, {cur} now</span>
      </span>
    );
  }
  const Icon = pct > 0 ? TrendingUp : pct < 0 ? TrendingDown : Minus;
  const tone = pct > 0 ? "text-success-strong" : pct < 0 ? "text-error-strong" : "text-ink-muted";
  const sign = pct > 0 ? "+" : "";
  return (
    <span className={`inline-flex items-center gap-1 ${tone}`}>
      <Icon aria-hidden="true" size={16} />
      <span aria-hidden="true">
        {sign}
        {pct}%
      </span>
      <span className="sr-only">
        {pct > 0 ? `up ${pct}%` : pct < 0 ? `down ${Math.abs(pct)}%` : "no change"} on the previous
        30 days
      </span>
    </span>
  );
}

const cell = "px-3 py-3 text-left align-middle";

function Trending({ hub, filtered }: { hub: HubDto; filtered: boolean }) {
  return (
    <section
      aria-labelledby="hub-trending"
      className="flex flex-col gap-4"
      data-testid="hub-trending"
    >
      <div className="flex flex-col gap-1">
        <h2 id="hub-trending" className="t-h2 flex items-center gap-2 text-ink">
          <TrendingUp aria-hidden="true" size={22} className="text-brand-orange-ink" />
          Trending by Inquiries
        </h2>
        <p className="t-body text-ink-muted">Ranked by inquiries received in the last 30 days.</p>
      </div>
      {hub.trending.length ? (
        <div
          role="region"
          aria-label="Trending suppliers"
          tabIndex={0}
          className="relative overflow-x-auto rounded-lg border border-line bg-surface focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
          data-testid="hub-trending-table"
        >
          <table className="w-full min-w-[720px] border-collapse">
            <caption className="sr-only">Suppliers ranked by inquiries in the last 30 days</caption>
            <thead className="bg-surface-raised">
              <tr className="t-label-caps text-ink-muted">
                <th scope="col" className={cell}>
                  Rank
                </th>
                <th scope="col" className={cell}>
                  Supplier
                </th>
                <th scope="col" className={cell}>
                  Category
                </th>
                <th scope="col" className={cell}>
                  Verification
                </th>
                <th scope="col" className={`${cell} text-right`}>
                  Inquiries (30d)
                </th>
                <th scope="col" className={cell}>
                  Trend
                </th>
              </tr>
            </thead>
            <tbody>
              {hub.trending.map((t, i) => (
                <tr
                  key={t.supplier.id}
                  className="t-body border-t border-line text-ink"
                  data-testid="trending-row"
                >
                  <td className={`${cell} t-body-strong`}>{i + 1}</td>
                  <th scope="row" className={`${cell} font-normal`}>
                    <span className="flex flex-col gap-0.5">
                      <Link
                        href={supplierHref(t.supplier)}
                        className="t-body-strong rounded-sm text-ink underline underline-offset-2 hover:decoration-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                      >
                        {t.supplier.name}
                      </Link>
                      <RecordId id={t.supplier.id} className="text-ink-muted" />
                    </span>
                  </th>
                  <td className={cell}>{t.supplier.mainCategories[0]?.name ?? "—"}</td>
                  <td className={cell}>
                    <VerificationBadge level={levelOf(t.supplier.verificationLevel)} />
                  </td>
                  <td className={`${cell} text-right tabular-nums`}>
                    {formatCount(t.inquiries30d)}
                  </td>
                  <td className={cell}>
                    <TrendCell pct={t.trendPercent} cur={t.inquiries30d} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div data-testid="hub-trending-empty">
          <EmptyState
            icon={<TrendingUp size={24} />}
            title={
              filtered ? "No trending suppliers in this category yet" : "No trending suppliers yet"
            }
            description="This list ranks suppliers by the inquiries buyers send them. It fills in as buyers contact suppliers on Tenzen."
            headingLevel={3}
            action={
              <Button asChild variant="secondary">
                <Link href="/suppliers">Find Suppliers</Link>
              </Button>
            }
          />
        </div>
      )}
    </section>
  );
}
