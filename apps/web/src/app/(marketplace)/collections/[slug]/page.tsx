import { getMarketplaceViewer } from "@/components/shell/session";
import { ArrowRight, FileText, Package } from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import {
  Badge,
  Breadcrumbs,
  Button,
  DateText,
  EmptyState,
  SectionHeader,
  formatCount,
} from "@tenzen/ui";
import type { SearchParams } from "@/components/discovery/category-data";
import { loadCollection, loadHubFlags, type CollectionDto } from "@/components/discovery/hub-data";
import { LinkPagination } from "@/components/discovery/link-pagination";
import { ActionProductGrid } from "@/components/discovery/product-card-actions";
import { SavedItemsProvider } from "@/components/discovery/save-actions";
import { loadDiscoveryViewers } from "@/components/discovery/supplier-data";
import { InquiryProvider } from "@/components/inquiry";
import { failPublicPageLoad } from "@/server/seo/load-failure";
import {
  absoluteUrl,
  loadErrorMetadata,
  notFoundMetadata,
  publicMetadata,
} from "@/server/seo/metadata";
import { breadcrumbJsonLd } from "@/server/seo/structured-data";
import { PublicImage } from "@/components/discovery/public-image";
import { JsonLd } from "@/components/seo/json-ld";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> };

const one = (v: string | string[] | undefined) =>
  typeof v === "string" && v !== "" ? v : undefined;

async function read(props: Props) {
  const [{ slug }, sp] = await Promise.all([props.params, props.searchParams]);
  const page = one(sp.page);
  const currency = one(sp.currency);
  return { slug, page, currency, load: await loadCollection(slug, page, currency) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { slug, page, currency, load } = await read(props);
  if (load.kind === "not_found") return notFoundMetadata("Collection not found");
  if (load.kind === "error") return loadErrorMetadata();
  const c = load.collection;
  const path = `/collections/${slug}`;
  const n = page && /^\d+$/.test(page) ? Number(page) : 1;
  // SEO-04: a page past the last product (empty, or an out-of-range number served as page 1) is `noindex, follow` with
  // the bare canonical, not an indexable soft 404 or a duplicate of page 1.
  const pastEnd = (c.items.length === 0 && c.total > 0) || c.page !== n;
  return publicMetadata({
    title: c.title,
    description:
      c.description?.trim() ||
      `${c.title}: ${formatCount(c.total)} products from verified Bangladeshi manufacturers and exporters.`,
    canonicalPath: n > 1 && !pastEnd ? `${path}?page=${n}` : path,
    noindexFollow: !!currency || pastEnd,
    page: pastEnd ? 1 : n,
    // SEO-06: the collection banner when it has one (else the site default).
    image: c.bannerUrl ? { url: c.bannerUrl, alt: c.title } : null,
  });
}

/**
 * WF-010 featured collection `/collections/:slug` (F-DISC-10, D-10; proposed BR-DISC-15 behind FF_COLLECTIONS, on in
 * staging, B-62). CATL-08 hero, the collection's public products (BR-DISC-05; empty allowed) with Save and Send
 * Inquiry, numbered pages, and "More Collections" (other served collections). 404 while the flag is off and for a
 * draft, archived, out-of-window or unknown collection. "Post an RFQ" only while FF_RELEASE_M3_QUOTING is on (D2).
 * The wireframe's sub-theme tiles ("Eco Retail Bags" …) have no data source and are not drawn.
 */
export default async function CollectionPage(props: Props) {
  const { slug, load } = await read(props);
  if (load.kind === "not_found") notFound();
  // SEO-03: a load failure answers 500 (app/error.tsx), never a 200 error state.
  if (load.kind === "error") failPublicPageLoad("Collection", load.ref);
  const c = load.collection;
  const path = `/collections/${slug}`;
  const [viewers, flags, chrome] = await Promise.all([
    loadDiscoveryViewers(),
    loadHubFlags(),
    getMarketplaceViewer(),
  ]);
  const pastEnd = c.items.length === 0 && c.total > 0;

  return (
    <SavedItemsProvider viewer={viewers.save}>
      <InquiryProvider viewer={viewers.inquiry} quoteRequestEnabled={flags.quoteRequest}>
        <div
          className="mx-auto flex w-full max-w-[1280px] flex-col gap-8 px-4 py-6 md:px-8 md:py-10"
          data-testid="collection-page"
          data-collection={c.slug}
        >
          <JsonLd
            id="jsonld-breadcrumbs"
            data={breadcrumbJsonLd([
              { name: "Home", url: absoluteUrl("/") },
              { name: c.title, url: absoluteUrl(path) },
            ])}
          />
          <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: c.title }]} />

          <header
            className="grid grid-cols-1 overflow-hidden rounded-xl bg-slate-teal-100 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]"
            data-testid="collection-hero"
          >
            <div className="flex min-w-0 flex-col gap-3 p-4 md:p-8">
              <p>
                <Badge tone="action">Featured Collection</Badge>
              </p>
              <h1 className="t-h1 text-ink [overflow-wrap:anywhere]">{c.title}</h1>
              {c.description ? (
                <p className="t-body-lg max-w-2xl text-ink">{c.description}</p>
              ) : null}
              <p className="t-body text-ink" data-testid="collection-count">
                <strong>{formatCount(c.total)}</strong> {c.total === 1 ? "product" : "products"}
                {c.endsAt ? (
                  <>
                    {" · "}Available until <DateText value={c.endsAt} />
                  </>
                ) : null}
              </p>
              <div className="mt-2 flex flex-col gap-2 md:flex-row">
                {c.total > 0 ? (
                  <Button asChild variant="primary">
                    <a href="#collection-products" data-testid="collection-shop">
                      Shop the Collection
                      <ArrowRight aria-hidden="true" size={16} />
                    </a>
                  </Button>
                ) : null}
                {flags.rfq && chrome.postRfq ? (
                  <Button asChild variant="secondary">
                    <Link href="/rfq/new" data-testid="collection-post-rfq">
                      <FileText aria-hidden="true" size={16} />
                      Post an RFQ
                    </Link>
                  </Button>
                ) : null}
              </div>
            </div>
            {c.bannerUrl ? (
              <div className="min-h-40 bg-slate-teal-50">
                <PublicImage
                  src={c.bannerUrl}
                  sizes="(min-width: 1280px) 1232px, 100vw"
                  alt=""
                  loading="eager"
                  fetchPriority="high"
                  className="size-full max-h-80 object-cover"
                />
              </div>
            ) : null}
          </header>

          <section aria-labelledby="collection-products" className="flex flex-col gap-4">
            <h2 id="collection-products" className="t-h2 scroll-mt-32 text-ink" tabIndex={-1}>
              Products in this Collection
            </h2>
            {c.total === 0 ? (
              <div data-testid="collection-empty">
                <EmptyState
                  icon={<Package size={24} />}
                  title="No products in this collection right now"
                  description="The products picked for this collection aren't available at the moment. Browse the marketplace instead."
                  headingLevel={3}
                  action={
                    <Button asChild variant="secondary">
                      <Link href="/search?type=products">Browse Products</Link>
                    </Button>
                  }
                />
              </div>
            ) : pastEnd ? (
              <div data-testid="collection-past-end">
                <EmptyState
                  title="This page is past the last product"
                  description={`This collection has ${formatCount(c.total)} products.`}
                  headingLevel={3}
                  action={
                    <Button asChild variant="secondary">
                      <Link href={path}>Go to the First Page</Link>
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="flex flex-col gap-6" data-testid="collection-products-list">
                <ActionProductGrid items={c.items} label={`Products in ${c.title}`} />
                <LinkPagination
                  path={path}
                  query=""
                  page={c.page}
                  pageCount={c.totalPages}
                  label={`${c.title} pages`}
                />
              </div>
            )}
          </section>

          {c.more.length ? <MoreCollections more={c.more} /> : null}
        </div>
      </InquiryProvider>
    </SavedItemsProvider>
  );
}

