import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { Badge, Breadcrumbs, InlineAlert } from "@tenzen/ui";
import {
  DRAFT_LABEL,
  LEGAL_DOCS,
  LEGAL_DRAFT_BANNER,
  legalDoc,
} from "@/components/content/legal-docs";
import { legalMetadata, legalTextApproved } from "@/server/legal";
import { notFoundMetadata } from "@/server/seo/metadata";

type Params = { params: Promise<{ doc: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const doc = legalDoc((await params).doc);
  if (!doc) return notFoundMetadata();
  return legalMetadata({
    title: doc.title,
    description: `${doc.title} (draft placeholder, not legal advice): ${doc.scope}.`,
    canonicalPath: `/legal/${doc.slug}`,
  });
}

/**
 * `/legal/:doc` policy pages (spec 03). D-19: placeholders marked "DRAFT – not legal advice" until the founder
 * supplies approved texts; the page says so instead of showing invented terms. Unknown docs are a 404 (WF-122).
 * SEO-17: the DRAFT banner shows in every environment, production included, until LEGAL_TEXT_APPROVED is true.
 */
export default async function LegalDocPage({ params }: Params) {
  const doc = legalDoc((await params).doc);
  if (!doc) notFound();
  const draft = !legalTextApproved();
  return (
    <article
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6 px-4 py-6 md:px-8 md:py-10"
      data-testid="legal-page"
      data-doc={doc.slug}
    >
      <Breadcrumbs
        items={[{ label: "Home", href: "/" }, { label: "Policies" }, { label: doc.title }]}
      />
      <header className="flex flex-col items-start gap-3">
        {draft ? (
          <Badge tone="warning" data-testid="draft-label">
            {DRAFT_LABEL}
          </Badge>
        ) : null}
        <h1 className="t-h1 text-ink">{doc.title}</h1>
      </header>
      {draft ? (
        <div data-testid="legal-draft-banner">
          <InlineAlert tone="warning" title={LEGAL_DRAFT_BANNER}>
            This is a draft placeholder. The final {doc.title} has not been approved or published
            yet. This page will set out {doc.scope}. Nothing on this page is legal advice or part of
            any agreement.
          </InlineAlert>
        </div>
      ) : null}
      <section aria-labelledby="other-policies" className="flex flex-col gap-2">
        <h2 id="other-policies" className="t-h3 text-ink">
          Other policies
        </h2>
        <ul className="flex flex-col gap-1">
          {LEGAL_DOCS.filter((d) => d.slug !== doc.slug).map((d) => (
            <li key={d.slug}>
              <Link
                href={`/legal/${d.slug}`}
                className="t-body inline-flex min-h-11 items-center rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent md:min-h-8"
              >
                {d.title}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <p className="t-body text-ink-muted">
        Questions in the meantime? Visit the{" "}
        <Link href="/help" className="text-brand-orange-ink underline underline-offset-2">
          Help Center
        </Link>
        .
      </p>
    </article>
  );
}
