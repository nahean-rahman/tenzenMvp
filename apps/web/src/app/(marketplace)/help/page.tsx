import {
  ArrowRight,
  FileText,
  Search,
  ShieldCheck,
  ShoppingBag,
  Truck,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { Badge, Breadcrumbs, Button, Card, EmptyState, Input } from "@tenzen/ui";
import { ContactCard } from "@/components/help/contact-card";
import { loadArticles } from "@/components/help/help-data";
import { HelpLoadError } from "@/components/help/help-error";
import { getCurrentUser } from "@/server/guards";
import { publicMetadata } from "@/server/seo/metadata";

/** ADR-007 §3–§4: `/help` is canonical; a search, category or cursor view is `noindex, follow` with that canonical. */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const sp = await searchParams;
  return publicMetadata({
    title: "Help Center",
    description:
      "Answers about RFQs and quotations, orders, shipping and delivery, and supplier verification on Tenzen.shop, plus how to contact support.",
    canonicalPath: "/help",
    noindexFollow: Object.values(sp).some((v) => v !== undefined && v !== ""),
  });
}
export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;

/**
 * WF-030 category cards. Names come from HELP-01 `categories` (published articles only); these are only the icon and
 * one-line description for the known categories ("Orders & order requests" replaces the wireframe's "Orders & Buy
 * Now", D-01). Unknown categories still show, with a generic icon.
 */
const CATEGORY_META: Record<string, { icon: LucideIcon; description: string }> = {
  "RFQs & Quotations": {
    icon: FileText,
    description: "Posting RFQs, comparing and awarding quotes.",
  },
  "Orders & order requests": {
    icon: ShoppingBag,
    description: "Order statuses, cancellations and acceptance.",
  },
  "Shipping & Delivery": { icon: Truck, description: "Tracking, ETA and delivery confirmation." },
  "Verification & Trust": { icon: ShieldCheck, description: "What the verification levels mean." },
};

const linkClass =
  "rounded-sm text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

function first(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  const t = s?.trim();
  return t ? t : undefined;
}

function helpHref(params: {
  q?: string | undefined;
  category?: string | undefined;
  cursor?: string | undefined;
}) {
  const p = new URLSearchParams();
  if (params.q) p.set("q", params.q);
  if (params.category) p.set("category", params.category);
  if (params.cursor) p.set("cursor", params.cursor);
  const s = p.toString();
  return s ? `/help?${s}` : "/help";
}

/**
 * `/help` Help Center (WF-030; replaces the M0 placeholder): search (`?q=`), category browse (`?category=`), the FAQ
 * block (articles tagged `faq`, else the newest articles) and the Contact Support rail. Every article comes from
 * HELP-01 (published only) and is seeded DRAFT text (D-19), so the page keeps its Draft label. Works without client
 * JavaScript: search is a GET form and pages are links.
 */