function MoreCollections({ more }: { more: CollectionDto["more"] }) {
  return (
    <section
      aria-labelledby="more-collections"
      className="flex flex-col gap-4"
      data-testid="more-collections"
    >
      <SectionHeader id="more-collections" title="More Collections" />
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {more.map((m) => (
          <li key={m.slug} className="min-w-0">
            <Link
              href={`/collections/${m.slug}`}
              className="group/col flex h-full flex-col overflow-hidden rounded-lg border border-line bg-surface text-ink shadow-card hover:shadow-raised focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
            >
              <span className="block aspect-[16/9] w-full overflow-hidden bg-slate-teal-100">
                {m.bannerUrl ? (
                  <PublicImage
                    src={m.bannerUrl}
                    sizes="(min-width: 1280px) 300px, (min-width: 768px) 50vw, 100vw"
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                  />
                ) : null}
              </span>
              <span className="flex flex-1 flex-col gap-1 p-4">
                <span className="t-label-caps text-ink-muted">Collection</span>
                <span className="t-h3 [overflow-wrap:anywhere] group-hover/col:underline">
                  {m.title}
                </span>
                {m.description ? (
                  <span className="t-small line-clamp-2 text-ink-muted">{m.description}</span>
                ) : null}
                <span className="t-small mt-auto text-ink-muted">
                  {formatCount(m.productCount)} {m.productCount === 1 ? "product" : "products"}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
