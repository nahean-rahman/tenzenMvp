import { getMarketplaceViewer } from "@/components/shell/session";
import {
  BadgeCheck,
  FileSearch,
  MapPin,
  Scale,
  Search as SearchIcon,
  ShieldCheck,
  Store,
  Wallet,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { Suspense } from "react";
import {
  Button,
  Card,
  CardGrid,
  CategoryTile,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  SectionHeader,
  Skeleton,
  formatCount,
} from "@tenzen/ui";
import { FeatureCard, StepCard } from "@/components/content/info-blocks";
import { categoryHref, categoryTileProps } from "@/components/discovery/catalog-view";
import { ActionProductGrid } from "@/components/discovery/product-card-actions";
import { SavedItemsProvider } from "@/components/discovery/save-actions";
import { loadDiscoveryViewers, loadSupplierFlags } from "@/components/discovery/supplier-data";
import { SupplierCardGrid } from "@/components/discovery/supplier-results";
import { InquiryProvider } from "@/components/inquiry";
import { HomeHero } from "@/components/home/home-hero";
import { loadHome, loadPopularSearches, type CatalogHome } from "@/components/home/home-data";
import { JsonLd } from "@/components/seo/json-ld";
import { getCurrentUser } from "@/server/guards";
import { absoluteUrl, publicMetadata } from "@/server/seo/metadata";
import { tenzenOrganizationJsonLd } from "@/server/seo/structured-data";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return publicMetadata({
    title: "Source from verified Bangladeshi manufacturers",
    description:
      "Tenzen.shop is a B2B marketplace for garments, home textiles, jute, leather and more from verified Bangladeshi manufacturers and exporters.",
    canonicalPath: "/",
  });
}

const textLink =
  "rounded-sm underline underline-offset-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/** Spec 04 §1 item 7. */
const HOW_STEPS = [
  {
    title: "Search",
    text: "Find products and verified suppliers by keyword, category or HS code.",
  },
  {
    title: "Inquire or post an RFQ",
    text: "Ask a supplier directly, or describe what you need once.",
  },
  { title: "Compare quotes", text: "Review price, MOQ, lead time and terms side by side." },
  { title: "Order & track", text: "Follow each order from acceptance to delivery." },
] as const;

/**
 * WF-001 homepage `/` (F-DISC-01). CTO decision D7: the spec 04 §1 headline, sections and order, in the wireframe's
 * visual style. Data is CATL-01 read in-process (ADR-007 §1) so every list passes the BR-DISC-05 predicate. Popular-
 * search chips (the most frequent searches of the last 30 days) and personalised categories follow BR-DISC-09
 * (approved D-31, FF_DISCOVERY_PERSONALIZATION, B-60; while off: no chips and the launch order); testimonials
 * (BR-DISC-10, FF_HOME_TESTIMONIALS) stay off. The RFQ band shows for callers who may post an RFQ (no release switch since T5-00, M5 D1). Supplier metrics show "—" while
 * FF_SUPPLIER_METRICS is off (B-23). The sections stream in behind a skeleton; the hero renders at once.
 */
