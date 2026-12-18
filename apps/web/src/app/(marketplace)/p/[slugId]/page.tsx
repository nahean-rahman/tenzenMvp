import {
  Download,
  ExternalLink,
  FileText,
  Info,
  Search as SearchIcon,
  ShieldCheck,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound, permanentRedirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import {
  CURRENCIES,
  exportMarketLabel,
  formatDate,
  sanitizeRichText,
  type Currency,
} from "@tenzen/shared";
import {
  Badge,
  Breadcrumbs,
  Button,
  CardGrid,
  Chip,
  EmptyState,
  ErrorState,
  ImageGallery,
  InlineAlert,
  PriceTierTable,
  RecordId,
  SectionHeader,
  VerificationBadge,
  formatBytes,
  formatCount,
  formatLeadTime,
  formatPriceRange,
  formatQuantity,
  metricText,
  priceRangeSpoken,
  responsiveImage,
  type PriceRange,
  type UnitLabel,
  type VerificationLevel,
} from "@tenzen/ui";
import {
  categoryHref,
  companyTypeLabel,
  formatShownQuantity,
  priceRangeInUnits,
  productCardProps,
  shownUnitLabel,
  supplierCardProps,
  supplierHref,
  unitLabel,
  type ProductCardDto,
  type SupplierCardDto,
} from "@/components/discovery/catalog-view";
import {
  InquiryProvider,
  SendInquiryButton,
  inquiryViewerOf,
  orderViewerOf,
  saveViewerOf,
  type InquiryTarget,
} from "@/components/inquiry";
import { ProductActions } from "@/components/product/product-actions";
import {
  loadProduct,
  loadRelated,
  loadSavedId,
  type AvailableDetail,
  type ProductDetailDto,
} from "@/components/product/product-data";
import { ProductSections, type ProductSection } from "@/components/product/product-sections";
import {
  AVAILABILITY_LABELS,
  DOCUMENT_KIND_LABELS,
  isCanonicalSegment,
  parseSlugId,
  productMetaText,
  productPath,
  tierRows,
} from "@/components/product/product-view";
import { InquiryProductCard, InquirySupplierCard } from "@/components/product/related-cards";
import { JsonLd } from "@/components/seo/json-ld";
import { getCurrentUser } from "@/server/guards";
import { loadDisplayUnits } from "@/components/units/load-display-units";
import {
  displayQuantity,
  displayUnitPrice,
  isConvertibleUnit,
  roundForDisplay,
  type UnitSystem,
} from "@/lib/units";
import { GuestViewRecorder } from "@/components/discovery/guest-recently-viewed";
import { failPublicPageLoad } from "@/server/seo/load-failure";
import {
  absoluteUrl,
  hasViewParams,
  loadErrorMetadata,
  notFoundMetadata,
  publicMetadata,
  shareImageUrl,
} from "@/server/seo/metadata";
import { breadcrumbJsonLd, productJsonLd } from "@/server/seo/structured-data";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
type Props = { params: Promise<{ slugId: string }>; searchParams: Promise<SearchParams> };
type Deps = Extract<Awaited<ReturnType<typeof loadProduct>>, { kind: "ok" }>["deps"];

/** `?currency=USD|BDT` overrides the account currency for display (FX-01, BR-DISC-01). */
function currencyParam(sp: SearchParams): Currency | undefined {
  const v = typeof sp.currency === "string" ? sp.currency.toUpperCase() : "";
  return (CURRENCIES as readonly string[]).includes(v) ? (v as Currency) : undefined;
}

function queryOf(sp: SearchParams): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (v === undefined) continue;
    for (const item of Array.isArray(v) ? v : [v]) q.append(k, item);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

const absolute = (url: string) => (url.startsWith("/") ? absoluteUrl(url) : url);

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const parsed = parseSlugId((await params).slugId);
  const sp = await searchParams;
  if (!parsed) return notFoundMetadata("Product not found");
  const r = await loadProduct(parsed.id, currencyParam(sp));
  if (r.kind === "not_found") return notFoundMetadata("Product not found");
  if (r.kind === "error") return loadErrorMetadata();
  const d = r.detail;
  const canonicalPath = productPath(d.product);
  if (d.state !== "available") {
    // ADR-007 §4: a suspended supplier's product (and an unverified supplier's, when its flag is on) is noindex.
    return publicMetadata({
      title: d.product.name,
      description: `${d.product.name} is not available on Tenzen.shop right now. Browse similar products from verified suppliers.`,
      canonicalPath,
      noindexFollow: true,
    });
  }
  const p = (d as AvailableDetail).product;
  const image = p.images[0]?.url;
  return publicMetadata({
    title: p.name,
    description: productMetaText({
      name: p.name,
      description: p.description,
      supplierName: p.supplier.name,
    }),
    canonicalPath,
    // ADR-007 §4: `?currency=` and other view parameters are noindex; tracking parameters are not (SEO-18).
    noindexFollow: hasViewParams(sp),
    image: image ? { url: image, alt: p.name } : null,
  });
}

