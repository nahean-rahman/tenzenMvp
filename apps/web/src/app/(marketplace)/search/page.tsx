import { getMarketplaceViewer } from "@/components/shell/session";
import { getCurrentUser } from "@/server/guards";
import { FileText } from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { Suspense } from "react";
import {
  Breadcrumbs,
  Button,
  CardGrid,
  EmptyState,
  FacetPanelSkeleton,
  InlineAlert,
  NoResultsState,
  Skeleton,
  formatCount,
  pageHref,
} from "@tenzen/ui";
import { findPublicCategory } from "@/server/services/catalog/categories";
import { publicMetadata } from "@/server/seo/metadata";
import {
  loadCatalogContext,
  queryString,
  type SearchParams,
} from "@/components/discovery/category-data";
import { LinkPagination } from "@/components/discovery/link-pagination";
import {
  InquiryProvider,
  inquiryViewerOf,
  orderViewerOf,
  type ActionViewer,
} from "@/components/inquiry";
import { FilteredEmpty, ProductFilters } from "@/components/discovery/product-filters";
import { SavedItemsProvider } from "@/components/discovery/save-actions";
import { SaveSearchButton } from "@/components/discovery/save-search";
import { GuestRecentlyViewed } from "@/components/discovery/guest-recently-viewed";
import {
  PRODUCT_SEARCH_FILTERS,
  Q_MAX,
  SUPPLIER_SEARCH_FILTERS,
  loadRecentlyViewed,
  loadSearch,
  loadSearchFlags,
  loadSearchViewer,
  rawQ,
  searchCanonicalPath,
  searchQuery,
  searchType,
  searchView,
  type SearchLoad,
  type SearchType,
  type SearchView,
} from "@/components/discovery/search-data";
import {
  chipLabelsFor,
  productFilterGroups,
  productSorts,
  storedSearchQuery,
  supplierFilterGroups,
  supplierSorts,
} from "@/components/discovery/search-filters";
import {
  ProductResults,
  RecentlyViewedStrip,
  RetryError,
  SearchViewToggle,
  SupplierResults,
} from "@/components/discovery/search-results";

type SearchPageFlags = Awaited<ReturnType<typeof loadSearchFlags>> & {
  /** "Post an RFQ": the caller may post one (M3 D4). */
  rfq: boolean;
  orderViewer: ActionViewer | null;
};

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<SearchParams> };

const NOUN: Record<SearchType, string> = { products: "products", suppliers: "suppliers" };

/** ADR-007 §4: `/search` is always `noindex, follow`; canonical `/search?q=<normalised q>&type=<type>`. */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const sp = await searchParams;
  const type = searchType(sp);
  const q = rawQ(sp).slice(0, Q_MAX);
  return publicMetadata({
    title: q
      ? `${type === "suppliers" ? "Suppliers" : "Products"} matching “${q}”`
      : type === "suppliers"
        ? "Search suppliers"
        : "Search products",
    description: q
      ? `${type === "suppliers" ? "Verified Bangladeshi suppliers" : "Products from verified Bangladeshi suppliers"} matching “${q}”. Filter by verification, location, MOQ, price and certifications.`
      : "Search products and verified suppliers from Bangladesh. Filter by verification, location, MOQ, price, lead time and certifications.",
    canonicalPath: searchCanonicalPath(q, type),
    noindexFollow: true,
  });
}

/** Selected `category` filter as shown (public categories only; anything else was rejected by the search). */
async function selectedCategory(raw: Record<string, string | string[]>) {
  const key = typeof raw.category === "string" ? raw.category : null;
  if (!key) return null;
  try {
    const { deps } = await loadCatalogContext();
    const c = findPublicCategory(deps.tree, key);
    return c ? { slug: c.slug, name: c.name, path: c.path } : null;
  } catch {
    // Over the public-read budget (or the tree failed): the results area shows the error state with its reference.
    return null;
  }
}