export default async function HomePage() {
  const ctx = await getCurrentUser();
  const buyer = ctx?.memberships.find((m) => m.companyKind === "buyer") ?? null;
  // Save hearts (SAVE-01..03) and Send Inquiry (INQ-01, D1) on the featured product and supplier cards.
  const [viewers, flags, popular] = await Promise.all([loadDiscoveryViewers(), loadSupplierFlags(), loadPopularSearches()]);
  return (
    <SavedItemsProvider viewer={viewers.save}>
      <InquiryProvider viewer={viewers.inquiry} quoteRequestEnabled={flags.quoteRequest}>
        <div
          className="mx-auto flex w-full max-w-[1280px] flex-col gap-10 px-4 py-6 md:gap-14 md:px-8 md:py-10"
          data-testid="home-page"
        >
          <JsonLd
            id="jsonld-organization"
            data={tenzenOrganizationJsonLd({ url: absoluteUrl("/") })}
          />
          {ctx ? (
            <section
              aria-label="Your account"
              className="flex flex-col gap-3 rounded-lg border border-line bg-slate-teal-25 px-4 py-3 md:flex-row md:items-center md:justify-between"
              data-testid="home-welcome"
            >
              <p className="t-body-strong text-ink">
                Welcome back, {ctx.user.name.split(" ")[0] || ctx.user.name}
                {buyer ? (
                  <span className="font-normal text-ink-muted"> · {buyer.companyName}</span>
                ) : null}
              </p>
              <ul className="t-body flex flex-wrap gap-x-4 gap-y-1">
                {buyer ? (
                  <>
                    <li>
                      <Link href="/buyer" className={`${textLink} text-ink`}>
                        Buyer dashboard
                      </Link>
                    </li>
                    <li>
                      <Link href="/buyer/saved" className={`${textLink} text-ink`}>
                        Saved
                      </Link>
                    </li>
                    <li>
                      <Link href="/buyer/recent" className={`${textLink} text-ink`}>
                        Recently viewed
                      </Link>
                    </li>
                  </>
                ) : (
                  <li>
                    <Link href="/onboarding/buyer" className={`${textLink} text-ink`}>
                      Set up a buyer account to send inquiries
                    </Link>
                  </li>
                )}
              </ul>
            </section>
          ) : null}

          <HomeHero
            popular={popular}
            trustLine={
              <Suspense fallback={<span className="inline-block h-4 w-64 max-w-full" />}>
                <TrustLine />
              </Suspense>
            }
            footer={
              ctx ? undefined : (
                <span>
                  New to Tenzen?{" "}
                  <Link href="/auth/sign-up?type=buyer" className={`${textLink} text-on-night`}>
                    Create a buyer account
                  </Link>{" "}
                  ·{" "}
                  <Link href="/auth/sign-in" className={`${textLink} text-on-night`}>
                    Sign in
                  </Link>
                </span>
              )
            }
          />

          <Suspense fallback={<HomeSectionsSkeleton />}>
            <HomeSections />
          </Suspense>

          <section
            aria-labelledby="home-how"
            className="flex flex-col gap-4"
            data-testid="home-how"
          >
            <SectionHeader
              id="home-how"
              title="How Tenzen works"
              action={{ label: "Learn more", href: "/how-it-works" }}
            />
            <ol className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              {HOW_STEPS.map((s, i) => (
                <li key={s.title} className="min-w-0">
                  <StepCard n={i + 1} title={s.title}>
                    {s.text}
                  </StepCard>
                </li>
              ))}
            </ol>
          </section>

          <section
            aria-labelledby="home-trust"
            className="flex flex-col gap-4"
            data-testid="home-trust"
          >
            <SectionHeader
              id="home-trust"
              title="Buyer trust & verification"
              action={{ label: "Trade assurance", href: "/trade-assurance" }}
            />
            <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              <li className="min-w-0">
                <FeatureCard icon={BadgeCheck} title="Verification levels">
                  Verified, Verified Exporter and Audited Factory badges show what we checked.
                </FeatureCard>
              </li>
              <li className="min-w-0">
                <FeatureCard icon={FileSearch} title="Document checks">
                  Our team reviews each supplier&apos;s documents before a badge is given.
                </FeatureCard>
              </li>
              <li className="min-w-0">
                <FeatureCard icon={Scale} title="Dispute resolution">
                  Tenzen staff review disputes with both sides of the order.
                </FeatureCard>
              </li>
              <li className="min-w-0">
                <FeatureCard icon={Wallet} title="Payment clearance on delivery">
                  Clearance is tracked after you confirm delivery and held while a dispute is open.
                </FeatureCard>
              </li>
            </ul>
          </section>

          <Suspense fallback={null}>
            <RfqBand />
          </Suspense>

          <section
            aria-labelledby="home-sell"
            className="flex flex-col gap-4 rounded-xl border border-line bg-orange-tint-200 p-4 md:flex-row md:items-center md:justify-between md:p-8"
            data-testid="home-sell"
          >
            <div className="flex max-w-2xl flex-col gap-2">
              <h2 id="home-sell" className="t-h2 text-ink">
                Are you a Bangladeshi manufacturer?
              </h2>
              <p className="t-body text-ink">
                Register your company, complete verification and reach buyers in the USA, EU and
                Bangladesh.
              </p>
            </div>
            <Button asChild variant="primary">
              <Link href="/sell" data-testid="home-sell-cta">
                <Store aria-hidden="true" size={16} />
                Become a Supplier
              </Link>
            </Button>
          </section>
        </div>
      </InquiryProvider>
    </SavedItemsProvider>
  );
}

