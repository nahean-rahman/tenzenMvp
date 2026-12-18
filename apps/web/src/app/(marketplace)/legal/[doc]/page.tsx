import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { Badge, Breadcrumbs, InlineAlert } from "@tenzen/ui";
import {
  DRAFT_LABEL,
  LEGAL_DOCS,
  LEGAL_DRAFT_BANNER,
  legalDoc,
} from "@/components/content/legal-docs";
import { LEGAL_EFFECTIVE_DATE, legalText, type LegalBlock } from "@/components/content/legal";
import { legalMetadata, legalTextApproved } from "@/server/legal";
import { notFoundMetadata } from "@/server/seo/metadata";

type Params = { params: Promise<{ doc: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const doc = legalDoc((await params).doc);
  if (!doc) return notFoundMetadata();
  return legalMetadata({
    title: doc.title,
    description: `Tenzen.shop ${doc.title}: ${doc.scope}.`,
    canonicalPath: `/legal/${doc.slug}`,
  });
}

const LINK =
  "rounded-sm text-brand-orange-ink underline underline-offset-2 hover:text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/** `[label](/path)` and `[label](#id)` become links; every other bracketed token is a placeholder, shown as written. */
const INLINE_LINK = /\[([^\]]+)\]\(((?:\/|#)[^)\s]*)\)/g;

function Inline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE_LINK)) {
    const [whole, label, href] = m;
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      href!.startsWith("#") ? (
        <a key={m.index} href={href} className={LINK}>
          {label}
        </a>
      ) : (
        <Link key={m.index} href={href!} className={LINK}>
          {label}
        </Link>
      ),
    );
    last = m.index + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

function Block({ block }: { block: LegalBlock }) {
  if (typeof block === "string") {
    return (
      <p className="t-body text-ink">
        <Inline text={block} />
      </p>
    );
  }
  if ("list" in block) {
    return (
      <ul className="t-body flex list-disc flex-col gap-2 pl-6 text-ink">
        {block.list.map((item) => (
          <li key={item}>
            <Inline text={item} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <dl className="flex flex-col divide-y divide-line rounded-md border border-line">
      {block.rows.map((r) => (
        <div
          key={r.term}
          className="flex flex-col gap-1 p-3 md:grid md:grid-cols-[minmax(0,14rem)_1fr] md:gap-4"
        >
          <dt className="t-body-strong break-words text-ink">{r.term}</dt>
          <dd className="t-body text-ink">
            <Inline text={r.detail} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * `/legal/:doc` policy pages (spec 03). Each page renders its full draft text (components/content/legal). SEO-17 /
 * D-19: until LEGAL_TEXT_APPROVED is true the "DRAFT – not approved" banner shows in every environment, production
 * included, the title carries "(Draft)" and the page is noindex. Unknown docs are a 404 (WF-122).
 */
export default async function LegalDocPage({ params }: Params) {
  const doc = legalDoc((await params).doc);
  const text = doc ? legalText(doc.slug) : null;
  if (!doc || !text) notFound();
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
      <header className="flex max-w-3xl flex-col items-start gap-3">
        {draft ? (
          <Badge tone="warning" data-testid="draft-label">
            {DRAFT_LABEL}
          </Badge>
        ) : null}
        <h1 className="t-h1 text-ink">{doc.title}</h1>
        <p className="t-small text-ink-muted" data-testid="legal-effective-date">
          Effective date: {LEGAL_EFFECTIVE_DATE}
        </p>
        <p className="t-body-lg text-ink-muted">{text.summary}</p>
      </header>
      {draft ? (
        <div data-testid="legal-draft-banner" className="max-w-3xl">
          <InlineAlert tone="warning" title={LEGAL_DRAFT_BANNER}>
            This {doc.title} is a draft. It has not been approved or published yet, so it is not
            part of any agreement and is not legal advice. Text in square brackets will be completed
            on approval.
          </InlineAlert>
        </div>
      ) : null}
      <nav aria-labelledby="legal-contents-h" className="max-w-3xl" data-testid="legal-contents">
        <h2 id="legal-contents-h" className="t-h3 text-ink">
          On this page
        </h2>
        <ol className="t-body mt-2 flex list-decimal flex-col gap-1 pl-6">
          {text.sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className={LINK}>
                {s.heading}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <div className="flex max-w-3xl flex-col gap-8" data-testid="legal-body">
        {text.sections.map((s, i) => (
          <section
            key={s.id}
            id={s.id}
            aria-labelledby={`${s.id}-h`}
            className="flex scroll-mt-24 flex-col gap-3"
          >
            <h2 id={`${s.id}-h`} className="t-h2 text-ink">
              {i + 1}. {s.heading}
            </h2>
            {s.blocks.map((b, j) => (
              <Block key={j} block={b} />
            ))}
          </section>
        ))}
      </div>
      <section
        aria-labelledby="other-policies"
        className="flex flex-col gap-2 border-t border-line pt-6"
      >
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
          <li>
            <Link
              href="/legal/verification-criteria"
              className="t-body inline-flex min-h-11 items-center rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent md:min-h-8"
            >
              Verification Criteria
            </Link>
          </li>
        </ul>
      </section>
      <p className="t-body text-ink-muted">
        Questions? Visit the{" "}
        <Link href="/help" className="text-brand-orange-ink underline underline-offset-2">
          Help Center
        </Link>
        .
      </p>
    </article>
  );
}