/**
 * WF-006 product detail `/p/:slug-:id` and WF-007 mobile sticky actions (spec 04 §3; CTO D1, D3). CATL-03/04 are read
 * in-process (ADR-007 §1) so the BR-DISC-05 predicate decides what is shown. States: available; supplier suspended
 * (BR-SUP-01 notice, actions hidden, alternatives, noindex, no JSON-LD); supplier unverified (BR-DISC-13, only while
 * FF_UNVERIFIED_PRODUCT_PAGE is on); anything else 404 with search (BR-DISC-04). The id is authoritative: another slug
 * answers 308 to the canonical one (ADR-007 §4). Rejected wireframe content is absent: reviews and ratings (B-23),
 * "Sourcing Insights", Buy Now / Add to Cart (D-01), "Shipping & Returns" (BR-DISC-08).
 */
export default async function ProductPage({ params, searchParams }: Props) {
  const { slugId } = await params;
  const parsed = parseSlugId(slugId);
  if (!parsed) notFound();
  const sp = await searchParams;
  const currency = currencyParam(sp);
  const r = await loadProduct(parsed.id, currency);
  if (r.kind === "not_found") notFound();
  // SEO-03: a load failure answers 500 (app/error.tsx), never a 200 error state with noindex.
  if (r.kind === "error") failPublicPageLoad("Product", r.ref);
  // ADR-007 §4: another slug, a bare id or a lower-case id (SEO-13) answers 308 to the canonical URL.
  if (!isCanonicalSegment(slugId, r.detail.product))
    permanentRedirect(`${productPath(r.detail.product)}${queryOf(sp)}`);
  if (r.detail.state === "supplier_suspended") return <SuspendedProduct detail={r.detail} />;
  return <ProductView detail={r.detail as AvailableDetail} deps={r.deps} currency={currency} />;
}

// ---- suspended supplier (BR-SUP-01) --------------------------------------------------------------------------------

async function SuspendedProduct({
  detail,
}: {
  detail: Extract<ProductDetailDto, { state: "supplier_suspended" }>;
}) {
  const viewer = inquiryViewerOf(await getCurrentUser());
  const units = await loadDisplayUnits();
  const crumbs = detail.product.category;
  return (
    <div
      className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-6 md:px-8 md:py-8"
      data-testid="pdp-page"
    >
      <Breadcrumbs
        items={[
          { label: "Home", href: "/" },
          { label: crumbs.name, href: `/c/${crumbs.slug}` },
          { label: detail.product.name },
        ]}
      />
      <div className="flex flex-col gap-2">
        <RecordId id={detail.product.id} className="text-ink-muted" />
        <h1 className="t-h1 text-ink [overflow-wrap:anywhere]">{detail.product.name}</h1>
      </div>
      <div data-testid="pdp-suspended-notice">
        <InlineAlert tone="warning" title="This product isn't available right now">
          The supplier of this product is not active on Tenzen at the moment, so it can&apos;t be
          contacted or ordered. Similar products from verified suppliers are below.
        </InlineAlert>
      </div>
      <form
        action="/search"
        method="get"
        role="search"
        aria-label="Search products"
        className="flex max-w-xl gap-2"
      >
        <input type="hidden" name="type" value="products" />
        <label htmlFor="pdp-suspended-q" className="sr-only">
          Search products
        </label>
        <input
          id="pdp-suspended-q"
          name="q"
          maxLength={100}
          placeholder="Search products"
          className="t-body min-h-11 min-w-0 flex-1 rounded-md border border-line-strong bg-field px-3 max-md:text-[16px] max-md:leading-6 text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        />
        <Button type="submit" variant="primary">
          <SearchIcon aria-hidden="true" size={16} />
          Search
        </Button>
      </form>
      <section
        aria-labelledby="pdp-alternatives"
        className="flex flex-col gap-4"
        data-testid="pdp-alternatives"
      >
        <SectionHeader
          id="pdp-alternatives"
          title={`More in ${crumbs.name}`}
          action={{ label: "View All", href: `/c/${crumbs.slug}` }}
        />
        {detail.alternatives.length === 0 ? (
          <EmptyState
            title="No similar products right now"
            description="Browse the category or search for what you need."
            headingLevel={3}
          />
        ) : (
          <InquiryProvider viewer={viewer}>
            <CardGrid kind="products" label={`More in ${crumbs.name}`}>
              {detail.alternatives.map((p) => (
                <InquiryProductCard
                  key={p.id}
                  card={productCardProps(p, units)}
                  target={cardTarget(p)}
                />
              ))}
            </CardGrid>
          </InquiryProvider>
        )}
      </section>
    </div>
  );
}

