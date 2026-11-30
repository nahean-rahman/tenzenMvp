import { Globe2, ShieldCheck, Truck, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { Breadcrumbs, Button, Card } from "@tenzen/ui";
import {
  ContentHero,
  ContentPage,
  DraftBadge,
  DraftNotice,
  FeatureCard,
  StepCard,
  contentLink,
} from "@/components/content/info-blocks";
import { getCurrentUser } from "@/server/guards";
import { publicMetadata } from "@/server/seo/metadata";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return publicMetadata({
    title: "Sell on Tenzen",
    description:
      "Are you a Bangladeshi manufacturer or exporter? Register your company, complete verification and reach buyers in the USA, EU and Bangladesh.",
    canonicalPath: "/sell",
  });
}

/** Spec 05 §1 registration, summarised. */
const STEPS = [
  {
    title: "Create your account",
    text: "Sign up with your work email and verify it.",
  },
  {
    title: "Add your company",
    text: "Company type, company details, contact person, and your main products and export markets.",
  },
  {
    title: "Get verified",
    text: "Upload your trade licence and other documents. Our team checks them and gives your company its verification badge.",
  },
  {
    title: "List products and reach buyers",
    text: "Verified suppliers appear in search and receive inquiries and RFQs from buyers.",
  },
] as const;

/**
 * `/sell` info page (spec 03 §A; homepage "Supplier CTA", spec 04 §1 item 10). No wireframe: the steps summarise
 * spec 05 §1 registration and the benefits come from WF-130 "Becoming a vendor". Marked DRAFT (B-35, D-19). The CTA
 * starts supplier registration (`/auth/sign-up?type=supplier`, B-48 default); a signed-in supplier goes to the
 * supplier workspace instead.
 */
export default async function SellPage() {
  const ctx = await getCurrentUser();
  const isSupplier = ctx?.memberships.some((m) => m.companyKind === "supplier") ?? false;
  const cta = isSupplier
    ? { href: "/supplier", label: "Go to Supplier Workspace" }
    : ctx
      ? { href: "/onboarding/supplier", label: "Register Your Company" }
      : { href: "/auth/sign-up?type=supplier", label: "Become a Supplier" };
  return (
    <ContentPage testId="sell-page">
      <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Sell on Tenzen" }]} />
      <ContentHero eyebrow="For suppliers" title="Are you a Bangladeshi manufacturer?">
        <p>
          Register your company, complete verification and reach buyers in the USA, EU and
          Bangladesh.
        </p>
      </ContentHero>
      <div className="flex flex-col items-start gap-3">
        <DraftBadge />
        <DraftNotice>
          This page is a draft while our seller guide is being written. Nothing on it is legal
          advice or part of the supplier agreement.
        </DraftNotice>
      </div>
      <section aria-labelledby="sell-why" className="flex flex-col gap-4">
        <h2 id="sell-why" className="t-h2 text-ink">
          Why sell on Tenzen
        </h2>
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <li className="min-w-0">
            <FeatureCard icon={Globe2}>Reach international and domestic buyers.</FeatureCard>
          </li>
          <li className="min-w-0">
            <FeatureCard icon={ShieldCheck}>
              A verification badge that shows buyers your documents were checked.
            </FeatureCard>
          </li>
          <li className="min-w-0">
            <FeatureCard icon={Wallet}>
              Order management with payment-clearance tracking.
            </FeatureCard>
          </li>
          <li className="min-w-0">
            <FeatureCard icon={Truck}>Shipment tracking tools for every order.</FeatureCard>
          </li>
        </ul>
      </section>
      <section aria-labelledby="sell-steps" className="flex flex-col gap-4">
        <h2 id="sell-steps" className="t-h2 text-ink">
          How to get started
        </h2>
        <ol
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
          data-testid="sell-steps"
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
        aria-labelledby="sell-cta"
        className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between"
        data-testid="sell-cta"
      >
        <div className="flex flex-col gap-1">
          <h2 id="sell-cta" className="t-h3 text-ink">
            Start your registration
          </h2>
          <p className="t-body text-ink">
            See the documents each level needs in our{" "}
            <Link href="/legal/verification-criteria" className={contentLink}>
              verification criteria
            </Link>
            .
          </p>
        </div>
        <Button asChild variant="primary">
          <Link href={cta.href} data-testid="sell-start">
            {cta.label}
          </Link>
        </Button>
      </Card>
    </ContentPage>
  );
}
