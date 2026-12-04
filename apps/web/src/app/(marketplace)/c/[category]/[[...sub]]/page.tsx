import { getMarketplaceViewer } from "@/components/shell/session";
import { FileText, Search as SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound, permanentRedirect } from "next/navigation";
import { Suspense } from "react";
import { formatMoney, type Currency } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  CardGrid,
  CategoryTile,
  EmptyState,
  ErrorState,
  FacetPanelSkeleton,
  InlineAlert,
  SectionHeader,
  Skeleton,
  formatCount,
} from "@tenzen/ui";
import { categoryHref } from "@/components/discovery/catalog-view";
import {
  CATEGORY_FILTER_PARAMS,
  listingQuery,
  loadCategoryListing,
  loadListingFlags,
  queryString,
  resolveCategory,
  type FacetValue,
  type ProductFacets,
  type SearchParams,
} from "@/components/discovery/category-data";
import { LinkPagination } from "@/components/discovery/link-pagination";
import { CURRENCY_PREFIX } from "@/components/discovery/search-filters";
import {
  FilteredEmpty,
  ProductFilters,
  type FilterGroupSpec,
} from "@/components/discovery/product-filters";
import { ActionProductGrid } from "@/components/discovery/product-card-actions";
import { SavedItemsProvider } from "@/components/discovery/save-actions";
import { loadDiscoveryViewers } from "@/components/discovery/supplier-data";
import { SupplierCardGrid } from "@/components/discovery/supplier-results";
import { InquiryProvider } from "@/components/inquiry";
import { JsonLd } from "@/components/seo/json-ld";
import {
  absoluteUrl,
  listingCanonical,
  listingPage,
  notFoundMetadata,
  publicMetadata,
} from "@/server/seo/metadata";
import { categoryImageUrl } from "@/server/services/catalog/categories";
import { breadcrumbJsonLd } from "@/server/seo/structured-data";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ category: string; sub?: string[] }>;
  searchParams: Promise<SearchParams>;
};

function categoryOgImage(node: { name: string; imageUploadId: string | null }) {
  const url = categoryImageUrl(node.imageUploadId);
  return url ? { url, alt: node.name } : null;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { category, sub } = await params;
  const r = await resolveCategory(category, sub);
  if (r.kind === "error") return { title: "Category", robots: { index: false, follow: true } };
  if (r.kind !== "ok") return notFoundMetadata();
  const raw = listingQuery(await searchParams);
  const c = listingCanonical(r.canonicalPath, raw);
  let page = listingPage(raw);
  const n = r.node.count;
  // SEO-05: a category with no public product is a thin page: `noindex, follow` (and not in the sitemap).
  if (n === 0) c.noindexFollow = true;
  // SEO-04: a page past the last product (empty, or refused by CATL-02 so page 1 is shown) is `noindex, follow` with
  // the bare canonical, not an indexable soft 404 or a duplicate of page 1.
  if (!c.noindexFollow && page > 1) {
    const listing = await loadCategoryListing(r.node.id, queryString(raw));
    if (listing.ok && (listing.invalidFilters || listing.products.items.length === 0)) {
      c.canonicalPath = r.canonicalPath;
      c.noindexFollow = true;
      page = 1;
    }
  }
  return publicMetadata({
    title: r.node.id === r.root.id ? r.node.name : `${r.node.name} · ${r.root.name}`,
    description: `${formatCount(n)} ${n === 1 ? "product" : "products"} in ${r.node.name} from verified Bangladeshi manufacturers and exporters. Compare MOQ, lead time and price, and contact suppliers directly.`,
    ...c,
    page,
    // SEO-06: the category image when it has one (else the site default).
    image: categoryOgImage(r.node),
  });
}

function options(values: readonly FacetValue[]) {
  return values.map((v) => ({ value: v.value, label: v.label ?? v.value, count: v.count }));
}

