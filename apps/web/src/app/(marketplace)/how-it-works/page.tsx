import type { Metadata } from "next";
import Link from "@/components/link";
import { Breadcrumbs, Button, Card } from "@tenzen/ui";
import {
  ContentHero,
  ContentPage,
  DraftBadge,
  DraftNotice,
  StepCard,
  contentLink,
} from "@/components/content/info-blocks";
import { publicMetadata } from "@/server/seo/metadata";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return publicMetadata({
    title: "How Tenzen Works",
    description:
      "Search verified Bangladeshi suppliers, send an inquiry or post an RFQ, compare quotes, then order and track on Tenzen.shop.",
    canonicalPath: "/how-it-works",
  });
}

/** Spec 04 §1 item 7 "How Tenzen works": the four steps. */
const STEPS = [
  {
    title: "Search",
    text: "Find products and suppliers by keyword, category, certification, export market and lead time. Every listed supplier has passed document checks.",
  },
  {
    title: "Inquire or post an RFQ",
    text: "Ask a supplier about a product directly, or describe what you need once and let verified suppliers respond.",
  },
  {
    title: "Compare quotes",
    text: "Review quotations side by side: unit price, MOQ, lead time, shipping and payment terms.",
  },
  {
    title: "Order & track",
    text: "Place the order, follow it from supplier acceptance to delivery, and confirm delivery when the goods arrive.",
  },
] as const;

/**
 * `/how-it-works` info page (spec 03 §A public routes). No wireframe: the content is spec 04 §1 item 7 and is marked
 * DRAFT until the founder supplies final copy (B-35 default, D-19).
 */
export default function HowItWorksPage() {
  return (
    <ContentPage testId="how-it-works-page">
      <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "How Tenzen Works" }]} />
      <ContentHero eyebrow="For buyers" title="How Tenzen works">
        <p>From the first search to a delivered order, in four steps.</p>
      </ContentHero>
      <div className="flex flex-col items-start gap-3">
        <DraftBadge />
        <DraftNotice>
          This page is a draft while our guides are being written. Nothing on it is legal advice or
          part of any agreement.
        </DraftNotice>
      </div>
      <section aria-labelledby="hiw-steps" className="flex flex-col gap-4">
        <h2 id="hiw-steps" className="t-h2 text-ink">
          Four steps
        </h2>
        <ol
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
          data-testid="hiw-steps"
        >
          {STEPS.map((s, i) => (
            <li key={s.title} className="min-w-0">
              <StepCard n={i + 1} title={s.title}>
                {s.text}
              </StepCard>
            </li>
          ))}
        </ol>
      </section>
      <Card
        as="section"
        tone="cool"
        aria-labelledby="hiw-next"
        className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between"
      >
        <div className="flex flex-col gap-1">
          <h2 id="hiw-next" className="t-h3 text-ink">
            Ready to start sourcing?
          </h2>
          <p className="t-body text-ink">
            Learn what each verification level means on the{" "}
            <Link href="/trade-assurance" className={contentLink}>
              Trade assurance
            </Link>{" "}
            page.
          </p>
        </div>
        <Button asChild variant="primary">
          <Link href="/search?type=products">Browse Products</Link>
        </Button>
      </Card>
    </ContentPage>
  );
}
