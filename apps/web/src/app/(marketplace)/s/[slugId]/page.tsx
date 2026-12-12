import { getMarketplaceViewer } from "@/components/shell/session";
import {
  Download,
  FileText,
  Info,
  Mail,
  Phone,
  Globe,
  MessageCircle,
  Search as SearchIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound, permanentRedirect } from "next/navigation";
import { Suspense } from "react";
import { exportMarketLabel } from "@tenzen/shared";
import {
  Badge,
  Breadcrumbs,
  Button,
  CardGrid,
  DateText,
  EmptyState,
  ErrorState,
  FormField,
  InlineAlert,
  Input,
  RatingSummary,
  RecordId,
  TrustPanel,
  VerificationBadge,
  formatBytes,
  formatCount,
  type VerificationLevel,
} from "@tenzen/ui";
import { companyTypeLabel } from "@/components/discovery/catalog-view";
import type { SearchParams } from "@/components/discovery/category-data";
import { SavedItemsProvider } from "@/components/discovery/save-actions";
import {
  PROFILE_PRODUCT_PARAMS,
  loadDiscoveryViewers,
  loadSupplierCatalog,
  loadSupplierFlags,
  loadSupplierProfile,
  queryString,
  type SupplierProfileDto,
} from "@/components/discovery/supplier-data";
import {
  CatalogPagination,
  CatalogSort,
  ProfileActions,
  ProfileProductGrid,
  ProfileTabs,
  TabLink,
} from "@/components/discovery/supplier-profile-client";
import {
  CERT_STATUS_LABEL,
  CERT_STATUS_TONE,
  DOCUMENT_KIND_LABEL,
  keyFacts,
  parseSupplierSlugId,
  profileLocation,
  profileTabOf,
  timelineEntries,
} from "@/components/discovery/supplier-profile-view";
import { InquiryProvider, SendInquiryButton } from "@/components/inquiry";
import { PublicImage } from "@/components/discovery/public-image";
import { JsonLd } from "@/components/seo/json-ld";
import { isCanonicalSegment } from "@/components/product/product-view";
import { failPublicPageLoad } from "@/server/seo/load-failure";
import {
  absoluteUrl,
  loadErrorMetadata,
  notFoundMetadata,
  publicMetadata,
} from "@/server/seo/metadata";
import { breadcrumbJsonLd, supplierOrganizationJsonLd } from "@/server/seo/structured-data";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slugId: string }>; searchParams: Promise<SearchParams> };

const LEVELS: readonly VerificationLevel[] = [
  "unverified",
  "verified",
  "verified_exporter",
  "audited",
];
const levelOf = (v: string): VerificationLevel =>
  (LEVELS as readonly string[]).includes(v) ? (v as VerificationLevel) : "unverified";

const profilePath = (p: { slug: string; id: string }) => `/s/${p.slug}-${p.id}`;

/** The profile parameters this page reads (tab + Products tab state); anything else is ignored. */
function profileQuery(sp: SearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ["tab", ...PROFILE_PRODUCT_PARAMS] as const) {
    const v = sp[k];
    if (typeof v === "string" && v !== "") out[k] = v;
  }
  return out;
}

async function resolve(slugId: string) {
  const parsed = parseSupplierSlugId(slugId);
  if (!parsed) return { kind: "not_found" as const };
  const load = await loadSupplierProfile(parsed.id);
  return { ...load, parsed };
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slugId } = await params;
  const r = await resolve(slugId);
  if (r.kind === "not_found") return notFoundMetadata("Supplier not found");
  if (r.kind === "error") return loadErrorMetadata();
  const p = r.profile;
  const q = profileQuery(await searchParams);
  const type = companyTypeLabel(p.companyType) ?? "Supplier";
  return publicMetadata({
    title: p.name,
    description:
      p.about?.trim() ||
      `${type} in ${profileLocation(p)}. See products, factory capabilities, certifications and verification on Tenzen, and send an inquiry.`,
    canonicalPath: profilePath(p),
    // ADR-007 §4: an unverified profile (BR-VER-15 notice) and any tab / products state are `noindex, follow`.
    noindexFollow: p.state !== "active" || Object.keys(q).length > 0,
    // SEO-06: the supplier's logo when it has one (else the site default).
    image: p.logoUrl ? { url: p.logoUrl, alt: `${p.name} logo` } : null,
  });
}