/** Facet groups (spec 04 §2 filters; the category itself is the path, its children are the tiles above). */
function filterGroups(f: ProductFacets, currency: string): FilterGroupSpec[] {
  const box = (
    id: string,
    param: string,
    label: string,
    values: FacetValue[],
    defaultOpen = false,
  ) =>
    values.length
      ? [
          {
            kind: "checkbox" as const,
            id,
            param,
            label,
            options: options(values),
            selected: [],
            defaultOpen,
          },
        ]
      : [];
  const cur = currency as Currency;
  const lo = f.priceRange.min
    ? formatMoney({ amountMinor: BigInt(f.priceRange.min.amountMinor), currency: cur })
    : null;
  const hi = f.priceRange.max
    ? formatMoney({ amountMinor: BigInt(f.priceRange.max.amountMinor), currency: cur })
    : null;
  return [
    ...box("verification", "verification", "Verified supplier", f.verification, true),
    ...box("supplierType", "supplierType", "Supplier type", f.supplierType),
    ...box("division", "division", "Supplier location", f.division),
    ...box("district", "district", "District", f.district),
    {
      kind: "range",
      id: "moq",
      label: "MOQ",
      noun: "MOQ",
      min: null,
      max: null,
      decimals: 0,
      minParam: "moqMin",
      maxParam: "moqMax",
      scale: 1,
    },
    {
      kind: "range",
      id: "price",
      label: `Price (${currency})`,
      noun: "price",
      min: null,
      max: null,
      decimals: 2,
      prefix: CURRENCY_PREFIX[currency] ?? currency,
      ...(lo && hi ? { hint: `Prices here range from ${lo} to ${hi}.` } : {}),
      minParam: "priceMin",
      maxParam: "priceMax",
      scale: 100,
    },
    ...box("availability", "availability", "Availability", f.availability),
    ...box("exportMarkets", "exportMarkets", "Export markets", f.exportMarkets),
    ...box("certifications", "certifications", "Certifications", f.certifications),
    ...(f.leadTime.length
      ? [
          {
            kind: "radio" as const,
            id: "leadTimeMax",
            param: "leadTimeMax",
            label: "Lead time",
            options: options(f.leadTime),
            selected: null,
          },
        ]
      : []),
    ...box("incoterms", "incoterms", "Incoterms", f.incoterms),
  ];
}

function chipLabels(f: ProductFacets, q: Record<string, string | string[]>, currency: string) {
  const out: Record<string, string> = {};
  const put = (param: string, values: FacetValue[]) => {
    for (const v of values) out[`${param}=${v.value}`] = v.label ?? v.value;
  };
  put("verification", f.verification);
  put("supplierType", f.supplierType);
  put("division", f.division);
  put("district", f.district);
  put("availability", f.availability);
  put("exportMarkets", f.exportMarkets);
  put("certifications", f.certifications);
  put("leadTimeMax", f.leadTime);
  put("incoterms", f.incoterms);
  const num = (k: string) => (typeof q[k] === "string" && /^\d+$/.test(q[k]) ? Number(q[k]) : null);
  const money = (v: number | null) =>
    v === null ? null : formatMoney({ amountMinor: BigInt(v), currency: currency as Currency });
  const range = (label: string, a: string | null, b: string | null) =>
    a && b
      ? `${label}: ${a} – ${b}`
      : a
        ? `${label}: from ${a}`
        : b
          ? `${label}: up to ${b}`
          : label;
  out.price = range("Price", money(num("priceMin")), money(num("priceMax")));
  const moqMin = num("moqMin");
  const moqMax = num("moqMax");
  out.moq = range(
    "MOQ",
    moqMin === null ? null : formatCount(moqMin),
    moqMax === null ? null : formatCount(moqMax),
  );
  return out;
}

/**
 * WF-002 category landing `/c/:category/:sub?` (F-DISC-02). Category header with live counts, sub-category tiles with
 * their public product counts (CAT-02), URL-state filters and sort over CATL-02 with facet counts, numbered pages and
 * the category's top suppliers (CATL-05). Hidden, archived or unknown categories are a 404 (scope C8, BR-CAT-06
 * off-behaviour); a category reached by a non-canonical path redirects. "Post RFQ in …" shows for callers who may post
 * an RFQ (M3 D4). Supplier metrics show "—" while FF_SUPPLIER_METRICS is off (B-23).
 */