async function TrustLine() {
  const home = await loadHome();
  if (!home.ok) return null;
  const s = home.data.stats;
  const plural = (n: number, one: string, many: string) =>
    `${formatCount(n)} ${n === 1 ? one : many}`;
  return (
    <span data-testid="home-trust-line">
      {plural(s.verifiedSuppliers, "verified supplier", "verified suppliers")} ·{" "}
      {plural(s.liveProducts, "product", "products")}
      {s.buyerCountries > 0 ? (
        <> · Buyers in {plural(s.buyerCountries, "country", "countries")}</>
      ) : null}
    </span>
  );
}

function HomeSectionsSkeleton() {
  return (
    <div className="flex flex-col gap-10 md:gap-14" data-testid="home-loading">
      {["Main categories", "Featured products", "Verified suppliers"].map((label) => (
        <div key={label} className="flex flex-col gap-4">
          <Skeleton className="h-7 w-56" />
          <CardGrid
            kind={
              label === "Featured products"
                ? "products"
                : label === "Main categories"
                  ? "categories"
                  : "suppliers"
            }
            label={label}
            loading
            loadingCount={label === "Verified suppliers" ? 3 : 6}
          />
        </div>
      ))}
    </div>
  );
}

async function HomeSections() {
  const home = await loadHome();
  if (!home.ok) {
    return (
      <div data-testid="home-error">
        <ErrorState
          title="We couldn't load the marketplace"
          message="Categories, products and suppliers didn't load. Reload the page in a moment, or search above."
          errorRef={home.ref}
          supportHref="/help"
        />
      </div>
    );
  }
  return <Sections data={home.data} />;
}