/**
 * WF-009 supplier public profile `/s/:slug-:id` (F-DISC-09, spec 04 §5). CATL-06 header, spec tabs (Overview,
 * Products via CATL-07, Factory & Capabilities, Certifications, Documents, Photos), trust panel with the verification
 * timeline from decided cases (no trust score, B-23), contact block only for signed-in buyers when the supplier
 * allows it (BR-ACC-10, decided by the service), Send inquiry (INQ-01, D1), Save (SAVE-02/03), Share, and
 * "Request Quote" / "Request Custom RFQ" (server `actions.requestQuote`, D3). Suspended or unknown → 404 with
 * search (BR-SUP-02); unverified → grey notice, noindex, no JSON-LD, no actions (BR-VER-15). The SUP- id is
 * authoritative; another slug answers 308 to the canonical URL (ADR-007 §4).
 */
export default async function SupplierProfilePage({ params, searchParams }: Props) {
  const { slugId } = await params;
  const r = await resolve(slugId);
  if (r.kind === "not_found") notFound();
  const sp = await searchParams;
  const q = profileQuery(sp);
  // SEO-03: a load failure answers 500 (app/error.tsx), never a 200 error state.
  if (r.kind === "error") failPublicPageLoad("Supplier", r.ref);
  const p = r.profile;
  const canonical = profilePath(p);
  // ADR-007 §4: another slug, a bare id or a lower-case id (SEO-13) answers 308 to the canonical URL.
  if (!isCanonicalSegment(slugId, p)) {
    // Keep every query parameter (including a pending `resume`) on the canonical URL.
    const all = new URLSearchParams();
    for (const [k, v] of Object.entries(sp))
      for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) all.append(k, x);
    const qs = all.toString();
    permanentRedirect(qs ? `${canonical}?${qs}` : canonical);
  }

  const [viewers, flags, chrome] = await Promise.all([
    loadDiscoveryViewers(),
    loadSupplierFlags(),
    getMarketplaceViewer(),
  ]);
  const active = p.state === "active";
  const level = levelOf(p.verificationLevel);
  const location = profileLocation(p);
  const type = companyTypeLabel(p.companyType);
  const target = { supplier: { id: p.id, name: p.name, href: canonical } };
  const catalogQs = queryString(q);
  const tab = profileTabOf(q.tab);

  const tabs = [
    {
      value: "overview",
      label: "Overview",
      content: <OverviewTab p={p} catalogQs={catalogQs} canAct={p.actions.sendInquiry} />,
    },
    {
      value: "products",
      label: `Products (${formatCount(p.publicProductCount)})`,
      content: <ProductsTab p={p} catalogQs={catalogQs} q={q} canAct={p.actions.sendInquiry} />,
    },
    { value: "factory", label: "Factory & Capabilities", content: <FactoryTab p={p} /> },
    { value: "certifications", label: "Certifications", content: <CertificationsTab p={p} /> },
    { value: "documents", label: "Documents", content: <DocumentsTab p={p} /> },
    { value: "photos", label: "Photos", content: <PhotosTab p={p} /> },
  ];

  return (
    <SavedItemsProvider viewer={viewers.save}>
      <InquiryProvider viewer={viewers.inquiry} quoteRequestEnabled={flags.quoteRequest}>
        <div
          className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-6 md:px-8 md:py-10"
          data-testid="supplier-profile"
          data-state={p.state}
          data-supplier-id={p.id}
        >
          {active ? (
            <>
              {/* SEO-07: the unit-tested builders (no phone or email by type, BR-ACC-10). */}
              <JsonLd
                id="jsonld-organization"
                data={supplierOrganizationJsonLd({
                  name: p.name,
                  url: absoluteUrl(canonical),
                  logo: p.logoUrl ? absoluteUrl(p.logoUrl) : null,
                  locality: p.district || p.division || null,
                  // BR-ORD-26: null while FF_SUPPLIER_REVIEWS is off or there are no reviews (no aggregateRating).
                  rating: p.rating,
                })}
              />
              <JsonLd
                id="jsonld-breadcrumbs"
                data={breadcrumbJsonLd([
                  { name: "Home", url: absoluteUrl("/") },
                  { name: "Suppliers", url: absoluteUrl("/suppliers") },
                  { name: p.name, url: absoluteUrl(canonical) },
                ])}
              />
            </>
          ) : null}
          <Breadcrumbs
            items={[
              { label: "Home", href: "/" },
              { label: "Suppliers", href: "/suppliers" },
              { label: p.name },
            ]}
          />

          {!active ? (
            <div
              role="note"
              className="flex gap-3 rounded-lg border border-line-strong bg-neutral-100 p-4 text-ink"
              data-testid="supplier-unverified-notice"
            >
              <Info aria-hidden="true" size={20} className="mt-0.5 shrink-0" />
              <div className="flex flex-col gap-1">
                <p className="t-body-strong">This supplier is not verified yet</p>
                <p className="t-body">
                  Tenzen has not checked {p.name}&apos;s documents, so the company does not appear
                  in search and you can&apos;t contact it through Tenzen yet.{" "}
                  <Link href="/suppliers" className="underline underline-offset-2">
                    Browse verified suppliers
                  </Link>
                </p>
              </div>
            </div>
          ) : null}

          <header
            className="overflow-hidden rounded-xl border border-line bg-surface shadow-card"
            data-testid="profile-header"
          >
            <div className="relative h-24 w-full bg-slate-teal-100 md:h-40">
              {p.coverUrl ? (
                <PublicImage
                  src={p.coverUrl}
                  sizes="(min-width: 1280px) 1232px, 100vw"
                  alt=""
                  loading="eager"
                  fetchPriority="high"
                  className="size-full object-cover"
                />
              ) : null}
            </div>
            <div className="flex flex-col gap-4 p-4 md:flex-row md:items-end md:justify-between md:p-6">
              <div className="flex min-w-0 flex-col gap-3 md:flex-row md:items-end md:gap-5">
                <div className="-mt-14 flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border-4 border-surface bg-night text-on-night md:-mt-16 md:size-24">
                  {p.logoUrl ? (
                    <PublicImage
                      src={p.logoUrl}
                      sizes="(min-width: 768px) 96px, 80px"
                      alt={`${p.name} logo`}
                      loading="eager"
                      className="size-full bg-surface object-contain"
                    />
                  ) : (
                    <span aria-hidden="true" className="t-h1 font-bold">
                      {p.name.trim().charAt(0).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-2">
                  <h1 className="t-h1 text-ink [overflow-wrap:anywhere]">{p.name}</h1>
                  <div className="flex flex-wrap items-center gap-2">
                    <VerificationBadge level={level} />
                    {type ? <Badge tone="neutral">{type}</Badge> : null}
                    <RecordId id={p.id} className="text-ink-muted" />
                    <RatingSummary rating={p.rating} data-testid="profile-rating" />
                  </div>
                  <p
                    className="t-body text-ink-muted [overflow-wrap:anywhere]"
                    data-testid="profile-meta"
                  >
                    {[
                      location,
                      p.yearsInBusiness ? `${p.yearsInBusiness} yrs in business` : null,
                      p.employeeRange ? `${p.employeeRange} employees` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>
              <ProfileActions
                target={target}
                requestQuote={p.actions.requestQuote}
                canAct={p.actions.sendInquiry}
              />
            </div>
          </header>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0" data-testid="profile-tabs">
              <ProfileTabs items={tabs} value={tab} />
            </div>
            <aside
              className="flex min-w-0 flex-col gap-4"
              aria-label={`About ${p.name}: trust and contact`}
            >
              <TrustPanel
                supplierName={p.name}
                verificationLevel={active ? level : "unverified"}
                supplierId={p.id}
                metrics={{
                  responseRate:
                    p.metrics?.responseRate == null
                      ? null
                      : `${Math.round(p.metrics.responseRate)}%`,
                  responseTime:
                    p.metrics?.avgResponseHours == null
                      ? null
                      : `≤ ${Math.round(p.metrics.avgResponseHours)}h`,
                  onTimeDelivery:
                    p.metrics?.onTimeRate == null ? null : `${Math.round(p.metrics.onTimeRate)}%`,
                }}
                verifiedDocuments={p.companyDocumentBadges.map((d) => d.label)}
                timeline={timelineEntries(p.verificationTimeline)}
                criteriaHref="/legal/verification-criteria"
              />
              <ContactCard
                p={p}
                signedIn={viewers.signedIn}
                buyer={viewers.buyer}
                target={target}
              />
              {/* M3 D4: only for callers who may post an RFQ (visitors, buyers with buyer.rfqs.write). */}
              {p.actions.requestQuote && chrome.postRfq ? (
                <section
                  aria-labelledby="profile-custom-rfq"
                  className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4 md:p-6"
                  data-testid="profile-custom-rfq"
                >
                  <h2 id="profile-custom-rfq" className="t-h3 text-ink">
                    Need a custom specification?
                  </h2>
                  <p className="t-body text-ink-muted">
                    Send {p.name} a request with your size, print and packing needs.
                  </p>
                  {/* Signed in: straight to the wizard with the invite pre-selected; guests: /rfq/new prompts sign-in. */}
                  <Button asChild variant="outline">
                    <Link
                      href={`${viewers.signedIn ? "/buyer/rfqs/new" : "/rfq/new"}?${new URLSearchParams({ supplier: p.id }).toString()}`}
                      data-testid="profile-custom-rfq-link"
                    >
                      Request Custom RFQ
                    </Link>
                  </Button>
                </section>
              ) : null}
            </aside>
          </div>
        </div>
      </InquiryProvider>
    </SavedItemsProvider>
  );
}

// ---- contact (BR-ACC-10) -----------------------------------------------------------------------------------------

function ContactCard({
  p,
  signedIn,
  buyer,
  target,
}: {
  p: SupplierProfileDto;
  signedIn: boolean;
  buyer: boolean;
  target: { supplier: { id: string; name: string; href: string } };
}) {
  const c = p.contact;
  const link =
    "rounded-sm text-ink underline underline-offset-2 [overflow-wrap:anywhere] focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";
  return (
    <section
      aria-labelledby="profile-contact-title"
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 md:p-6"
      data-testid="profile-contact"
      data-mode={c.mode}
    >
      <h2 id="profile-contact-title" className="t-h3 text-ink">
        {c.mode === "shown" ? "Contact details" : "Contact via Tenzen"}
      </h2>
      {c.mode === "shown" && c.person ? (
        <dl className="flex flex-col gap-2 t-body">
          <div>
            <dt className="sr-only">Contact person</dt>
            <dd className="t-body-strong text-ink">
              {c.person.name}
              {c.person.designation ? (
                <span className="font-normal text-ink-muted"> · {c.person.designation}</span>
              ) : null}
            </dd>
          </div>
          {c.person.phone ? (
            <div className="flex items-center gap-2">
              <dt>
                <Phone aria-hidden="true" size={16} className="text-ink-muted" />
                <span className="sr-only">Phone</span>
              </dt>
              <dd>
                <a href={`tel:${c.person.phone.replace(/\s+/g, "")}`} className={link}>
                  {c.person.phone}
                </a>
              </dd>
            </div>
          ) : null}
          {c.person.whatsapp ? (
            <div className="flex items-center gap-2">
              <dt>
                <MessageCircle aria-hidden="true" size={16} className="text-ink-muted" />
                <span className="sr-only">WhatsApp</span>
              </dt>
              <dd className="text-ink">{c.person.whatsapp}</dd>
            </div>
          ) : null}
          {c.person.email ? (
            <div className="flex items-center gap-2">
              <dt>
                <Mail aria-hidden="true" size={16} className="text-ink-muted" />
                <span className="sr-only">Email</span>
              </dt>
              <dd>
                <a href={`mailto:${c.person.email}`} className={link}>
                  {c.person.email}
                </a>
              </dd>
            </div>
          ) : null}
          {c.website ? (
            <div className="flex items-center gap-2">
              <dt>
                <Globe aria-hidden="true" size={16} className="text-ink-muted" />
                <span className="sr-only">Website</span>
              </dt>
              <dd>
                <a
                  href={c.website}
                  className={link}
                  rel="noopener noreferrer nofollow"
                  target="_blank"
                >
                  {c.website.replace(/^https?:\/\//, "")}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : (
        <>
          <p className="t-body text-ink-muted" data-testid="profile-contact-note">
            {!p.actions.sendInquiry
              ? "Contact details are not shown for suppliers Tenzen has not verified."
              : !signedIn
                ? "Signed-in buyers see the contact details a supplier chooses to share. You can send an inquiry through Tenzen now."
                : !buyer
                  ? "Contact details are shown to buyer accounts. Messages to suppliers go through Tenzen."
                  : `${p.name} takes messages through Tenzen. Send an inquiry and the reply arrives in your Tenzen inbox.`}
          </p>
          {!p.actions.sendInquiry ? null : !signedIn ? (
            <Button asChild variant="outline">
              <Link
                href={`/auth/sign-in?${new URLSearchParams({ next: target.supplier.href }).toString()}`}
                data-testid="profile-contact-sign-in"
              >
                Sign In to See Contact Details
              </Link>
            </Button>
          ) : (
            <SendInquiryButton target={target} variant="outline" resume={false} icon={false} />
          )}
        </>
      )}
    </section>
  );
}

// ---- tabs ----------------------------------------------------------------------------------------------------------

function SectionTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="t-h2 text-ink">
      {children}
    </h2>
  );
}

function OverviewTab({
  p,
  catalogQs,
  canAct,
}: {
  p: SupplierProfileDto;
  catalogQs: string;
  canAct: boolean;
}) {
  const facts = keyFacts(p);
  return (
    <div className="flex flex-col gap-8" data-testid="profile-overview">
      <section aria-labelledby="profile-about" className="flex flex-col gap-3">
        <SectionTitle id="profile-about">About {p.name}</SectionTitle>
        {p.about?.trim() ? (
          <p className="t-body-lg whitespace-pre-line text-ink [overflow-wrap:anywhere]">
            {p.about}
          </p>
        ) : (
          <p className="t-body text-ink-muted">
            {p.name} hasn&apos;t added a company description yet.
          </p>
        )}
      </section>
      {facts.length ? (
        <section aria-labelledby="profile-facts" className="flex flex-col gap-3">
          <SectionTitle id="profile-facts">Key facts</SectionTitle>
          <dl className="grid grid-cols-1 gap-3 md:grid-cols-2" data-testid="profile-facts">
            {facts.map((f) => (
              <div key={f.label} className="min-w-0 rounded-md border border-line bg-surface p-3">
                <dt className="t-small text-ink-muted">{f.label}</dt>
                <dd className="t-body-strong text-ink [overflow-wrap:anywhere]">{f.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {p.mainCategories.length ? (
        <section aria-labelledby="profile-categories" className="flex flex-col gap-3">
          <SectionTitle id="profile-categories">Main categories</SectionTitle>
          <ul className="flex flex-wrap gap-2">
            {p.mainCategories.map((c) => (
              <li key={c.id}>
                <Badge tone="neutral">{c.name}</Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="profile-featured" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <SectionTitle id="profile-featured">Featured products</SectionTitle>
          {p.publicProductCount > 4 ? (
            <TabLink tab="products">View all {formatCount(p.publicProductCount)} products</TabLink>
          ) : null}
        </div>
        <Suspense
          fallback={<CardGrid kind="products" label="Featured products" loading loadingCount={4} />}
        >
          <FeaturedProducts p={p} catalogQs={catalogQs} canAct={canAct} />
        </Suspense>
      </section>
    </div>
  );
}

async function FeaturedProducts({
  p,
  canAct,
}: {
  p: SupplierProfileDto;
  catalogQs: string;
  canAct: boolean;
}) {
  // The first page in the default order, independent of the Products tab state.
  const load = await loadSupplierCatalog(p.id, "");
  if (!load.ok) {
    return (
      <ErrorState
        title="We couldn't load these products"
        message="Something went wrong on our side. Reload the page in a moment."
        errorRef={load.ref}
        headingLevel={3}
      />
    );
  }
  const items = load.products.items.slice(0, 4);
  if (!items.length) {
    return (
      <p className="t-body text-ink-muted" data-testid="profile-featured-empty">
        {p.name} has no products listed on Tenzen yet.
      </p>
    );
  }
  return (
    <ProfileProductGrid
      items={items}
      supplier={{ id: p.id, name: p.name, href: profilePath(p) }}
      label={`Featured products from ${p.name}`}
      canAct={canAct}
    />
  );
}

function ProductsTab({
  p,
  catalogQs,
  q,
  canAct,
}: {
  p: SupplierProfileDto;
  catalogQs: string;
  q: Record<string, string>;
  canAct: boolean;
}) {
  return (
    <section
      aria-labelledby="profile-products"
      className="flex flex-col gap-4"
      data-testid="profile-products"
    >
      <SectionTitle id="profile-products">Products from {p.name}</SectionTitle>
      <Suspense fallback={<CardGrid kind="products" label="Products" loading loadingCount={8} />}>
        <Catalog p={p} catalogQs={catalogQs} q={q} canAct={canAct} />
      </Suspense>
    </section>
  );
}

async function Catalog({
  p,
  catalogQs,
  q,
  canAct,
}: {
  p: SupplierProfileDto;
  catalogQs: string;
  q: Record<string, string>;
  canAct: boolean;
}) {
  const load = await loadSupplierCatalog(p.id, catalogQs);
  if (!load.ok) {
    return (
      <div data-testid="profile-products-error">
        <ErrorState
          title="We couldn't load these products"
          message="Something went wrong on our side. Reload the page in a moment."
          errorRef={load.ref}
          supportHref="/help"
          headingLevel={3}
        />
      </div>
    );
  }
  const { products } = load;
  const path = profilePath(p);
  const base = (extra: Record<string, string>) => {
    const sp = new URLSearchParams({
      tab: "products",
      ...(q.pq ? { pq: q.pq } : {}),
      ...(q.psort ? { psort: q.psort } : {}),
      ...extra,
    });
    return `${path}?${sp.toString()}`;
  };
  const cats =
    (
      products.facets as
        | { categories?: { slug: string; name: string; count: number; selected: boolean }[] }
        | undefined
    )?.categories?.filter((c) => c.count > 0) ?? [];
  const filtered = !!(q.pq || q.pcategory);
  const chip =
    "t-small inline-flex min-h-9 items-center rounded-pill border px-3 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:min-h-11";
  return (
    <div className="flex flex-col gap-4">
      {load.invalidFilters ? (
        <InlineAlert tone="warning" title="Some filters in this link aren't available">
          We show all of {p.name}&apos;s products instead.
        </InlineAlert>
      ) : null}
      {p.publicProductCount > 0 ? (
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <form
            role="search"
            aria-label={`Search ${p.name} products`}
            action={path}
            method="get"
            className="flex min-w-0 flex-1 flex-col gap-2 md:flex-row md:items-end"
          >
            <input type="hidden" name="tab" value="products" />
            {q.pcategory ? <input type="hidden" name="pcategory" value={q.pcategory} /> : null}
            {q.psort ? <input type="hidden" name="psort" value={q.psort} /> : null}
            <div className="min-w-0 flex-1 md:max-w-sm">
              <FormField label="Search this supplier's products">
                <Input
                  name="pq"
                  type="search"
                  defaultValue={q.pq ?? ""}
                  maxLength={100}
                  autoComplete="off"
                />
              </FormField>
            </div>
            <Button type="submit" variant="secondary">
              <SearchIcon aria-hidden="true" size={16} />
              Search
            </Button>
          </form>
          <CatalogSort value={q.psort ?? "newest"} />
        </div>
      ) : null}
      {cats.length > 1 || q.pcategory ? (
        <nav aria-label="Product categories" data-testid="profile-product-categories">
          <ul className="flex flex-wrap gap-2">
            <li>
              <Link
                href={base({})}
                aria-current={!q.pcategory ? "page" : undefined}
                className={`${chip} ${!q.pcategory ? "border-ink bg-ink text-on-night" : "border-line bg-surface text-ink"}`}
              >
                All
              </Link>
            </li>
            {cats.map((c) => {
              const on = q.pcategory === c.slug || c.selected;
              return (
                <li key={c.slug}>
                  <Link
                    href={base({ pcategory: c.slug })}
                    aria-current={on ? "page" : undefined}
                    className={`${chip} ${on ? "border-ink bg-ink text-on-night" : "border-line bg-surface text-ink"}`}
                  >
                    {c.name} ({formatCount(c.count)})
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}
      <p role="status" className="t-small text-ink-muted" data-testid="profile-products-count">
        {formatCount(products.total)} {products.total === 1 ? "product" : "products"}
        {q.pq ? ` matching “${q.pq}”` : ""}
      </p>
      {products.items.length ? (
        <>
          <ProfileProductGrid
            items={products.items}
            supplier={{ id: p.id, name: p.name, href: path }}
            label={`Products from ${p.name}`}
            canAct={canAct}
          />
          <CatalogPagination page={products.page} pageCount={products.totalPages} />
        </>
      ) : filtered ? (
        <div data-testid="profile-products-filtered-empty">
          <EmptyState
            title="No products match"
            description="Try another word or category."
            headingLevel={3}
            action={
              <Button asChild variant="secondary">
                <Link href={`${path}?tab=products`}>Show All Products</Link>
              </Button>
            }
          />
        </div>
      ) : products.total > 0 ? (
        <EmptyState
          title="This page is past the last product"
          headingLevel={3}
          action={
            <Button asChild variant="secondary">
              <Link href={`${path}?tab=products`}>Go to the First Page</Link>
            </Button>
          }
        />
      ) : (
        <div data-testid="profile-products-empty">
          <EmptyState
            title="No products listed yet"
            description={`${p.name} hasn't published products on Tenzen yet.`}
            headingLevel={3}
            action={
              <Button asChild variant="secondary">
                <Link href="/suppliers">Browse Other Suppliers</Link>
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}

function FactoryTab({ p }: { p: SupplierProfileDto }) {
  const f = p.factory;
  const rows = [
    f.productionLines != null
      ? { label: "Production lines", value: formatCount(f.productionLines) }
      : null,
    f.monthlyCapacity
      ? {
          label: "Monthly capacity",
          value: `${formatCount(f.monthlyCapacity.quantity)} ${f.monthlyCapacity.unit}`,
        }
      : null,
    f.factoryAreaSqft
      ? { label: "Factory area", value: `${formatCount(f.factoryAreaSqft)} sq ft` }
      : null,
    f.machinery ? { label: "Machinery", value: f.machinery } : null,
    f.qcProcess ? { label: "Quality control", value: f.qcProcess } : null,
    p.exportMarkets.length
      ? { label: "Export markets", value: p.exportMarkets.map(exportMarketLabel).join(", ") }
      : null,
  ].filter((x): x is { label: string; value: string } => x !== null);
  return (
    <section
      aria-labelledby="profile-factory"
      className="flex flex-col gap-4"
      data-testid="profile-factory"
    >
      <SectionTitle id="profile-factory">Factory &amp; capabilities</SectionTitle>
      {rows.length ? (
        <dl className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {rows.map((r) => (
            <div key={r.label} className="min-w-0 rounded-md border border-line bg-surface p-3">
              <dt className="t-small text-ink-muted">{r.label}</dt>
              <dd className="t-body text-ink whitespace-pre-line [overflow-wrap:anywhere]">
                {r.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <EmptyState
          title="No factory details yet"
          description={`${p.name} hasn't added production lines, capacity or QC details yet.`}
          headingLevel={3}
        />
      )}
    </section>
  );
}

function CertificationsTab({ p }: { p: SupplierProfileDto }) {
  const certs = p.certificationBadges;
  return (
    <section
      aria-labelledby="profile-certs"
      className="flex flex-col gap-4"
      data-testid="profile-certifications"
    >
      <SectionTitle id="profile-certs">Certifications</SectionTitle>
      {certs.length ? (
        <ul className="flex flex-col gap-3">
          {certs.map((c, i) => (
            <li
              key={`${c.name}-${i}`}
              className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3 md:flex-row md:items-center md:justify-between"
              data-testid="certification-row"
            >
              <div className="flex min-w-0 items-start gap-3">
                <FileText aria-hidden="true" size={20} className="mt-0.5 shrink-0 text-ink-muted" />
                <div className="min-w-0">
                  <p className="t-body-strong text-ink [overflow-wrap:anywhere]">{c.name}</p>
                  <p className="t-small text-ink-muted">
                    {c.issuer ? <>Issued by {c.issuer}</> : "Issuer not stated"}
                    {c.expiresAt ? (
                      <>
                        {" · "}
                        {c.status === "expired" ? "Expired " : "Valid until "}
                        <DateText value={c.expiresAt} />
                      </>
                    ) : null}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={CERT_STATUS_TONE[c.status]} dot>
                  {CERT_STATUS_LABEL[c.status]}
                </Badge>
                {c.downloadUrl ? (
                  <Button asChild variant="outline" size="sm">
                    <a href={c.downloadUrl} download>
                      <Download aria-hidden="true" size={16} />
                      Download<span className="sr-only"> {c.name}</span>
                    </a>
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {p.certifications.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="t-body-strong text-ink">Listed by the supplier</h3>
          <ul className="flex flex-wrap gap-2" aria-label="Certifications listed by the supplier">
            {p.certifications.map((c) => (
              <li key={c}>
                <Badge tone="neutral">{c}</Badge>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {!certs.length && !p.certifications.length ? (
        <EmptyState
          title="No certifications yet"
          description={`${p.name} hasn't added certifications yet.`}
          headingLevel={3}
        />
      ) : null}
    </section>
  );
}

function DocumentsTab({ p }: { p: SupplierProfileDto }) {
  return (
    <section
      aria-labelledby="profile-docs"
      className="flex flex-col gap-6"
      data-testid="profile-documents"
    >
      <SectionTitle id="profile-docs">Documents</SectionTitle>
      <div className="flex flex-col gap-3">
        <h3 className="t-h3 text-ink">Catalogues and brochures</h3>
        {p.documents.length ? (
          <ul className="flex flex-col gap-2">
            {p.documents.map((d) => (
              <li
                key={d.id}
                className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3 md:flex-row md:items-center md:justify-between"
                data-testid="document-row"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <FileText
                    aria-hidden="true"
                    size={20}
                    className="mt-0.5 shrink-0 text-ink-muted"
                  />
                  <div className="min-w-0">
                    <p className="t-body-strong text-ink [overflow-wrap:anywhere]">{d.title}</p>
                    <p className="t-small text-ink-muted">
                      {DOCUMENT_KIND_LABEL[d.kind] ?? d.kind}
                      {d.sizeBytes ? ` · ${formatBytes(Number(d.sizeBytes))}` : ""}
                    </p>
                  </div>
                </div>
                <Button asChild variant="outline" size="sm">
                  <a href={d.downloadUrl} download data-testid="document-download">
                    <Download aria-hidden="true" size={16} />
                    Download<span className="sr-only"> {d.title}</span>
                  </a>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="t-body text-ink-muted" data-testid="profile-documents-empty">
            {p.name} hasn&apos;t shared a catalogue or brochure yet.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-3">
        <h3 className="t-h3 text-ink">Company documents</h3>
        {p.companyDocumentBadges.length ? (
          <>
            <ul className="flex flex-wrap gap-2" data-testid="company-document-badges">
              {p.companyDocumentBadges.map((d) => (
                <li key={d.kind}>
                  <Badge tone="success" dot>
                    {d.label}
                  </Badge>
                </li>
              ))}
            </ul>
            <p className="t-small text-ink-muted">
              Tenzen checked these documents during verification. The files themselves stay private.
            </p>
          </>
        ) : (
          <p className="t-body text-ink-muted">No company documents have been checked yet.</p>
        )}
      </div>
    </section>
  );
}

function PhotosTab({ p }: { p: SupplierProfileDto }) {
  return (
    <section
      aria-labelledby="profile-photos"
      className="flex flex-col gap-4"
      data-testid="profile-photos"
    >
      <SectionTitle id="profile-photos">Photos</SectionTitle>
      {p.photos.length ? (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {p.photos.map((ph, i) => (
            <li key={`${ph.url}-${i}`}>
              <figure className="flex flex-col gap-1">
                <PublicImage
                  src={ph.url}
                  sizes="(min-width: 1280px) 400px, (min-width: 768px) 50vw, 100vw"
                  alt={ph.caption ?? `${p.name} ${ph.kind ?? "factory"} photo ${i + 1}`}
                  loading="lazy"
                  className="aspect-[4/3] w-full rounded-md border border-line bg-slate-teal-50 object-cover"
                />
                {ph.caption ? (
                  <figcaption className="t-small text-ink-muted">{ph.caption}</figcaption>
                ) : null}
              </figure>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title="No photos yet"
          description={`${p.name} hasn't added factory or office photos yet.`}
          headingLevel={3}
        />
      )}
    </section>
  );
}