export default async function CategoryPage({ params, searchParams }: Props) {
  const { category, sub } = await params;
  const r = await resolveCategory(category, sub);
  if (r.kind === "not_found") notFound();
  if (r.kind === "error") {
    // Over the public-read budget or a service failure: the page's own error state (M-2), like the listing below.
    return (
      <div
        className="mx-auto flex w-full max-w-[1280px] flex-col gap-8 px-4 py-6 md:px-8 md:py-10"
        data-testid="category-error"
      >
        <ErrorState
          title="We couldn't load this category"
          message="Something went wrong on our side, or too many pages were opened at once. Reload the page in a moment."
          errorRef={r.ref}
          supportHref="/help"
          headingLevel={1}
        />
      </div>
    );
  }
  const raw = listingQuery(await searchParams);
  if (r.kind === "redirect") {
    const q = queryString(raw);
    permanentRedirect(q ? `${r.to}?${q}` : r.to);
  }
  const { root, node, canonicalPath } = r;
  const qs = queryString(raw);
  // UX-4: the same card actions as /search and home: save heart (SAVE-01..03) and the INQ-01 inquiry modal.
  const [rawFlags, viewers, chrome] = await Promise.all([
    loadListingFlags(),
    loadDiscoveryViewers(),
    getMarketplaceViewer(),
  ]);
  // "Post RFQ" needs a caller who may post one (visitors, buyers with buyer.rfqs.write; M3 D4). No release switch
  // since T5-00 (M5 D1).
  const flags = { ...rawFlags, rfq: chrome.postRfq };
  const crumbs = [
    { label: "Home", href: "/" },
    ...node.path.map((p, i) =>
      i === node.path.length - 1
        ? { label: p.name }
        : { label: p.name, href: categoryHref(node.path.slice(0, i + 1)) },
    ),
  ];
  const rfqHref = `/rfq/new?${new URLSearchParams({ category: node.slug }).toString()}`;
  const browseHref = `/search?${new URLSearchParams({ type: "products", category: node.slug }).toString()}`;
  const children = node.children;

  return (
    <SavedItemsProvider viewer={viewers.save}>
      <InquiryProvider viewer={viewers.inquiry} quoteRequestEnabled={flags.quoteRequest}>
        <div
          className="mx-auto flex w-full max-w-[1280px] flex-col gap-8 px-4 py-6 md:px-8 md:py-10"
          data-testid="category-page"
          data-category={node.slug}
        >
          <JsonLd
            id="jsonld-breadcrumbs"
            data={breadcrumbJsonLd([
              { name: "Home", url: absoluteUrl("/") },
              ...node.path.map((p, i) => ({
                name: p.name,
                url: absoluteUrl(categoryHref(node.path.slice(0, i + 1))),
              })),
            ])}
          />
          <Breadcrumbs items={crumbs} />

          <header
            className="flex flex-col gap-4 rounded-xl bg-slate-teal-100 p-4 md:flex-row md:items-end md:justify-between md:p-8"
            data-testid="category-header"
          >
            <div className="flex min-w-0 flex-col gap-2">
              <h1 className="t-h1 text-ink [overflow-wrap:anywhere]">{node.name}</h1>
              <p className="t-body-lg max-w-2xl text-ink">
                {node.id === root.id
                  ? `${node.name} from verified manufacturers and exporters in Bangladesh.`
                  : `${node.name} in ${root.name}, from verified manufacturers and exporters in Bangladesh.`}
              </p>
              <dl
                className="t-body flex flex-wrap gap-x-6 gap-y-1 text-ink"
                data-testid="category-stats"
              >
                <div className="flex gap-1">
                  <dt className="sr-only">Products</dt>
                  <dd>
                    <strong>{formatCount(node.count)}</strong>{" "}
                    {node.count === 1 ? "product" : "products"}
                  </dd>
                </div>
                <Suspense fallback={<Skeleton className="h-5 w-40" />}>
                  <SupplierStat nodeId={node.id} qs={qs} />
                </Suspense>
              </dl>
            </div>
            <div className="flex flex-col gap-2 md:flex-row">
              {flags.rfq ? (
                <Button asChild variant="primary">
                  <Link href={rfqHref} data-testid="category-post-rfq">
                    <FileText aria-hidden="true" size={16} />
                    Post RFQ in {node.name}
                  </Link>
                </Button>
              ) : null}
              <Button asChild variant="secondary">
                <Link href={browseHref} data-testid="category-browse-all">
                  <SearchIcon aria-hidden="true" size={16} />
                  Browse All Products
                </Link>
              </Button>
            </div>
          </header>

          {children.length ? (
            <section
              aria-labelledby="category-subs"
              className="flex flex-col gap-3"
              data-testid="category-subcategories"
            >
              <h2 id="category-subs" className="t-h3 text-ink">
                Sub-categories
              </h2>
              <CardGrid kind="categories" label={`${node.name} sub-categories`}>
                {children.map((c) => (
                  <CategoryTile
                    key={c.id}
                    variant="compact"
                    name={c.name}
                    href={categoryHref(c.path)}
                    productCount={c.count}
                  />
                ))}
              </CardGrid>
            </section>
          ) : null}

          <section
            aria-labelledby="category-products"
            className="flex flex-col gap-4"
            data-testid="category-products"
          >
            <h2 id="category-products" className="t-h2 text-ink">
              Products in {node.name}
            </h2>
            <Suspense fallback={<ListingSkeleton />}>
              <ProductsBody
                nodeId={node.id}
                qs={qs}
                path={canonicalPath}
                raw={raw}
                categoryName={node.name}
                browseHref={browseHref}
                rfq={flags.rfq ? rfqHref : null}
                metrics={flags.metrics}
              />
            </Suspense>
          </section>

          <Suspense fallback={null}>
            <SuppliersRail nodeId={node.id} qs={qs} name={node.name} slug={node.slug} />
          </Suspense>
        </div>
      </InquiryProvider>
    </SavedItemsProvider>
  );
}

