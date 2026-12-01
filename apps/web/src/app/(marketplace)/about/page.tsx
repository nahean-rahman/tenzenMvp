import { FileCheck2, MapPin, ShieldCheck, Truck, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { Breadcrumbs, Button, Card } from "@tenzen/ui";
import {
  ContentHero,
  ContentPage,
  DraftBadge,
  DraftNotice,
  FeatureCard,
  PendingFact,
  StepCard,
  contentLink,
} from "@/components/content/info-blocks";
import { publicMetadata } from "@/server/seo/metadata";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return publicMetadata({
    title: "About Us",
    description:
      "Tenzen.shop is a B2B export marketplace connecting verified Bangladeshi manufacturers and exporters with buyers worldwide.",
    canonicalPath: "/about",
  });
}

const STEPS = [
  "Verified suppliers list their products with full specifications and pricing.",
  "Buyers discover suppliers through search, category filters and RFQs.",
  "Orders, documents and supplier-updated shipment tracking are managed on the platform; payment is made directly between buyer and supplier and its clearance is tracked by Tenzen.",
  "Both sides trade with confidence, backed by a trust-based verification system.",
] as const;

const DIFFERENT = [
  {
    icon: ShieldCheck,
    text: "Document-checked suppliers, with their verification level on every listing",
  },
  { icon: Wallet, text: "Agreed payment terms with payment-clearance tracking on every order" },
  { icon: Truck, text: "Supplier-managed shipment tracking with AWB / B/L and ETA on every order" },
  {
    icon: FileCheck2,
    text: "RFQs that let buyers collect and compare quotations from verified exporters",
  },
] as const;

/**
 * WF-129 `/about` "Our Story" (F-CONT-01). Static content in the wireframe's layout, marked DRAFT (D-19). The
 * wireframe's founding year, head-office address and DBID number are not shown (BR-DISC-07 rejected, D-18 / B-03):
 * the office is a labelled placeholder. Sample photos are not used (no approved imagery). "Careers" and "Press" are
 * anchors the footer links to (spec 03 Company column) with no content yet.
 */
export default function AboutPage() {
  return (
    <ContentPage testId="about-page">
      <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "About Us" }]} />
      <ContentHero
        eyebrow="Our Story"
        title="Connecting Bangladesh to the world, one verified trade at a time"
        testId="about-hero"
      >
        <p>
          Tenzen is a B2B export marketplace built to give Bangladeshi manufacturers direct, trusted
          access to global buyers, without the risk that has traditionally kept smaller exporters
          out of the international market.
        </p>
      </ContentHero>
      <div className="flex flex-col items-start gap-3">
        <DraftBadge />
        <DraftNotice>
          Our company story and facts are being finalised. Nothing on this page is legal advice or
          part of any agreement.
        </DraftNotice>
      </div>

      <Card>
        <p className="t-body-lg text-ink">
          Tenzen.shop is a digital B2B export marketplace that connects Bangladeshi manufacturers
          with global buyers. We exist to solve one persistent problem: limited access to trusted
          international buyers for local exporters. The platform brings agreed payment terms with
          payment-clearance tracking, documentation and shipment tracking into a single place, so a
          factory in Dhaka can sell to a buyer in Berlin with the same confidence as selling down
          the street.
        </p>
      </Card>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card as="section" aria-labelledby="about-why" className="flex flex-col gap-3">
          <h2 id="about-why" className="t-h3 text-ink">
            Why We Started
          </h2>
          <p className="t-body text-ink">
            Exporting from Bangladesh has always meant navigating a maze of intermediaries,
            unverified counterparties and manual paperwork. We built Tenzen because manufacturers
            deserve a simpler, safer route to the businesses that want what they make: jute,
            leather, ready-made garments and more.
          </p>
        </Card>
        <Card
          as="section"
          aria-labelledby="about-where"
          className="flex flex-col gap-4"
          data-testid="about-where"
        >
          <h2 id="about-where" className="t-h3 text-ink">
            Where We Operate
          </h2>
          <PendingFact label="Head office" icon={MapPin} />
          <div className="flex flex-col gap-0.5">
            <span className="t-label-caps text-ink-muted">Reach</span>
            <span className="t-body-strong text-ink">Bangladesh → Global buyers</span>
          </div>
          <p className="t-small text-ink-muted">
            Our official office address and company details will appear here once they are
            confirmed.
          </p>
        </Card>
      </div>

      <section aria-labelledby="about-how" className="flex flex-col gap-4">
        <h2 id="about-how" className="t-h2 text-ink">
          How Tenzen Works
        </h2>
        <ol
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
          data-testid="about-steps"
        >
          {STEPS.map((s, i) => (
            <li key={s} className="min-w-0">
              <StepCard n={i + 1}>{s}</StepCard>
            </li>
          ))}
        </ol>
        <p className="t-body">
          <Link href="/how-it-works" className={contentLink}>
            Read how Tenzen works in detail
          </Link>
        </p>
      </section>

      <section
        aria-labelledby="about-mission"
        className="flex flex-col gap-2 rounded-xl bg-night-deep px-4 py-8 text-on-night md:px-8"
      >
        <span className="t-label-caps text-on-night-muted">Our Mission</span>
        <h2 id="about-mission" className="t-h2 text-on-night">
          Make exporting from Bangladesh easier, more accessible and scalable for businesses of
          every size.
        </h2>
      </section>

      <section aria-labelledby="about-different" className="flex flex-col gap-4">
        <h2 id="about-different" className="t-h2 text-ink">
          What Makes Us Different
        </h2>
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {DIFFERENT.map((d) => (
            <li key={d.text} className="min-w-0">
              <FeatureCard icon={d.icon}>{d.text}</FeatureCard>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card as="section" id="careers" aria-labelledby="about-careers" className="scroll-mt-24">
          <h2 id="about-careers" className="t-h3 text-ink">
            Careers
          </h2>
          <p className="t-body mt-2 text-ink-muted">
            We have no open roles listed yet. Openings will be posted here.
          </p>
        </Card>
        <Card as="section" id="press" aria-labelledby="about-press" className="scroll-mt-24">
          <h2 id="about-press" className="t-h3 text-ink">
            Press
          </h2>
          <p className="t-body mt-2 text-ink-muted">
            Press information will be published here. For now, reach us through the{" "}
            <Link href="/contact" className={contentLink}>
              Contact page
            </Link>
            .
          </p>
        </Card>
      </div>

      <Card
        as="section"
        tone="cool"
        aria-labelledby="about-cta"
        className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between"
        data-testid="about-cta"
      >
        <div className="flex flex-col gap-1">
          <h2 id="about-cta" className="t-h3 text-ink">
            Want to trade with us?
          </h2>
          <p className="t-body text-ink">Talk to our team or start your supplier verification.</p>
        </div>
        <div className="flex flex-col gap-3 md:flex-row">
          <Button asChild variant="secondary">
            <Link href="/contact">Contact Us</Link>
          </Button>
          <Button asChild variant="primary">
            <Link href="/sell">Become a Seller</Link>
          </Button>
        </div>
      </Card>
    </ContentPage>
  );
}
