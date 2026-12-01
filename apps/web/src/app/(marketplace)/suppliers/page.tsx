import { Search as SearchIcon, TrendingUp } from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { Suspense } from "react";
import {
  Breadcrumbs,
  Button,
  CardGrid,
  EmptyState,
  ErrorState,
  FacetPanelSkeleton,
  FormField,
  InlineAlert,
  Input,
  formatCount,
} from "@tenzen/ui";
import { JsonLd } from "@/components/seo/json-ld";
import { LinkPagination } from "@/components/discovery/link-pagination";
import {
  FilteredEmpty,
  ProductFilters,
  type FilterGroupSpec,
} from "@/components/discovery/product-filters";
import { SavedItemsProvider } from "@/components/discovery/save-actions";
import {
  DIRECTORY_PAGE_SIZE,
  SUPPLIER_FILTER_PARAMS,
  directoryQuery,
  loadDirectory,
  loadDiscoveryViewers,
  loadSupplierFlags,
  queryString,
  type DirectoryLoad,
  type SupplierCategoryFacet,
  type SupplierFacetValue,
} from "@/components/discovery/supplier-data";
import { SupplierCardGrid, SupplierTable } from "@/components/discovery/supplier-results";
import { SupplierViewToggle } from "@/components/discovery/supplier-view-toggle";
import type { SearchParams } from "@/components/discovery/category-data";
import { InquiryProvider } from "@/components/inquiry";
import { absoluteUrl, listingCanonical, listingPage, publicMetadata } from "@/server/seo/metadata";
import { breadcrumbJsonLd } from "@/server/seo/structured-data";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<SearchParams> };

const PATH = "/suppliers";

/**
 * ADR-007 §4: `/suppliers` (plus `?page=N`, N > 1, with its own title, SEO-09) is canonical; any other parameter is
 * `noindex, follow` (listingCanonical, SEO-12). A page past the last supplier is `noindex, follow` with the bare
 * canonical (SEO-04), so it is not an indexable soft 404.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const raw = directoryQuery(await searchParams);
  const c = listingCanonical(PATH, raw);
  let page = listingPage(raw);
  if (!c.noindexFollow && page > 1) {
    const load = await loadDirectory(queryString(raw));
    // Empty, or refused by CATL-05 so page 1 is shown: either way not this page's own content.
    if (load.ok && (load.invalidFilters || load.suppliers.items.length === 0)) {
      c.canonicalPath = PATH;
      c.noindexFollow = true;
      page = 1;
    }
  }
  return publicMetadata({
    title: "Find Suppliers",
    description:
      "Find verified Bangladeshi manufacturers and exporters by category, verification level, location, export markets and certifications, and contact them directly.",
    ...c,
    page,
  });
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

function options(values: readonly SupplierFacetValue[]) {
  return values.map((v) => ({ value: v.value, label: v.label ?? v.value, count: v.count }));
}

/** Category facet as one choice: the top level with sub-categories, or the selected category and its children. */
function categoryOptions(
  nodes: readonly SupplierCategoryFacet[],
  selected: { slug: string; name: string } | null,
  total: number,
) {
  const out: { value: string; label: string; count: number; depth?: number }[] = [];
  if (selected) out.push({ value: selected.slug, label: selected.name, count: total });
  for (const n of nodes) {
    out.push({ value: n.slug, label: n.name, count: n.count, ...(selected ? { depth: 1 } : {}) });
    if (!selected) {
      for (const c of n.children ?? [])
        out.push({ value: c.slug, label: c.name, count: c.count, depth: 1 });
    }
  }
  return out;
}

/** spec 04 §4 supplier filters (facet counts from CATL-05). */
function filterGroups(load: Extract<DirectoryLoad, { ok: true }>): FilterGroupSpec[] {
  const f = load.suppliers.facets!;
  const box = (id: string, label: string, values: SupplierFacetValue[], defaultOpen = false) =>
    values.length
      ? [
          {
            kind: "checkbox" as const,
            id,
            param: id,
            label,
            options: options(values),
            selected: [],
            defaultOpen,
          },
        ]
      : [];
  const cats = categoryOptions(f.categories, load.category, load.suppliers.total);
  return [
    ...(cats.length
      ? [
          {
            kind: "radio" as const,
            id: "category",
            param: "category",
            label: "Category",
            anyLabel: "All categories",
            options: cats,
            selected: null,
            defaultOpen: true,
          },
        ]
      : []),
    ...box("verification", "Verification level", f.verification, true),
    // Stored company types while FF_SUPPLIER_TYPE_BUCKETS is off; Manufacturer / Trader / Exporter buckets when on
    // (BR-DISC-18, B-63). The service decides; the screen shows what it returns.
    ...box("supplierType", "Supplier type", f.supplierType),
    ...box("division", "Location (division)", f.division),
    ...box("district", "District", f.district),
    ...box("exportMarkets", "Export markets", f.exportMarkets),
    ...box("yearsInBusiness", "Years in business", f.yearsInBusiness),
    ...(load.metrics
      ? [
          {
            kind: "radio" as const,
            id: "responseRateMin",
            param: "responseRateMin",
            label: "Response rate",
            anyLabel: "Any",
            options: [{ value: "90", label: "90% or more" }],
            selected: null,
          },
        ]
      : []),
    ...box("certifications", "Certifications", f.certifications),
    ...box("employeeRange", "Employees", f.employeeRange),
  ];
}