function Listing({
  listing,
  path,
  raw,
  categoryName,
  browseHref,
  rfq,
  metrics,
}: {
  listing: Extract<Awaited<ReturnType<typeof loadCategoryListing>>, { ok: true }>;
  path: string;
  raw: Record<string, string | string[]>;
  categoryName: string;
  browseHref: string;
  rfq: string | null;
  metrics: boolean;
}) {
  const { products, query, invalidFilters } = listing;
  const currency = query.currency ?? products.items[0]?.displayPrice.currency ?? "USD";
  const facets = products.facets;
  const hasFilters = CATEGORY_FILTER_PARAMS.some((k) => raw[k] !== undefined);
  const sortOptions = [
    { value: "newest", label: "Newest" },
    { value: "price_asc", label: "Price: low to high" },
    { value: "price_desc", label: "Price: high to low" },
    { value: "moq_asc", label: "MOQ: low to high" },
    ...(metrics ? [{ value: "response_rate_desc", label: "Supplier response rate" }] : []),
  ];
  const sort = query.sort && query.sort !== "relevance" ? query.sort : "newest";
  const qs = queryString(raw);
  const pastEnd = products.items.length === 0 && products.total > 0;

  const results =
    products.total === 0 && !hasFilters ? (
      <div data-testid="category-empty">
        <EmptyState
          icon={<SearchIcon size={24} />}
          title={`No products in ${categoryName} yet`}
          description="Verified suppliers haven't listed products here yet. Browse other categories or check back soon."
          headingLevel={3}
          action={
            rfq ? (
              <Button asChild variant="primary">
                <Link href={rfq}>Post an RFQ</Link>
              </Button>
            ) : (
              <Button asChild variant="secondary">
                <Link href="/#categories">Browse Categories</Link>
              </Button>
            )
          }
        />
      </div>
    ) : products.total === 0 ? (
      <FilteredEmpty
        params={CATEGORY_FILTER_PARAMS}
        suggestions={(products.suggestions?.categories ?? []).map((c) => ({
          label: c.name,
          href: `/c/${c.slug}`,
        }))}
        {...(rfq
          ? {
              alternative: (
                <Button asChild variant="secondary">
                  <Link href={rfq}>Post an RFQ</Link>
                </Button>
              ),
            }
          : {})}
      />
    ) : pastEnd ? (
      <div data-testid="category-past-end">
        <EmptyState
          title="This page is past the last result"
          description={`There are ${formatCount(products.total)} products in ${categoryName}.`}
          headingLevel={3}
          action={
            <Button asChild variant="secondary">
              <Link href={path}>Go to the First Page</Link>
            </Button>
          }
        />
      </div>
    ) : (
      <div className="flex flex-col gap-6">
        <ActionProductGrid items={products.items} label={`Products in ${categoryName}`} />
        <LinkPagination
          path={path}
          query={qs}
          page={products.page}
          pageCount={products.totalPages}
          label={`${categoryName} result pages`}
        />
        <p className="t-body text-ink-muted">
          Looking for more?{" "}
          <Link
            href={browseHref}
            className="rounded-sm text-brand-orange-ink underline underline-offset-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
          >
            Search all {categoryName} products
          </Link>
        </p>
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      {invalidFilters ? (
        <div data-testid="category-invalid-filters">
          <InlineAlert tone="warning" title="Some filters in this link aren't available">
            We show {categoryName} without them.{" "}
            <Link href={path} className="underline underline-offset-2">
              Clear the link
            </Link>
          </InlineAlert>
        </div>
      ) : null}
      {facets ? (
        <ProductFilters
          groups={filterGroups(facets, currency)}
          chipLabels={chipLabels(facets, raw, currency)}
          sortOptions={sortOptions}
          sort={sort}
          defaultSort="newest"
          total={products.total}
          page={products.page}
          pageSize={products.pageSize}
        >
          {results}
        </ProductFilters>
      ) : (
        results
      )}
    </div>
  );
}