/**
 * WF-003 (grid) / WF-004 (list) search results `/search?q=&type=&view=` (F-DISC-03/04), and the target of the WF-113
 * overlay's "See all N results". Server-rendered from CATL-02 (products) or CATL-05 (suppliers) in-process (ADR-007),
 * so only public records appear (BR-DISC-05: no suspended, unverified or hidden-category items). Filters, sort, view
 * and page live in the URL; facets carry disjunctive counts. Save hearts (SAVE-01..03), Save This Search (SAVE-05,
 * FF_SAVED_SEARCHES) and the recently viewed strip (RECV-01) for buyers, or from browser storage for guests (CATL-12,
 * FF_GUEST_RECENTLY_VIEWED, BR-DISC-19); "Post an RFQ" and "Request order" are
 * unconditional since the M3 / M4 release switches were removed (T5-00, M5 D1).
 */
export default async function SearchPage({ searchParams }: Props) {
  const sp = await searchParams;
  const type = searchType(sp);
  const view = searchView(sp);
  const typed = rawQ(sp);
  const q = typed.slice(0, Q_MAX);
  const raw = searchQuery(sp, type);
  const qs = queryString(raw);
  // Page links keep the URL as the visitor has it (view, type and filters, in their order), minus one-shot params.
  const urlQs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (v === undefined || ["page", "resume", "save"].includes(k)) continue;
    for (const item of Array.isArray(v) ? v : [v]) urlQs.append(k, item);
  }
  const [rawFlags, viewer, category, session, chrome] = await Promise.all([
    loadSearchFlags(),
    loadSearchViewer(),
    selectedCategory(raw),
    getCurrentUser(),
    getMarketplaceViewer(),
  ]);
  // "Post an RFQ" entry points need a caller who may post one: visitors (sign-in prompt) and buyers with
  // buyer.rfqs.write (M3 D4: no button that ends in a denial). No release switch since T5-00 (M5 D1).
  const flags: SearchPageFlags = {
    ...rawFlags,
    rfq: chrome.postRfq,
    // ORD-01 "Request order" on the cards (CTO D6): who may use it (unconditional since T5-00, M5 D1).
    orderViewer: orderViewerOf(session),
  };
  const tabHref = (t: SearchType, withCategory = true) =>
    searchHref(t, {
      ...(q ? { q } : {}),
      ...(category && withCategory ? { category: category.slug } : {}),
    });
  const crumbs = [
    { label: "Home", href: "/" },
    category
      ? { label: type === "suppliers" ? "Suppliers" : "Products", href: tabHref(type, false) }
      : { label: type === "suppliers" ? "Suppliers" : "Products" },
    ...(category ? [{ label: category.name }] : []),
  ];

  return (
    <SavedItemsProvider viewer={viewer}>
      <InquiryProvider viewer={inquiryViewerOf(session)}>
        <div
          className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 md:px-8 md:py-8"
          data-testid="search-page"
          data-type={type}
          data-view={type === "products" ? view : undefined}
        >
          <Breadcrumbs items={crumbs} />
          <header className="flex flex-col gap-4" data-testid="search-header">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div className="flex min-w-0 flex-col gap-1">
                <h1 className="t-h1 text-ink [overflow-wrap:anywhere]">Sourcing Discovery</h1>
                {/*
                 * PERF B1: reserve the streamed subline's height so its arrival does not push the results down
                 * (CLS). With a synonym note ("Including results for …") the subline is three lines of body-lg at
                 * 375 and two from md (PERF re-check: 72 px vs 48 px reserved), so reserve that.
                 */}
                <div className="min-h-18 md:min-h-12" data-testid="search-subline-slot">
                  <Suspense fallback={<Skeleton className="h-6 w-72 max-w-full" />}>
                    <Subline type={type} qs={qs} q={q} />
                  </Suspense>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {flags.savedSearches ? (
                  <Suspense fallback={null}>
                    <SaveSearch type={type} qs={qs} q={q} categoryName={category?.name ?? null} />
                  </Suspense>
                ) : null}
                {type === "products" ? <SearchViewToggle view={view} /> : null}
              </div>
            </div>
            <nav aria-label="Search in" data-testid="search-type-tabs">
              <ul className="flex gap-6 border-b border-line">
                {(["products", "suppliers"] as const).map((t) => (
                  <li key={t}>
                    <Link
                      href={tabHref(t)}
                      aria-current={t === type ? "page" : undefined}
                      className={
                        "t-body-strong -mb-px inline-flex min-h-11 items-center border-b-2 px-1 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent " +
                        (t === type
                          ? "border-brand-orange text-ink"
                          : "border-transparent text-ink-muted hover:text-ink")
                      }
                    >
                      {t === "products" ? "Products" : "Suppliers"}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </header>

          {typed.length > Q_MAX ? (
            <div data-testid="search-q-too-long">
              <InlineAlert tone="warning" title="Your search was shortened">
                Search words are limited to {Q_MAX} characters, so we searched for the first {Q_MAX}
                .
              </InlineAlert>
            </div>
          ) : null}

          <section aria-labelledby="search-results-heading" className="flex flex-col gap-4">
            <h2 id="search-results-heading" className="sr-only">
              {type === "suppliers" ? "Supplier results" : "Product results"}
            </h2>
            <Suspense fallback={<ResultsSkeleton type={type} view={view} />}>
              <Results
                type={type}
                view={view}
                qs={qs}
                q={q}
                raw={raw}
                urlQs={urlQs.toString()}
                category={category}
                flags={flags}
              />
            </Suspense>
          </section>

          {flags.rfq ? (
            <aside
              aria-labelledby="search-rfq"
              className="flex flex-col gap-3 rounded-xl bg-slate-teal-100 p-4 md:flex-row md:items-center md:justify-between md:p-6"
              data-testid="search-post-rfq"
            >
              <div className="flex flex-col gap-1">
                <h2 id="search-rfq" className="t-h3 text-ink">
                  Post an RFQ
                </h2>
                <p className="t-body text-ink">
                  Not finding the right supplier? Post an RFQ and let verified suppliers come to
                  you.
                </p>
              </div>
              <Button asChild variant="secondary">
                <Link href={q ? `/rfq/new?${new URLSearchParams({ q }).toString()}` : "/rfq/new"}>
                  <FileText aria-hidden="true" size={16} />
                  Post RFQ
                </Link>
              </Button>
            </aside>
          ) : null}

          {viewer.canSave ? (
            <Suspense fallback={null}>
              <Recent currency={typeof raw.currency === "string" ? raw.currency : undefined} />
            </Suspense>
          ) : !viewer.signedIn && flags.guestRecent ? (
            // BR-DISC-19 (approved D-31, B-63): guests see the strip from this browser's history (CATL-12 cards).
            <GuestRecentlyViewed currency={typeof raw.currency === "string" ? raw.currency : undefined} />
          ) : null}
        </div>
      </InquiryProvider>
    </SavedItemsProvider>
  );
}

async function Subline({ type, qs, q }: { type: SearchType; qs: string; q: string }) {
  const load = await loadSearch(type, qs);
  if (!load.ok) return null;
  const n = load.result.total;
  const what =
    type === "suppliers"
      ? `${formatCount(n)} verified ${n === 1 ? "supplier" : "suppliers"}`
      : `${formatCount(n)} ${n === 1 ? "product" : "products"} from verified suppliers`;
  const synonyms = load.result.query.synonymsApplied;
  return (
    <div className="flex flex-col gap-1" data-testid="search-subline">
      <p className="t-body-lg text-ink">
        {q ? (
          <>
            {what} {n === 1 ? "matches" : "match"} “<strong className="font-semibold">{q}</strong>”.
          </>
        ) : (
          <>{what} on Tenzen.</>
        )}
      </p>
      {synonyms.length ? (
        <p className="t-body text-ink-muted" data-testid="search-synonyms">
          Including results for {synonyms.map((s) => `“${s}”`).join(", ")}.
        </p>
      ) : null}
    </div>
  );
}

async function SaveSearch({
  type,
  qs,
  q,
  categoryName,
}: {
  type: SearchType;
  qs: string;
  q: string;
  categoryName: string | null;
}) {
  const load = await loadSearch(type, qs);
  if (!load.ok) return null;
  const stored = storedSearchQuery(type, load.query);
  // Price bounds are in the display currency: store it with them so the search replays the same way.
  if (
    load.type === "products" &&
    (stored.priceMin !== undefined || stored.priceMax !== undefined) &&
    !stored.currency
  ) {
    const range = load.result.facets?.priceRange;
    const c = (range?.min ?? range?.max)?.currency ?? load.result.items[0]?.displayPrice.currency;
    if (c === "USD" || c === "BDT") stored.currency = c;
  }
  const name = (
    q ||
    categoryName ||
    (type === "suppliers" ? "All suppliers" : "All products")
  ).slice(0, 80);
  return <SaveSearchButton query={stored} defaultName={name} />;
}

async function Recent({ currency }: { currency: string | undefined }) {
  const items = await loadRecentlyViewed(currency);
  if (!items?.length) return null;
  return <RecentlyViewedStrip items={items.map((i) => i.product)} />;
}

function ResultsSkeleton({ type, view }: { type: SearchType; view: SearchView }) {
  return (
    <div
      className="grid grid-cols-1 gap-6 md:grid-cols-[240px_minmax(0,1fr)] lg:grid-cols-[280px_minmax(0,1fr)]"
      data-testid="search-loading"
    >
      <div className="hidden md:block">
        <FacetPanelSkeleton />
      </div>
      <CardGrid
        kind={type === "suppliers" ? "suppliers" : view === "list" ? "product-list" : "products"}
        label={type === "suppliers" ? "Suppliers" : "Products"}
        loading
        loadingCount={type === "suppliers" ? 4 : 8}
      />
    </div>
  );
}

/** `/search?q=…&type=…&category=…` (q first, as the canonical). */
function searchHref(type: SearchType, extra: { q?: string; category?: string }) {
  const p = new URLSearchParams();
  if (extra.q) p.set("q", extra.q);
  p.set("type", type);
  if (extra.category) p.set("category", extra.category);
  return `/search?${p.toString()}`;
}

async function Results({
  type,
  view,
  qs,
  q,
  raw,
  urlQs,
  category,
  flags,
}: {
  type: SearchType;
  view: SearchView;
  qs: string;
  q: string;
  raw: Record<string, string | string[]>;
  urlQs: string;
  category: { slug: string; name: string } | null;
  flags: SearchPageFlags;
}) {
  const load = await loadSearch(type, qs);
  if (!load.ok) {
    return (
      <RetryError
        errorRef={load.ref}
        title={type === "suppliers" ? "We couldn't load suppliers" : "We couldn't load products"}
      />
    );
  }
  return (
    <ResultsBody
      load={load}
      type={type}
      view={view}
      q={q}
      raw={raw}
      urlQs={urlQs}
      category={category}
      flags={flags}
    />
  );
}

function ResultsBody({
  load,
  type,
  view,
  q,
  raw,
  urlQs,
  category,
  flags,
}: {
  load: Extract<SearchLoad, { ok: true }>;
  type: SearchType;
  view: SearchView;
  q: string;
  raw: Record<string, string | string[]>;
  urlQs: string;
  category: { slug: string; name: string } | null;
  flags: SearchPageFlags;
}) {
  const { result, invalid } = load;
  const noun = NOUN[type];
  const filterParams: readonly string[] =
    type === "products" ? PRODUCT_SEARCH_FILTERS : SUPPLIER_SEARCH_FILTERS;
  const hasFilters = filterParams.some((k) => raw[k] !== undefined);
  const path = "/search";
  const qsForPages = urlQs;
  const pastEnd = result.items.length === 0 && result.total > 0;
  const currency =
    load.type === "products"
      ? (load.query.currency ??
        load.result.items[0]?.displayPrice.currency ??
        load.result.facets?.priceRange.min?.currency ??
        "USD")
      : null;
  const listLabel = q
    ? `${type === "suppliers" ? "Suppliers" : "Products"} matching ${q}`
    : type === "suppliers"
      ? "Suppliers"
      : "Products";

  const suggestions = [
    ...(result.suggestions?.spellings ?? []).map((s) => ({
      label: s,
      href: searchHref(type, { q: s }),
    })),
    ...(result.suggestions?.categories ?? []).map((c) => ({
      label: c.name,
      href: searchHref(type, { category: c.slug }),
    })),
  ];
  const rfqAlternative = flags.rfq ? (
    <Button asChild variant="secondary">
      <Link href="/rfq/new">Post an RFQ</Link>
    </Button>
  ) : null;

  const results =
    result.total === 0 && hasFilters ? (
      <div data-testid="search-empty">
        <FilteredEmpty
          params={filterParams}
          suggestions={suggestions}
          noun={noun}
          {...(q ? { query: q } : {})}
          {...(rfqAlternative ? { alternative: rfqAlternative } : {})}
        />
      </div>
    ) : result.total === 0 ? (
      <div data-testid="search-empty">
        <NoResultsState
          {...(q ? { query: q } : {})}
          noun={noun}
          suggestions={suggestions}
          headingLevel={3}
          alternative={
            rfqAlternative ?? (
              <Button asChild variant="outline">
                <a href={searchHref(type, {})}>
                  Browse All {type === "suppliers" ? "Suppliers" : "Products"}
                </a>
              </Button>
            )
          }
        />
      </div>
    ) : pastEnd ? (
      <div data-testid="search-past-end">
        <EmptyState
          title="This page is past the last result"
          description={`There are ${formatCount(result.total)} ${noun} for this search.`}
          headingLevel={3}
          action={
            <Button asChild variant="secondary">
              <Link href={pageHref(path, qsForPages, 1)}>Go to the First Page</Link>
            </Button>
          }
        />
      </div>
    ) : (
      <div className="flex flex-col gap-6">
        {load.type === "products" ? (
          <ProductResults
            items={load.result.items}
            view={view}
            label={listLabel}
            orderViewer={flags.orderViewer}
          />
        ) : (
          <SupplierResults items={load.result.items} label={listLabel} />
        )}
        <LinkPagination
          path={path}
          query={qsForPages}
          page={result.page}
          pageCount={result.totalPages}
          label="Search result pages"
        />
      </div>
    );

  const groups =
    load.type === "products"
      ? load.result.facets
        ? productFilterGroups(load.result.facets, category, currency ?? "USD")
        : null
      : load.result.facets
        ? supplierFilterGroups(load.result.facets, category)
        : null;
  const sorts =
    type === "products" ? productSorts(!!q, flags.metrics) : supplierSorts(flags.metrics);
  const defaultSort = type === "products" ? (q ? "relevance" : "newest") : "best_match";
  const asked = load.query.sort;
  const sort = asked && sorts.some((s) => s.value === asked) ? asked : defaultSort;

  return (
    <div className="flex flex-col gap-4">
      {invalid ? (
        <div data-testid="search-invalid-filters">
          <InlineAlert tone="warning" title="Some filters in this link aren't available">
            We show the results without them.{" "}
            <Link href={searchHref(type, q ? { q } : {})} className="underline underline-offset-2">
              Clear the link
            </Link>
          </InlineAlert>
        </div>
      ) : null}
      {groups ? (
        <ProductFilters
          groups={groups}
          chipLabels={chipLabelsFor(
            (result.facets ?? {}) as Record<string, unknown>,
            raw,
            category,
            currency,
          )}
          sortOptions={sorts}
          sort={sort}
          defaultSort={defaultSort}
          total={result.total}
          page={result.page}
          pageSize={result.pageSize}
          noun={noun}
        >
          {results}
        </ProductFilters>
      ) : (
        results
      )}
    </div>
  );
}