function Sections({ data }: { data: CatalogHome }) {
  const rootHref = (slug: string) => `/c/${slug}`;
  return (
    <>
      <section
        id="categories"
        aria-labelledby="home-categories"
        className="flex scroll-mt-24 flex-col gap-4"
        data-testid="home-categories"
      >
        <SectionHeader id="home-categories" title="Browse by category" />
        {data.categories.length === 0 ? (
          <EmptyState
            title="No categories yet"
            description="Categories appear here as soon as they are published."
            headingLevel={3}
          />
        ) : (
          <CardGrid kind="categories" label="Main categories">
            {data.categories.map((c) => (
              <CategoryTile key={c.id} {...categoryTileProps({ ...c, href: rootHref(c.slug) })} />
            ))}
          </CardGrid>
        )}
      </section>

      <section
        aria-labelledby="home-featured"
        className="flex flex-col gap-4"
        data-testid="home-featured"
      >
        <SectionHeader
          id="home-featured"
          title="Featured products"
          action={{ label: "View All", href: "/search?type=products" }}
        />
        {data.featuredProducts.length === 0 ? (
          <div data-testid="home-featured-empty">
            <EmptyState
              icon={<SearchIcon size={24} />}
              title="No featured products right now"
              description="Browse every live product from verified suppliers instead."
              headingLevel={3}
              action={
                <Button asChild variant="secondary">
                  <Link href="/search?type=products">Browse Products</Link>
                </Button>
              }
            />
          </div>
        ) : (
          <ActionProductGrid items={data.featuredProducts} label="Featured products" />
        )}
      </section>

      <section
        aria-labelledby="home-suppliers"
        className="flex flex-col gap-4"
        data-testid="home-suppliers"
      >
        <SectionHeader
          id="home-suppliers"
          title="Verified suppliers"
          action={{ label: "View All Suppliers", href: "/suppliers" }}
        />
        {data.verifiedSuppliers.length === 0 ? (
          <div data-testid="home-suppliers-empty">
            <EmptyState
              icon={<ShieldCheck size={24} />}
              title="No verified suppliers yet"
              description="Suppliers appear here once our team has checked their documents."
              headingLevel={3}
            />
          </div>
        ) : (
          <SupplierCardGrid
            items={data.verifiedSuppliers}
            label="Verified suppliers"
            testId="home-suppliers-list"
          />
        )}
      </section>

      <section aria-labelledby="home-hubs" className="flex flex-col gap-4" data-testid="home-hubs">
        <SectionHeader
          id="home-hubs"
          title="Popular sourcing destinations"
          subtitle="Bangladesh's manufacturing hubs."
        />
        <CardGrid kind="categories" label="Sourcing destinations">
          {data.sourcingHubs.map((h) => (
            <HubTile key={h.key} hub={h} />
          ))}
        </CardGrid>
      </section>

      <section
        aria-labelledby="home-recommended"
        className="flex flex-col gap-4"
        data-testid="home-recommended"
      >
        <SectionHeader id="home-recommended" title="Recommended categories" />
        <ul className="flex flex-wrap gap-2">
          {data.recommendedCategories.map((c) => (
            <li key={c.id}>
              <Link
                href={categoryHref([c])}
                className="t-body inline-flex min-h-11 items-center rounded-pill border border-line bg-surface-raised px-4 text-ink hover:border-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent md:min-h-10"
              >
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function HubTile({ hub }: { hub: CatalogHome["sourcingHubs"][number] }) {
  const p = new URLSearchParams({ type: "products", district: hub.filter.district });
  return (
    <Link
      href={`/search?${p.toString()}`}
      className="flex h-full min-h-11 items-center gap-3 rounded-lg border border-line bg-surface px-3 py-3 text-ink shadow-card hover:shadow-raised focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
      data-testid="home-hub"
    >
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-slate-teal-700"
      >
        <MapPin size={18} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="t-body-strong [overflow-wrap:anywhere]">{hub.label}</span>
        <span className="t-small text-ink-muted">
          {formatCount(hub.productCount)} {hub.productCount === 1 ? "product" : "products"}
        </span>
      </span>
    </Link>
  );
}

/** Spec 04 §1 item 9. Unconditional since the M3 release switch was removed (T5-00, M5 D1). */
async function RfqBand() {
  const chrome = await getMarketplaceViewer();
  // M3 D4: only for callers who may post an RFQ (visitors get the sign-in prompt; buyers need buyer.rfqs.write).
  if (!chrome.postRfq) return null;
  return (
    <section
      aria-labelledby="home-rfq"
      className="flex flex-col gap-4 rounded-xl bg-night-deep p-4 text-on-night md:p-8"
      data-testid="home-rfq"
    >
      <h2 id="home-rfq" className="t-h2 text-on-night">
        Tell us what you need. Get quotes in 24h
      </h2>
      <Card tone="raised" className="text-ink">
        <form
          action="/rfq/new"
          method="get"
          className="grid grid-cols-1 gap-4 md:grid-cols-[2fr_1fr_1fr_auto] md:items-end"
        >
          {/* `q` is the wizard's Product name prefill (the same param the M2 "Post RFQ" links use). */}
          <FormField label="Product">
            <Input name="q" maxLength={200} />
          </FormField>
          <FormField label="Quantity">
            <Input name="quantity" inputMode="numeric" maxLength={12} />
          </FormField>
          <FormField label="Destination">
            <Input name="destination" maxLength={80} />
          </FormField>
          <Button type="submit" variant="primary">
            Post an RFQ
          </Button>
        </form>
      </Card>
    </section>
  );
}