async function SupplierStat({ nodeId, qs }: { nodeId: string; qs: string }) {
  const listing = await loadCategoryListing(nodeId, qs);
  if (!listing.ok || !listing.suppliers) return null;
  const n = listing.suppliers.total;
  return (
    <div className="flex gap-1">
      <dt className="sr-only">Verified suppliers</dt>
      <dd>
        <strong>{formatCount(n)}</strong> {n === 1 ? "verified supplier" : "verified suppliers"}
      </dd>
    </div>
  );
}

function ListingSkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-6 md:grid-cols-[240px_minmax(0,1fr)] lg:grid-cols-[280px_minmax(0,1fr)]"
      data-testid="category-loading"
    >
      <div className="hidden md:block">
        <FacetPanelSkeleton />
      </div>
      <CardGrid kind="products" label="Products" loading loadingCount={8} />
    </div>
  );
}

async function SuppliersRail({
  nodeId,
  qs,
  name,
  slug,
}: {
  nodeId: string;
  qs: string;
  name: string;
  slug: string;
}) {
  const listing = await loadCategoryListing(nodeId, qs);
  if (!listing.ok || !listing.suppliers || listing.suppliers.items.length === 0) return null;
  return (
    <section
      aria-labelledby="category-suppliers"
      className="flex flex-col gap-4"
      data-testid="category-suppliers"
    >
      <SectionHeader
        id="category-suppliers"
        title={`Top suppliers in ${name}`}
        action={{
          label: "View All Suppliers",
          href: `/suppliers?category=${encodeURIComponent(slug)}`,
        }}
      />
      <SupplierCardGrid
        items={listing.suppliers.items}
        label={`Suppliers in ${name}`}
        testId="category-supplier-cards"
      />
    </section>
  );
}

async function ProductsBody({
  nodeId,
  qs,
  ...rest
}: { nodeId: string; qs: string } & Omit<Parameters<typeof Listing>[0], "listing">) {
  const listing = await loadCategoryListing(nodeId, qs);
  if (!listing.ok) {
    return (
      <div data-testid="category-error">
        <ErrorState
          title="We couldn't load these products"
          message="Something went wrong on our side. Reload the page in a moment."
          errorRef={listing.ref}
          supportHref="/help"
          headingLevel={3}
        />
      </div>
    );
  }
  return <Listing listing={listing} {...rest} />;
}
