import { BadgeCheck, FileSearch, Scale, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { Breadcrumbs, Button, Card } from "@tenzen/ui";
import {
  ContentHero,
  ContentPage,
  DraftBadge,
  DraftNotice,
  FeatureCard,
  contentLink,
} from "@/components/content/info-blocks";
import { publicMetadata } from "@/server/seo/metadata";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return publicMetadata({
    title: "Trade Assurance",
    description:
      "How Tenzen.shop checks suppliers, labels verification levels, reviews disputes and tracks payment clearance after delivery.",
    canonicalPath: "/trade-assurance",
  });
}

/**
 * `/trade-assurance` info page (spec 03 §A). No wireframe: the four topics are spec 04 §1 item 8 ("Buyer trust &
 * verification") and the statements are approved rules only (BR-VER-03 levels, BR-VER-15 unverified suppliers are
 * not listed, BR-DSP-02 an open dispute holds clearance, the fixed 7-day auto-confirm and 3-day clearance rules).
 * Marked DRAFT (B-35, D-19): it is not a guarantee, insurance or legal terms.
 */
export default function TradeAssurancePage() {
  return (
    <ContentPage testId="trade-assurance-page">
      <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Trade Assurance" }]} />
      <ContentHero eyebrow="Buyer trust & verification" title="Trade with verified suppliers">
        <p>What Tenzen checks, what the badges mean, and what happens when something goes wrong.</p>
      </ContentHero>
      <div className="flex flex-col items-start gap-3">
        <DraftBadge />
        <DraftNotice>
          This page is a draft. It describes how the platform works today and is not a guarantee, an
          insurance product, legal advice or part of any agreement.
        </DraftNotice>
      </div>
      {/* A11Y-06: the topic cards' h3s sit under a section h2, not directly under the h1. */}
      <h2 className="sr-only">How trade assurance works</h2>
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="assurance-topics">
        <li className="min-w-0">
          <FeatureCard icon={BadgeCheck} title="Verification levels">
            Suppliers are labelled Verified, Verified Exporter or Audited Factory. Unverified
            suppliers are not shown in search or discovery lists.
          </FeatureCard>
        </li>
        <li className="min-w-0">
          <FeatureCard icon={FileSearch} title="Document checks">
            Our verification team reviews each supplier&apos;s documents, such as the trade licence
            and, for exporters, the export registration certificate, before a badge is given.
          </FeatureCard>
        </li>
        <li className="min-w-0">
          <FeatureCard icon={Scale} title="Dispute resolution">
            If an order has a problem, you can open a dispute. Tenzen staff review it with both
            sides, and while it is open the supplier&apos;s payment clearance is held.
          </FeatureCard>
        </li>
        <li className="min-w-0">
          <FeatureCard icon={Wallet} title="Payment clearance on delivery">
            You pay the supplier on the agreed terms. A delivered order is confirmed by you, or
            automatically after 7 days, and its payment becomes eligible for clearance 3 days after
            confirmation.
          </FeatureCard>
        </li>
      </ul>
      <Card
        as="section"
        tone="cool"
        aria-labelledby="ta-more"
        className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between"
      >
        <div className="flex flex-col gap-1">
          <h2 id="ta-more" className="t-h3 text-ink">
            See the full criteria
          </h2>
          <p className="t-body text-ink">
            See which documents each level needs, or read our{" "}
            <Link href="/legal/dispute-resolution" className={contentLink}>
              dispute resolution policy
            </Link>
            .
          </p>
        </div>
        <Button asChild variant="primary">
          <Link href="/legal/verification-criteria">View Verification Criteria</Link>
        </Button>
      </Card>
    </ContentPage>
  );
}