function chipLabels(load: Extract<DirectoryLoad, { ok: true }>) {
  const f = load.suppliers.facets!;
  const out: Record<string, string> = {};
  const put = (param: string, values: SupplierFacetValue[]) => {
    for (const v of values) out[`${param}=${v.value}`] = v.label ?? v.value;
  };
  put("verification", f.verification);
  put("supplierType", f.supplierType);
  put("division", f.division);
  put("district", f.district);
  put("exportMarkets", f.exportMarkets);
  put("yearsInBusiness", f.yearsInBusiness);
  put("certifications", f.certifications);
  put("employeeRange", f.employeeRange);
  for (const o of categoryOptions(f.categories, load.category, load.suppliers.total))
    out[`category=${o.value}`] = o.label;
  out["responseRateMin=90"] = "Response rate 90% or more";
  return out;
}

/**
 * WF-008 supplier directory `/suppliers` (F-DISC-08, spec 04 §4). CATL-05 with URL-state filters, facet counts, sort,
 * grid / list views and numbered pages; supplier cards save (SAVE-02/03) and send inquiries (INQ-01, CTO D1).
 * Only listable suppliers appear (BR-DISC-05: active and above Unverified, so the wireframe's "Unverified" row is
 * excluded, BR-VER-15 / BR-DISC-06). Metrics show "—" and the response-rate sort / filter are absent while
 * FF_SUPPLIER_METRICS is off (B-23); no ratings.
 */
export default async function SuppliersPage({ searchParams }: Props) {
  const raw = directoryQuery(await searchParams);
  const qs = queryString(raw);
  const view = raw.view === "list" ? "list" : "grid";
  const [viewers, flags] = await Promise.all([loadDiscoveryViewers(), loadSupplierFlags()]);
  const q = one(raw.q) ?? "";

  return (
    <SavedItemsProvider viewer={viewers.save}>
      <InquiryProvider viewer={viewers.inquiry} quoteRequestEnabled={flags.quoteRequest}>
        <div
          className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-6 md:px-8 md:py-10"
          data-testid="suppliers-page"
          data-view={view}
        >
          <JsonLd
            id="jsonld-breadcrumbs"
            data={breadcrumbJsonLd([
              { name: "Home", url: absoluteUrl("/") },
              { name: "Suppliers", url: absoluteUrl(PATH) },
            ])}
          />
          <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Suppliers" }]} />

          <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
              <h1 className="t-h1 text-ink">Find Suppliers</h1>
              <Suspense
                fallback={
                  <p className="t-body-lg text-ink-muted">
                    Verified manufacturers and exporters in Bangladesh.
                  </p>
                }
              >
                <Subtitle qs={qs} />
              </Suspense>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {flags.featuredHub ? (
                <Button asChild variant="ghost">
                  <Link href="/suppliers/featured" data-testid="suppliers-featured-link">
                    <TrendingUp aria-hidden="true" size={16} />
                    Trending &amp; Featured
                  </Link>
                </Button>
              ) : null}
              <div data-testid="view-toggle">
                <SupplierViewToggle view={view} />
              </div>
            </div>
          </header>

          <form
            role="search"
            aria-label="Search suppliers"
            action={PATH}
            method="get"
            className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 shadow-card md:flex-row md:items-end"
            data-testid="suppliers-search"
          >
            <div className="min-w-0 flex-1">
              <FormField label="Search suppliers">
                <Input
                  name="q"
                  type="search"
                  defaultValue={q}
                  maxLength={100}
                  autoComplete="off"
                  placeholder="Company name or product"
                />
              </FormField>
            </div>
            {/* Keep the current filters, sort and view when searching (page resets). */}
            {Object.entries(raw).flatMap(([k, v]) =>
              k === "q" || k === "page"
                ? []
                : (Array.isArray(v) ? v : [v]).map((x, i) => (
                    <input key={`${k}-${i}`} type="hidden" name={k} value={x} />
                  )),
            )}
            <Button type="submit" variant="secondary">
              <SearchIcon aria-hidden="true" size={16} />
              Search
            </Button>
          </form>

          <Suspense fallback={<DirectorySkeleton />}>
            <Directory qs={qs} raw={raw} view={view} q={q} />
          </Suspense>
        </div>
      </InquiryProvider>
    </SavedItemsProvider>
  );
}