// ---- available ---------------------------------------------------------------------------------------------------

function cardTarget(p: ProductCardDto): InquiryTarget {
  return {
    supplier: { id: p.supplier.id, name: p.supplier.name, href: supplierHref(p.supplier) },
    product: {
      id: p.id,
      name: p.name,
      imageUrl: p.thumbnailUrl,
      unit: unitWord(unitLabel(p.unit)),
      moq: p.moq,
      moqText: p.moq ? formatQuantity(p.moq, unitLabel(p.unit)) : null,
    },
  };
}

function supplierTarget(s: SupplierCardDto): InquiryTarget {
  return { supplier: { id: s.id, name: s.name, href: supplierHref(s) }, product: null };
}

const LEVELS: readonly VerificationLevel[] = [
  "unverified",
  "verified",
  "verified_exporter",
  "audited",
];
const levelOf = (v: string): VerificationLevel =>
  (LEVELS as readonly string[]).includes(v) ? (v as VerificationLevel) : "unverified";
const isCurrency = (c: string): c is Currency => (CURRENCIES as readonly string[]).includes(c);
const unitOne = (u: UnitLabel | string) => (typeof u === "string" ? u : u.one);
/** Pre-fill for the inquiry "Unit" field, e.g. "pieces" (≤ 20 characters, INQ-01). */
const unitWord = (u: UnitLabel | string) =>
  (typeof u === "string" ? u : u.other.toLowerCase()).slice(0, 20);

/** Tier unit prices in the display currency (the same FX-01 rate as the headline range). */
function displayTiers(detail: AvailableDetail, deps: Deps) {
  const p = detail.product;
  const rows = p.priceTiers.flatMap((t) => {
    const cur = t.unitPrice?.currency?.trim();
    if (!cur || !isCurrency(cur) || typeof t.unitPrice.amountMinor !== "number") return [];
    const d = deps.fx.displayPrice(
      { currency: cur, minMinor: BigInt(t.unitPrice.amountMinor), maxMinor: null },
      deps.display,
    );
    return d.min
      ? [
          {
            minQty: t.minQty,
            unitPriceMinor: d.min.amountMinor,
            currency: d.currency,
            approx: d.converted,
          },
        ]
      : [];
  });
  const currency = rows[0]?.currency;
  if (!currency || rows.some((r) => r.currency !== currency)) return null;
  return { tiers: tierRows(rows), currency, approx: rows.some((r) => r.approx) };
}

/** BR-ACC-16: tier quantities and unit prices in the viewer's unit system when the stored unit converts (≈). */
function tiersInUnits(
  t: ReturnType<typeof displayTiers>,
  unit: string | null | undefined,
  units: UnitSystem | null,
): ReturnType<typeof displayTiers> {
  if (!t || !units || !isConvertibleUnit(unit)) return t;
  const q = (n: number) => displayQuantity(n, unit, units, "").value;
  const rows = t.tiers.map((r) => {
    const price = displayUnitPrice(r.unitPriceMinor, unit, units);
    return {
      minQty: q(r.minQty),
      maxQty: r.maxQty == null ? null : q(r.maxQty),
      unitPriceMinor: price ? price.minor : r.unitPriceMinor,
    };
  });
  const converted = rows.some(
    (r, i) => r.unitPriceMinor !== t.tiers[i]!.unitPriceMinor || r.minQty !== t.tiers[i]!.minQty,
  );
  return { ...t, tiers: rows, approx: t.approx || converted };
}

/** A specification value shown in the viewer's units when it is a number with a convertible unit (BR-ACC-16). */
function specText(
  value: string,
  unit: string | null | undefined,
  units: UnitSystem | null,
): string {
  const n = Number(value);
  if (unit && Number.isFinite(n) && value.trim() !== "") {
    const q = displayQuantity(n, unit, units, unit);
    if (q.converted)
      return `≈ ${roundForDisplay(q.value)} ${typeof q.unit === "string" ? q.unit : q.value === 1 ? q.unit.one : q.unit.other}`;
  }
  return `${value}${unit ? ` ${unit}` : ""}`;
}

function displayRange(p: AvailableDetail["product"], unit: string): PriceRange | null {
  const d = p.displayPrice;
  const lo = d.min ?? d.max;
  const hi = d.max ?? d.min;
  if (!lo || !hi || !isCurrency(d.currency)) return null;
  return {
    minMinor: lo.amountMinor,
    maxMinor: hi.amountMinor,
    currency: d.currency,
    unit,
    approx: d.converted,
  };
}