export default async function HelpCenterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = first(sp.q)?.slice(0, 200);
  const category = first(sp.category)?.slice(0, 80);
  const cursor = first(sp.cursor)?.slice(0, 512);
  const browsing = !!(q || category);

  const [ctx, list, faq] = await Promise.all([
    getCurrentUser(),
    loadArticles({
      ...(q ? { q } : {}),
      ...(category ? { category } : {}),
      ...(cursor ? { cursor } : {}),
      limit: PAGE_SIZE,
    }),
    browsing ? Promise.resolve(null) : loadArticles({ tag: "faq", limit: 6 }),
  ]);

  const faqItems =
    faq?.ok && faq.data.items.length ? faq.data.items : list.ok ? list.data.items.slice(0, 6) : [];
  const faqTitle =
    faq?.ok && faq.data.items.length ? "Frequently Asked Questions" : "Latest articles";

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-8 px-4 py-6 md:px-8 md:py-10"
      data-testid="help-center"
    >
      <Breadcrumbs
        items={
          browsing
            ? [
                { label: "Home", href: "/" },
                { label: "Help Center", href: "/help" },
                { label: category ?? "Search" },
              ]
            : [{ label: "Home", href: "/" }, { label: "Help Center" }]
        }
      />
      <section className="flex flex-col items-start gap-4 rounded-xl bg-slate-teal-100 p-5 md:p-10">
        <Badge tone="warning" data-testid="draft-label">
          Draft
        </Badge>
        <h1 className="t-h1 text-ink">Help Center</h1>
        <p className="t-body-lg text-ink">
          How can we help? Help articles are drafts while our policies are being finalised.
        </p>
        <form
          action="/help"
          method="get"
          role="search"
          aria-label="Search help articles"
          className="flex w-full max-w-2xl flex-col gap-2 md:flex-row"
          data-testid="help-search"
        >
          <label htmlFor="help-q" className="sr-only">
            Search help articles
          </label>
          <div className="min-w-0 flex-1">
            <Input
              id="help-q"
              name="q"
              type="search"
              defaultValue={q ?? ""}
              maxLength={200}
              placeholder="Search help articles, e.g. “confirm delivery”"
              prefix={<Search aria-hidden="true" size={16} />}
            />
          </div>
          <Button type="submit" variant="primary">
            Search
          </Button>
        </form>
      </section>

      {!list.ok ? (
        <HelpLoadError title="We couldn't load the help articles" errorRef={list.ref} />
      ) : browsing ? (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <section
            aria-labelledby="help-results-title"
            className="flex min-w-0 flex-col gap-4"
            data-testid="help-results"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="help-results-title" className="t-h2 text-ink">
                {category && !q ? category : q ? `Results for “${q}”` : "Articles"}
              </h2>
              <Link
                href="/help"
                className={`t-body inline-flex min-h-11 items-center underline md:min-h-8 ${linkClass}`}
              >
                Clear search
              </Link>
            </div>
            {category && q ? <p className="t-body text-ink-muted">In {category}</p> : null}
            {list.data.items.length === 0 ? (
              <div data-testid="help-empty">
                <EmptyState
                  title="No articles found"
                  description="Try other words, browse a category, or contact support."
                  headingLevel={3}
                  action={
                    <Button asChild variant="secondary">
                      <Link href="/help">Browse All Topics</Link>
                    </Button>
                  }
                />
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {list.data.items.map((a) => (
                  <li key={a.id}>
                    <Card className="flex flex-col gap-1" data-testid="help-article-result">
                      <Link href={`/help/${a.slug}`} className={`t-h3 break-words ${linkClass}`}>
                        {a.title}
                      </Link>
                      <span className="t-small text-ink-muted">{a.category}</span>
                      <p className="t-body break-words text-ink-muted">{a.excerpt}</p>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
            {cursor || list.data.nextCursor ? (
              <nav aria-label="Result pages" className="flex flex-wrap justify-between gap-3">
                {cursor ? (
                  <Link
                    href={helpHref({ q, category })}
                    className={`t-body inline-flex min-h-11 items-center underline ${linkClass}`}
                  >
                    First page
                  </Link>
                ) : (
                  <span />
                )}
                {list.data.nextCursor ? (
                  <Link
                    href={helpHref({ q, category, cursor: list.data.nextCursor })}
                    rel="next"
                    className={`t-body inline-flex min-h-11 items-center underline ${linkClass}`}
                  >
                    More articles
                  </Link>
                ) : null}
              </nav>
            ) : null}
          </section>
          <ContactCard ctx={ctx} />
        </div>
      ) : (
        <>
          <section aria-labelledby="help-topics-title" className="flex flex-col gap-4">
            <h2 id="help-topics-title" className="t-h2 text-ink">
              Browse by topic
            </h2>
            {list.data.categories.length === 0 ? (
              <div data-testid="help-empty">
                <EmptyState
                  title="No help articles yet"
                  description="Articles will appear here once they are published. You can still contact support."
                  headingLevel={3}
                />
              </div>
            ) : (
              <ul
                className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4"
                data-testid="help-categories"
              >
                {list.data.categories.map((c) => {
                  const meta = CATEGORY_META[c.name];
                  const Icon = meta?.icon ?? FileText;
                  return (
                    <li key={c.name}>
                      <Card
                        className="relative flex h-full flex-col gap-2 focus-within:shadow-focus"
                        data-testid="help-category"
                      >
                        <span className="inline-flex size-10 items-center justify-center rounded-md bg-slate-teal-100 text-slate-teal-700">
                          <Icon aria-hidden="true" size={20} />
                        </span>
                        <h3 className="t-body-strong text-ink">
                          <Link
                            href={helpHref({ category: c.name })}
                            className="outline-none after:absolute after:inset-0 after:content-[''] hover:text-brand-orange-ink"
                          >
                            {c.name}
                          </Link>
                        </h3>
                        {meta ? <p className="t-small text-ink-muted">{meta.description}</p> : null}
                        <span className="t-small mt-auto inline-flex items-center gap-1 text-brand-orange-ink">
                          {c.articleCount} {c.articleCount === 1 ? "article" : "articles"}
                          <ArrowRight aria-hidden="true" size={14} />
                        </span>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <section
              aria-labelledby="help-faq-title"
              className="flex min-w-0 flex-col gap-4"
              data-testid="help-faq"
            >
              <h2 id="help-faq-title" className="t-h2 text-ink">
                {faqTitle}
              </h2>
              {faqItems.length === 0 ? (
                <p className="t-body text-ink-muted">No articles have been published yet.</p>
              ) : (
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface-raised">
                  {faqItems.map((a, i) => (
                    <details
                      key={a.id}
                      className="group"
                      open={i === 0}
                      data-testid="help-faq-item"
                    >
                      <summary className="t-body-strong flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent [&::-webkit-details-marker]:hidden">
                        <span className="min-w-0 break-words">{a.title}</span>
                        <ArrowRight
                          aria-hidden="true"
                          size={16}
                          className="shrink-0 transition-transform group-open:rotate-90"
                        />
                      </summary>
                      <div className="flex flex-col gap-2 px-4 pb-4">
                        <p className="t-body break-words text-ink-muted">{a.excerpt}</p>
                        <Link
                          href={`/help/${a.slug}`}
                          className={`t-body inline-flex min-h-11 items-center underline md:min-h-8 ${linkClass}`}
                        >
                          Read the full article<span className="sr-only">: {a.title}</span>
                        </Link>
                      </div>
                    </details>
                  ))}
                </div>
              )}
            </section>
            <ContactCard ctx={ctx} />
          </div>
        </>
      )}
    </div>
  );
}