async function Subtitle({ qs }: { qs: string }) {
  const load = await loadDirectory(qs);
  if (!load.ok)
    return (
      <p className="t-body-lg text-ink-muted">
        Verified manufacturers and exporters in Bangladesh.
      </p>
    );
  const n = load.suppliers.total;
  const where = load.category ? ` in ${load.category.name}` : "";
  return (
    <p className="t-body-lg text-ink-muted" data-testid="suppliers-count">
      {formatCount(n)} verified{" "}
      {n === 1 ? "manufacturer or exporter" : "manufacturers and exporters"}
      {where}
      {load.query.q ? ` matching “${load.query.q}”` : ""}.
    </p>
  );
}

function DirectorySkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-6 md:grid-cols-[240px_minmax(0,1fr)] lg:grid-cols-[280px_minmax(0,1fr)]"
      data-testid="suppliers-loading"
    >
      <div className="hidden md:block">
        <FacetPanelSkeleton />
      </div>
      <CardGrid kind="suppliers" label="Suppliers" loading loadingCount={6} />
    </div>
  );
}

async function Directory({
  qs,
  raw,
  view,
  q,
}: {
  qs: string;
  raw: Record<string, string | string[]>;
  view: "grid" | "list";
  q: string;
}) {
  const load = await loadDirectory(qs);
  if (!load.ok) {
    return (
      <div data-testid="suppliers-error">
        <ErrorState
          title="We couldn't load suppliers"
          message="Something went wrong on our side. Reload the page in a moment."
          errorRef={load.ref}
          supportHref="/help"
          headingLevel={2}
        />
      </div>
    );
  }
  const { suppliers } = load;
  const hasFilters = SUPPLIER_FILTER_PARAMS.some((k) => raw[k] !== undefined) || q !== "";
  const pastEnd = suppliers.items.length === 0 && suppliers.total > 0;
  const sortOptions = [
    { value: "best_match", label: "Best match" },
    { value: "years_desc", label: "Years in business" },
    { value: "newest_verified", label: "Newest verified" },
    ...(load.metrics ? [{ value: "response_rate_desc", label: "Response rate" }] : []),
  ];
  const sort = load.query.sort ?? "best_match";
  const label = load.category ? `Suppliers in ${load.category.name}` : "Suppliers";

  const results =
    suppliers.total === 0 && !hasFilters ? (
      <div data-testid="suppliers-empty">
        <EmptyState
          icon={<SearchIcon size={24} />}
          title="No verified suppliers yet"
          description="Suppliers appear here once Tenzen has checked their documents. Browse products in the meantime."
          headingLevel={2}
          action={
            <Button asChild variant="secondary">
              <Link href="/#categories">Browse Categories</Link>
            </Button>
          }
        />
      </div>
    ) : suppliers.total === 0 ? (
      <FilteredEmpty
        noun="suppliers"
        {...(q ? { query: q } : {})}
        params={[...SUPPLIER_FILTER_PARAMS, "q"]}
        suggestions={(suppliers.suggestions?.categories ?? []).map((c) => ({
          label: c.name,
          href: `${PATH}?category=${encodeURIComponent(c.slug)}`,
        }))}
      />
    ) : pastEnd ? (
      <div data-testid="suppliers-past-end">
        <EmptyState
          title="This page is past the last result"
          description={`There are ${formatCount(suppliers.total)} suppliers for this search.`}
          headingLevel={2}
          action={
            <Button asChild variant="secondary">
              <Link href={PATH}>Go to the First Page</Link>
            </Button>
          }
        />
      </div>
    ) : (
      <div className="flex flex-col gap-6">
        {view === "list" ? (
          <SupplierTable items={suppliers.items} label={label} />
        ) : (
          <SupplierCardGrid items={suppliers.items} label={label} headingLevel={2} priority />
        )}
        <LinkPagination
          path={PATH}
          query={qs}
          page={suppliers.page}
          pageCount={suppliers.totalPages}
          label="Supplier result pages"
        />
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      {load.invalidFilters ? (
        <div data-testid="suppliers-invalid-filters">
          <InlineAlert tone="warning" title="Some filters in this link aren't available">
            We show all suppliers without them.{" "}
            <Link href={PATH} className="underline underline-offset-2">
              Clear the link
            </Link>
          </InlineAlert>
        </div>
      ) : null}
      {suppliers.facets ? (
        <ProductFilters
          label="Supplier filters"
          noun="suppliers"
          groups={filterGroups(load)}
          chipLabels={chipLabels(load)}
          sortOptions={sortOptions}
          sort={sort}
          defaultSort="best_match"
          total={suppliers.total}
          page={suppliers.page}
          pageSize={suppliers.pageSize || DIRECTORY_PAGE_SIZE}
        >
          {results}
        </ProductFilters>
      ) : (
        results
      )}
    </div>
  );
}
