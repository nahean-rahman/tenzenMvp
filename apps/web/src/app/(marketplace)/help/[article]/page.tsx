import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { richTextPlain } from "@tenzen/shared";
import { Badge, Breadcrumbs, Card, DateText } from "@tenzen/ui";
import { ContactCard } from "@/components/help/contact-card";
import { loadArticle } from "@/components/help/help-data";
import { HelpLoadError } from "@/components/help/help-error";
import { JsonLd } from "@/components/seo/json-ld";
import { getCurrentUser } from "@/server/guards";
import { absoluteUrl, notFoundMetadata, publicMetadata } from "@/server/seo/metadata";
import { breadcrumbJsonLd } from "@/server/seo/structured-data";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const linkClass =
  "rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ article: string }>;
}): Promise<Metadata> {
  const { article } = await params;
  if (!SLUG.test(article) || article.length > 160) return notFoundMetadata("Help Center");
  const r = await loadArticle(article);
  if (!r.ok) return notFoundMetadata("Help Center");
  // ADR-007 §3: the article's own canonical; the description is its plain-text excerpt.
  return publicMetadata({
    title: `${r.data.title} | Help Center`,
    description:
      richTextPlain(r.data.body) || `${r.data.title}: ${r.data.category} help on Tenzen.shop.`,
    canonicalPath: `/help/${r.data.slug}`,
  });
}

/**
 * `/help/:article` (WF-030, HELP-02): one published article (drafts, archived and unknown slugs are 404), labelled
 * DRAFT (D-19: seeded text restating approved rules only), with related articles from its category and the Contact
 * Support rail. The body is the server-sanitised rich text (shared allow-list).
 */
export default async function HelpArticlePage({
  params,
}: {
  params: Promise<{ article: string }>;
}) {
  const { article } = await params;
  if (!SLUG.test(article) || article.length > 160) notFound();
  const [ctx, r] = await Promise.all([getCurrentUser(), loadArticle(article)]);
  if (!r.ok && r.notFound) notFound();
  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-8 px-4 py-6 md:px-8 md:py-10"
      data-testid="help-article"
    >
      {!r.ok ? (
        <>
          <Breadcrumbs
            items={[
              { label: "Home", href: "/" },
              { label: "Help Center", href: "/help" },
              { label: "Article" },
            ]}
          />
          <HelpLoadError title="We couldn't load this article" errorRef={r.ref} headingLevel={1} />
        </>
      ) : (
        <>
          <JsonLd
            id="jsonld-breadcrumbs"
            data={breadcrumbJsonLd([
              { name: "Home", url: absoluteUrl("/") },
              { name: "Help Center", url: absoluteUrl("/help") },
              { name: r.data.title, url: absoluteUrl(`/help/${r.data.slug}`) },
            ])}
          />
          <Breadcrumbs
            items={[
              { label: "Home", href: "/" },
              { label: "Help Center", href: "/help" },
              {
                label: r.data.category,
                href: `/help?category=${encodeURIComponent(r.data.category)}`,
              },
              { label: r.data.title },
            ]}
          />
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <article className="flex min-w-0 flex-col gap-4">
              <header className="flex flex-col items-start gap-2">
                <Badge tone="warning" data-testid="draft-label">
                  Draft
                </Badge>
                <h1 className="t-h1 break-words text-ink">{r.data.title}</h1>
                <p className="t-small text-ink-muted">
                  {r.data.category} · Updated{" "}
                  <DateText value={r.data.updatedAt ?? r.data.publishedAt} />
                </p>
              </header>
              <div
                className="t-body break-words text-ink [&_a]:text-brand-orange-ink [&_a]:underline [&_h2]:mt-4 [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-6"
                data-testid="help-article-body"
                // HELP-02 returns the body through the shared rich-text allow-list (packages/shared/src/rich-text.ts).
                dangerouslySetInnerHTML={{ __html: r.data.body }}
              />
              <p className="t-small text-ink-muted">
                This article is a draft and may change before launch.
              </p>
              {r.data.related.length ? (
                <Card
                  as="section"
                  aria-labelledby="related-title"
                  className="flex flex-col gap-2"
                  data-testid="help-related"
                >
                  <h2 id="related-title" className="t-h3 text-ink">
                    Related articles
                  </h2>
                  <ul className="flex flex-col gap-1">
                    {r.data.related.map((x) => (
                      <li key={x.id}>
                        <Link
                          href={`/help/${x.slug}`}
                          className={`t-body inline-flex min-h-11 items-center md:min-h-8 ${linkClass}`}
                        >
                          {x.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              ) : null}
            </article>
            <ContactCard ctx={ctx} />
          </div>
        </>
      )}
    </div>
  );
}