function storedRange(p: AvailableDetail["product"]): string | null {
  const lo = p.priceMin ?? p.priceMax;
  const hi = p.priceMax ?? p.priceMin;
  if (!lo || !hi || !isCurrency(lo.currency)) return null;
  return formatPriceRange({
    minMinor: lo.amountMinor,
    maxMinor: hi.amountMinor,
    currency: lo.currency,
  });
}

function Fact({
  label,
  children,
  testId,
}: {
  label: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div className="min-w-0" {...(testId ? { "data-testid": testId } : {})}>
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body-strong text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

async function ProductView({
  detail,
  deps,
  currency,
}: {
  detail: AvailableDetail;
  deps: Deps;
  currency: Currency | undefined;
}) {
  const session = await getCurrentUser();
  const p = detail.product;
  const s = detail.supplier;
  const inquiryViewer = inquiryViewerOf(session);
  const saveViewer = saveViewerOf(session);
  const savedId = saveViewer.kind === "allowed" ? await loadSavedId(p.id) : null;
  const unit = unitLabel(p.unit);
  const range = displayRange(p, unitOne(unit));
  const original = range?.approx ? storedRange(p) : null;
  // BR-ACC-16 (FF_UNIT_PREFERENCE): what the page shows converts measurements stored with a convertible unit; the
  // inquiry / order target below keeps the supplier's unit, since those quantities are written as stored.
  const units = await loadDisplayUnits();
  const shownUnit = shownUnitLabel(p.unit, units);
  const shownRange = range ? priceRangeInUnits(range, p.unit, units) : null;
  const qty = (n: number) => formatShownQuantity(n, p.unit, units);
  const tiers = tiersInUnits(displayTiers(detail, deps), p.unit, units);
  const url = absoluteUrl(productPath(p));
  const path = p.breadcrumbs;
  const level = levelOf(s.verificationLevel);
  const place = s.district ?? s.division;
  const supplierPath = supplierHref(s);
  const priceLine = range
    ? `${range.approx ? "≈ " : ""}${formatPriceRange(range)} / ${unitOne(unit)}`
    : "Price on request";
  const target = {
    supplier: { id: s.id, name: s.name, href: supplierPath },
    product: {
      id: p.id,
      name: p.name,
      imageUrl: p.images[0]?.url ?? p.thumbnailUrl,
      unit: unitWord(unit),
      moq: p.moq,
      moqText: p.moq ? formatQuantity(p.moq, unit) : null,
      priceText: priceLine,
    },
  } satisfies InquiryTarget;

  const sections: ProductSection[] = [
    { id: "description", label: "Description", content: <DescriptionTab detail={detail} /> },
    {
      id: "specifications",
      label: "Specifications",
      content: <SpecificationsTab detail={detail} units={units} />,
    },
    {
      id: "packaging",
      label: "Packaging & Shipping",
      content: <PackagingTab detail={detail} unit={unit} units={units} />,
    },
    {
      id: "documents",
      label: `Documents${p.documents.length ? ` (${p.documents.length})` : ""}`,
      content: <DocumentsTab detail={detail} />,
    },
  ];

  return (
    <InquiryProvider viewer={inquiryViewer} quoteRequestEnabled={deps.flags.FF_PDP_REQUEST_QUOTE}>
      <div
        className="mx-auto flex w-full max-w-[1280px] flex-col gap-8 px-4 py-6 md:px-8 md:py-8"
        data-testid="pdp-page"
      >
        {detail.state === "available" ? (
          <>
            <JsonLd
              id="jsonld-product"
              data={productJsonLd(
                p,
                url,
                p.images.map((i) => absolute(shareImageUrl(i.url))),
              )}
            />
            <JsonLd
              id="jsonld-breadcrumbs"
              data={breadcrumbJsonLd([
                { name: "Home", url: absoluteUrl("/") },
                ...path.map((c, i) => ({
                  name: c.name,
                  url: absoluteUrl(categoryHref(path.slice(0, i + 1))),
                })),
                { name: p.name, url },
              ])}
            />
          </>
        ) : null}
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            ...path.map((c, i) => ({ label: c.name, href: categoryHref(path.slice(0, i + 1)) })),
            { label: p.name },
          ]}
        />
        {detail.notice === "supplier_unverified" ? (
          <div
            role="note"
            className="flex gap-3 rounded-md border border-line-strong bg-neutral-100 p-3 text-ink"
            data-testid="pdp-unverified-notice"
          >
            <Info aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
            <p className="t-body">
              {s.name} has not completed verification. Tenzen has not checked this company&apos;s
              documents yet.
            </p>
          </div>
        ) : null}

        <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2 md:gap-8">
          <ImageGallery
            label={`${p.name} images`}
            images={p.images.map((im, i) => ({
              id: im.uploadId,
              src: im.url,
              alt: im.alt?.trim() || `${p.name}, image ${i + 1}`,
            }))}
            aspect="1/1"
          />

          <section
            aria-labelledby="pdp-title"
            className="flex min-w-0 flex-col gap-5"
            data-testid="pdp-buy-box"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="teal">{p.category.name}</Badge>
              <VerificationBadge level={level} />
              {p.featured ? <Badge tone="action">Featured</Badge> : null}
            </div>
            <div className="flex flex-col gap-1">
              <RecordId id={p.id} className="text-ink-muted" />
              <h1 id="pdp-title" className="t-h1 text-ink [overflow-wrap:anywhere]">
                {p.name}
              </h1>
              {detail.trust.orderCount ? (
                <p className="t-small text-ink-muted" data-testid="pdp-order-count">
                  {formatCount(detail.trust.orderCount)}{" "}
                  {detail.trust.orderCount === 1 ? "order" : "orders"} on Tenzen
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1" data-testid="pdp-price">
              {shownRange ? (
                <p className="t-h2 text-ink">
                  <span aria-hidden="true">
                    {shownRange.approx ? "≈ " : ""}
                    {formatPriceRange(shownRange)}
                    <span className="t-body text-ink-muted"> / {unitOne(shownUnit)}</span>
                  </span>
                  <span className="sr-only">{priceRangeSpoken(shownRange)}</span>
                  {p.incoterms[0] ? (
                    <span className="t-body text-ink-muted">
                      {" "}
                      · {p.incoterms[0]}
                      {p.portOfLoading ? ` ${p.portOfLoading}` : ""}
                    </span>
                  ) : null}
                </p>
              ) : (
                <p className="t-h2 text-ink">Price on request</p>
              )}
              {original ? (
                <p className="t-small text-ink-muted" data-testid="pdp-price-original">
                  Converted for display at today&apos;s rate. The supplier&apos;s price is{" "}
                  {original}.
                </p>
              ) : null}
            </div>

            {tiers && tiers.tiers.length ? (
              <PriceTierTable
                tiers={tiers.tiers}
                currency={tiers.currency}
                unit={
                  typeof shownUnit === "string" ? { one: shownUnit, other: shownUnit } : shownUnit
                }
                {...(p.incoterms[0] ? { incoterm: p.incoterms[0] } : {})}
                approx={tiers.approx}
              />
            ) : null}

            <dl
              className="grid grid-cols-2 gap-4 rounded-lg border border-line bg-surface p-4"
              data-testid="pdp-facts"
            >
              <Fact label="MOQ" testId="pdp-moq">
                {p.moq ? qty(p.moq) : "—"}
              </Fact>
              <Fact label="Lead time">
                {p.leadTimeDays ? formatLeadTime(null, p.leadTimeDays) : "—"}
              </Fact>
              <Fact label="Availability">
                {AVAILABILITY_LABELS[p.availability] ?? p.availability}
              </Fact>
              {p.availability === "in_stock" && p.availableQty ? (
                <Fact label="Available now">{qty(p.availableQty)}</Fact>
              ) : null}
              {p.monthlyCapacity ? (
                <Fact label="Supply ability">{qty(p.monthlyCapacity)} / month</Fact>
              ) : null}
              {p.portOfLoading ? <Fact label="Port of loading">{p.portOfLoading}</Fact> : null}
              {p.incoterms.length ? (
                <Fact label="Shipping terms">{p.incoterms.join(", ")}</Fact>
              ) : null}
              {p.packaging ? <Fact label="Packaging">{p.packaging}</Fact> : null}
              {p.samplePolicy ? <Fact label="Samples">{p.samplePolicy}</Fact> : null}
            </dl>

            {p.certifications.length ? (
              <div className="flex flex-col gap-2">
                <h2 className="t-label-caps text-ink-muted">Certifications</h2>
                <ul className="flex flex-wrap gap-2" aria-label="Certifications">
                  {p.certifications.map((c) => (
                    <li key={c}>
                      <Chip>{c}</Chip>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {p.exportMarkets.length ? (
              <div className="flex flex-col gap-2">
                <h2 className="t-label-caps text-ink-muted">Export markets</h2>
                <ul className="flex flex-wrap gap-2" aria-label="Export markets">
                  {p.exportMarkets.map((m) => (
                    <li key={m}>
                      <Chip>{exportMarketLabel(m)}</Chip>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* B-61 (a), FF_UNVERIFIED_PRODUCT_PAGE: an unverified supplier's product page hides every action
                (CATL-03 `actions` all false). */}
            {detail.actions.sendInquiry ? (
              <ProductActions
                target={target}
                saveViewer={saveViewer}
                initialSavedId={savedId}
                requestQuote={detail.actions.requestQuote}
                orderViewer={detail.actions.requestOrder ? orderViewerOf(session) : null}
                summary={`${shownRange ? `${shownRange.approx ? "≈ " : ""}${formatPriceRange(shownRange)} / ${unitOne(shownUnit)}` : priceLine}${p.moq ? ` · MOQ ${qty(p.moq)}` : ""}`}
                recordRecentView={saveViewer.kind === "allowed" && detail.state === "available"}
              />
            ) : null}
            <CurrencySwitch path={productPath(p)} current={range?.currency ?? deps.display} />
            {!session && deps.flags.FF_GUEST_RECENTLY_VIEWED && detail.state === "available" ? (
              <GuestViewRecorder productId={p.id} />
            ) : null}
          </section>
        </div>

        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <ProductSections sections={sections} />
            {detail.faq.length ? (
              <section
                aria-labelledby="pdp-faq"
                className="mt-8 flex flex-col gap-3"
                data-testid="pdp-faq"
              >
                <h2 id="pdp-faq" className="t-h3 text-ink">
                  Frequently Asked Questions
                </h2>
                <ul className="flex flex-col gap-2">
                  {detail.faq.map((a) => (
                    <li key={a.id}>
                      <Link
                        href={`/help/${a.slug}`}
                        className="t-body text-ink underline underline-offset-2"
                      >
                        {a.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
          <SupplierRail detail={detail} supplierPath={supplierPath} level={level} place={place} />
        </div>

        <Suspense
          fallback={<CardGrid kind="products" label="Similar products" loading loadingCount={4} />}
        >
          <Related id={p.id} currency={currency} />
        </Suspense>
      </div>
    </InquiryProvider>
  );
}

function CurrencySwitch({ path, current }: { path: string; current: string }) {
  const other = current === "USD" ? "BDT" : "USD";
  return (
    <p className="t-small text-ink-muted" data-testid="pdp-currency">
      Prices shown in {current}.{" "}
      <Link
        href={`${path}?currency=${other}`}
        rel="nofollow"
        className="rounded-sm text-ink underline underline-offset-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        data-testid="pdp-currency-switch"
      >
        Show prices in {other}
      </Link>
    </p>
  );
}

function SupplierRail({
  detail,
  supplierPath,
  level,
  place,
}: {
  detail: AvailableDetail;
  supplierPath: string;
  level: VerificationLevel;
  place: string | null;
}) {
  const s = detail.supplier;
  const m = s.metrics;
  const pct = (v: number | null | undefined) => (v == null ? null : `${Math.round(v)}%`);
  const metrics: [string, string | null][] = [
    ["Response rate", pct(m?.responseRate)],
    ["Response time", m?.avgResponseHours == null ? null : `≤ ${Math.round(m.avgResponseHours)}h`],
    ["On-time delivery", pct(m?.onTimeRate)],
  ];
  return (
    <aside
      aria-labelledby="pdp-supplier"
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4 md:p-6"
      data-testid="pdp-supplier"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-slate-teal-100 text-slate-teal-700"
        >
          {s.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- served by UPL-09
            <img
              {...responsiveImage(s.logoUrl, "48px")}
              alt=""
              className="size-full object-cover"
            />
          ) : (
            <span className="t-body-strong">{s.name.slice(0, 1)}</span>
          )}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="pdp-supplier" className="t-h3 text-ink [overflow-wrap:anywhere]">
            {s.name}
          </h2>
          <p className="t-small text-ink-muted">
            {[
              companyTypeLabel(s.companyType),
              place ? `${place}, Bangladesh` : null,
              s.yearsInBusiness != null ? `${s.yearsInBusiness} yrs` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <RecordId id={s.id} className="text-ink-muted" />
        </div>
      </div>
      {level === "unverified" ? (
        <p
          role="note"
          className="t-small rounded-md border border-line-strong bg-neutral-100 p-2 text-ink"
        >
          Not yet verified by Tenzen.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <VerificationBadge level={level} />
          <Link
            href="/legal/verification-criteria"
            className="t-small text-ink underline underline-offset-2"
          >
            What we check
          </Link>
        </div>
      )}
      <dl
        className="grid grid-cols-1 gap-2 rounded-md bg-surface p-3"
        data-testid="pdp-supplier-metrics"
      >
        {metrics.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <dt className="t-small text-ink-muted">{k}</dt>
            <dd className="t-body-strong text-ink">
              {metricText(v)}
              {v == null ? <span className="sr-only"> (not available yet)</span> : null}
            </dd>
          </div>
        ))}
        {s.orderCount ? (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="t-small text-ink-muted">Orders on Tenzen</dt>
            <dd className="t-body-strong text-ink">{formatCount(s.orderCount)}</dd>
          </div>
        ) : null}
      </dl>
      {s.exportMarkets.length ? (
        <p className="t-small text-ink">
          <span className="text-ink-muted">Main markets: </span>
          {s.exportMarkets.map(exportMarketLabel).join(", ")}
        </p>
      ) : null}
      <div className="flex flex-col gap-2">
        {detail.actions.sendInquiry ? (
          <SendInquiryButton
            target={{ supplier: { id: s.id, name: s.name, href: supplierPath }, product: null }}
            variant="outline"
            fullWidth
            data-testid="pdp-supplier-inquiry"
          />
        ) : null}
        <Button asChild variant="ghost" fullWidth>
          <Link href={supplierPath} data-testid="pdp-supplier-profile">
            <ShieldCheck aria-hidden="true" size={16} />
            View Supplier Profile
          </Link>
        </Button>
      </div>
    </aside>
  );
}

function DescriptionTab({ detail }: { detail: AvailableDetail }) {
  const p = detail.product;
  const html = sanitizeRichText(p.description ?? "");
  return (
    <div className="flex flex-col gap-4">
      {html ? (
        <div
          className="t-body max-w-prose text-ink [&_a]:text-brand-orange-ink [&_a]:underline [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-6"
          // Sanitised when stored (R2-02) and again here before rendering.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <p className="t-body text-ink-muted">
          The supplier hasn&apos;t added a description yet. Send an inquiry to ask for details.
        </p>
      )}
      {p.videoUrl && /^https:\/\//i.test(p.videoUrl) ? (
        <a
          href={p.videoUrl}
          target="_blank"
          rel="noopener nofollow noreferrer"
          className="t-body inline-flex items-center gap-1 self-start rounded-sm text-ink underline underline-offset-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        >
          Watch the product video
          <ExternalLink aria-hidden="true" size={14} />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      ) : null}
    </div>
  );
}

function KeyValueTable({
  caption,
  rows,
  testId,
}: {
  caption: string;
  rows: [string, ReactNode][];
  testId?: string;
}) {
  return (
    <div
      className="min-w-0 overflow-x-auto rounded-lg border border-line"
      {...(testId ? { "data-testid": testId } : {})}
    >
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Attribute</th>
            <th scope="col">Value</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b border-line last:border-b-0">
              <th
                scope="row"
                className="t-body w-2/5 bg-surface px-3 py-2 align-top font-normal text-ink-muted"
              >
                {k}
              </th>
              <td className="t-body px-3 py-2 text-ink [overflow-wrap:anywhere]">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SpecificationsTab({
  detail,
  units,
}: {
  detail: AvailableDetail;
  units: UnitSystem | null;
}) {
  const p = detail.product;
  const rows: [string, ReactNode][] = [
    ...p.specifications.map((x): [string, ReactNode] => [x.name, specText(x.value, x.unit, units)]),
    ...p.customSpecs.map((x): [string, ReactNode] => [x.name, x.value]),
    ...(p.materials ? [["Material", p.materials] as [string, ReactNode]] : []),
    ...(p.certifications.length
      ? [["Certifications", p.certifications.join(", ")] as [string, ReactNode]]
      : []),
    ...(p.hsCode ? [["HS code", p.hsCode] as [string, ReactNode]] : []),
    ...(p.sku ? [["Supplier SKU", p.sku] as [string, ReactNode]] : []),
  ];
  if (rows.length === 0)
    return <p className="t-body text-ink-muted">No specifications listed yet.</p>;
  return <KeyValueTable caption="Specifications" rows={rows} testId="pdp-specs" />;
}

function PackagingTab({
  detail,
  unit: storedUnit,
  units,
}: {
  detail: AvailableDetail;
  unit: UnitLabel | string;
  units: UnitSystem | null;
}) {
  const p = detail.product;
  // BR-ACC-16: quantities show in the viewer's unit system when the stored unit converts.
  const unit = shownUnitLabel(p.unit, units) || storedUnit;
  const formatQuantity = (n: number) => formatShownQuantity(n, p.unit, units);
  const shownCount = (n: number) => formatCount(displayQuantity(n, p.unit, units, "").value);
  const rows: [string, ReactNode][] = [
    ["Packaging", p.packaging ?? "—"],
    ["Port of loading", p.portOfLoading ?? "—"],
    ["Shipping terms", p.incoterms.length ? p.incoterms.join(", ") : "—"],
    ["Lead time", p.leadTimeDays ? formatLeadTime(null, p.leadTimeDays) : "—"],
    ...(p.monthlyCapacity
      ? [["Supply ability", `${formatQuantity(p.monthlyCapacity)} / month`] as [string, ReactNode]]
      : []),
    ...(p.samplePolicy ? [["Samples", p.samplePolicy] as [string, ReactNode]] : []),
    ...(p.exportMarkets.length
      ? [
          ["Export markets", p.exportMarkets.map(exportMarketLabel).join(", ")] as [
            string,
            ReactNode,
          ],
        ]
      : []),
  ];
  const leadTiers = [...p.leadTimeTiers]
    .filter((t) => t && t.minQty > 0 && t.days > 0)
    .sort((a, b) => a.minQty - b.minQty);
  return (
    <div className="flex flex-col gap-4">
      <KeyValueTable caption="Packaging and shipping" rows={rows} testId="pdp-packaging" />
      {leadTiers.length ? (
        <div className="min-w-0 overflow-x-auto rounded-lg border border-line">
          <table className="w-full border-collapse text-left">
            <caption className="t-small px-3 pt-3 pb-1 text-left text-ink-muted">
              Lead time by order quantity
            </caption>
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="t-label-caps px-3 py-2 text-ink-muted">
                  Quantity
                </th>
                <th scope="col" className="t-label-caps px-3 py-2 text-right text-ink-muted">
                  Lead time
                </th>
              </tr>
            </thead>
            <tbody>
              {leadTiers.map((t) => (
                <tr key={t.minQty} className="border-b border-line last:border-b-0">
                  <th scope="row" className="t-body px-3 py-2 font-normal text-ink">
                    {shownCount(t.minQty)}+ {typeof unit === "string" ? unit : unit.other}
                  </th>
                  <td className="t-body px-3 py-2 text-right text-ink">
                    {formatLeadTime(null, t.days)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function DocumentsTab({ detail }: { detail: AvailableDetail }) {
  const docs = detail.product.documents;
  if (docs.length === 0) {
    return (
      <p className="t-body text-ink-muted">
        The supplier hasn&apos;t shared documents for this product yet.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2" data-testid="pdp-documents">
      {docs.map((d) => (
        <li
          key={d.id}
          className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-surface p-3"
          data-testid="pdp-document"
        >
          <div className="flex min-w-0 items-start gap-3">
            <FileText aria-hidden="true" size={20} className="mt-0.5 shrink-0 text-ink-muted" />
            <div className="flex min-w-0 flex-col">
              <span className="t-body-strong text-ink [overflow-wrap:anywhere]">{d.title}</span>
              <span className="t-small text-ink-muted">
                {[
                  DOCUMENT_KIND_LABELS[d.kind] ?? d.kind,
                  d.issuer,
                  d.sizeBytes ? formatBytes(d.sizeBytes) : null,
                  d.expiresAt ? `Valid to ${formatDate(d.expiresAt)}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
          </div>
          {d.downloadUrl ? (
            <Button asChild variant="outline" size="sm">
              <a href={d.downloadUrl} download data-testid="pdp-document-download">
                <Download aria-hidden="true" size={16} />
                Download<span className="sr-only"> {d.title}</span>
              </a>
            </Button>
          ) : (
            <Badge tone="neutral">On file with Tenzen</Badge>
          )}
        </li>
      ))}
    </ul>
  );
}

async function Related({ id, currency }: { id: string; currency: Currency | undefined }) {
  const [r, units] = await Promise.all([loadRelated(id, currency), loadDisplayUnits()]);
  if (!r.ok) {
    return (
      <div data-testid="pdp-related-error">
        <ErrorState
          title="Similar products didn't load"
          message="Reload the page to try again."
          errorRef={r.ref}
        />
      </div>
    );
  }
  if (!r.data) return null;
  const { products, suppliers } = r.data;
  return (
    <>
      <section
        aria-labelledby="pdp-related"
        className="flex flex-col gap-4"
        data-testid="pdp-related"
      >
        <SectionHeader id="pdp-related" title="Similar products" />
        {products.length === 0 ? (
          <EmptyState
            title="No similar products yet"
            description="Browse the category for more products."
            headingLevel={3}
          />
        ) : (
          <CardGrid kind="products" label="Similar products">
            {products.map((x) => (
              <InquiryProductCard
                key={x.id}
                card={productCardProps(x, units)}
                target={cardTarget(x)}
              />
            ))}
          </CardGrid>
        )}
      </section>
      {suppliers.length ? (
        <section
          aria-labelledby="pdp-similar-suppliers"
          className="flex flex-col gap-4"
          data-testid="pdp-similar-suppliers"
        >
          <SectionHeader
            id="pdp-similar-suppliers"
            title="Similar suppliers"
            action={{ label: "View All Suppliers", href: "/suppliers" }}
          />
          <CardGrid kind="suppliers" label="Similar suppliers">
            {suppliers.map((x) => (
              <InquirySupplierCard
                key={x.id}
                card={supplierCardProps(x)}
                target={supplierTarget(x)}
              />
            ))}
          </CardGrid>
        </section>
      ) : null}
    </>
  );
}
