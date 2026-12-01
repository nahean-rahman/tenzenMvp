import { Building2, LifeBuoy, Mail, MapPin, Phone, Share2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "@/components/link";
import { Breadcrumbs, Button, Card } from "@tenzen/ui";
import { ContactForm } from "@/components/content/contact-form";
import {
  ContentHero,
  ContentPage,
  PlaceholderBadge,
  PendingFact,
  contentLink,
} from "@/components/content/info-blocks";
import { getFlags } from "@/server/flags";
import { getCurrentUser } from "@/server/guards";
import { publicMetadata } from "@/server/seo/metadata";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return publicMetadata({
    title: "Contact Us",
    description:
      "Questions about sourcing, becoming a verified supplier or an order in progress? Find how to reach the Tenzen.shop team.",
    canonicalPath: "/contact",
  });
}

/**
 * WF-130 `/contact` "Get in Touch" (F-CONT-02). CTO decision D4 / B-35: the contact form (CONT-01, F-CONT-03) is shown
 * only while FF_CONTACT_FORM_TICKETS is on; while off the page offers the approved routes instead (signed-in buyers
 * raise a ticket via RTKT-02, everyone else uses the Help Center or signs in). Phone, email, office, map and social
 * links are labelled placeholders until the founder confirms them (D-18, B-03; BR-DISC-07 rejected the wireframe's
 * values). The "Becoming a vendor" block links to `/sell`.
 */
export default async function ContactPage() {
  const [ctx, flags] = await Promise.all([getCurrentUser(), getFlags().catch(() => null)]);
  const formOn = flags?.FF_CONTACT_FORM_TICKETS === true;
  const buyer = ctx?.memberships.some((m) => m.companyKind === "buyer") ?? false;
  const supplier = ctx?.memberships.some((m) => m.companyKind === "supplier") ?? false;

  return (
    <ContentPage testId="contact-page">
      <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Contact Us" }]} />
      <ContentHero
        eyebrow="Get in Touch"
        title="We’re here to help you trade with confidence"
        testId="contact-hero"
      >
        <p>
          Questions about sourcing, becoming a verified supplier, or an order already in progress?
          Reach us through the channels below.
        </p>
      </ContentHero>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card
            as="section"
            aria-labelledby="contact-details-title"
            className="flex flex-col gap-4"
            data-testid="contact-details"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="contact-details-title" className="t-h3 text-ink">
                Contact details
              </h2>
              <PlaceholderBadge />
            </div>
            <p className="t-body text-ink" data-testid="contact-placeholder">
              Contact details pending confirmation
            </p>
            <p className="t-small text-ink-muted">
              Tenzen&apos;s official phone number, email and office address will appear here once
              they are confirmed.
            </p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
              <PendingFact label="Phone" icon={Phone} />
              <PendingFact label="Email" icon={Mail} />
              <PendingFact label="Office" icon={MapPin} />
            </div>
          </Card>

          <Card
            as="section"
            aria-labelledby="contact-office-title"
            className="flex flex-col gap-3"
            data-testid="contact-office"
          >
            <h2 id="contact-office-title" className="t-h3 text-ink">
              Head Office
            </h2>
            <div
              className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-md bg-slate-teal-50 p-4 text-center text-ink-muted"
              data-testid="contact-map-placeholder"
            >
              <Building2 aria-hidden="true" size={24} />
              <span className="t-body">Office location pending confirmation</span>
            </div>
          </Card>

          <Card as="section" aria-labelledby="contact-social-title" className="flex flex-col gap-2">
            <h2 id="contact-social-title" className="t-h3 flex items-center gap-2 text-ink">
              <Share2 aria-hidden="true" size={18} />
              Follow Tenzen
            </h2>
            <p className="t-body text-ink-muted">
              Our social media pages will be listed here once they are confirmed.
            </p>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card
            as="section"
            aria-labelledby="contact-message-title"
            className="relative flex flex-col gap-4"
            data-testid="contact-message"
          >
            <h2 id="contact-message-title" className="t-h3 flex items-center gap-2 text-ink">
              <LifeBuoy aria-hidden="true" size={20} />
              Send Us a Message
            </h2>
            {formOn ? (
              <ContactForm
                defaults={{ name: ctx?.user.name ?? "", email: ctx?.user.email ?? "" }}
              />
            ) : buyer ? (
              <>
                <p className="t-body text-ink">
                  Send our support team a ticket. We reply on the ticket and notify you.
                </p>
                <Button asChild variant="primary" className="self-start">
                  <Link href="/buyer/support/new" data-testid="contact-create-ticket">
                    Submit a Ticket
                  </Link>
                </Button>
              </>
            ) : ctx ? (
              <>
                <p className="t-body text-ink">
                  {supplier
                    ? "Find answers in the Help Center. Support from your supplier workspace opens in a later release."
                    : "Find answers in the Help Center while our contact details are being confirmed."}
                </p>
                <Button asChild variant="primary" className="self-start">
                  <Link href="/help" data-testid="contact-help">
                    Visit the Help Center
                  </Link>
                </Button>
              </>
            ) : (
              <>
                <p className="t-body text-ink">
                  Sign in with your buyer account to send our support team a ticket and follow the
                  replies, or browse the Help Center.
                </p>
                <div className="flex flex-col gap-3 md:flex-row">
                  <Button asChild variant="primary">
                    <Link
                      href="/auth/sign-in?next=%2Fbuyer%2Fsupport%2Fnew"
                      data-testid="contact-sign-in"
                    >
                      Sign In to Contact Support
                    </Link>
                  </Button>
                  <Button asChild variant="secondary">
                    <Link href="/help" data-testid="contact-help">
                      Visit the Help Center
                    </Link>
                  </Button>
                </div>
              </>
            )}
          </Card>

          <Card
            as="section"
            tone="cool"
            aria-labelledby="contact-vendor-title"
            className="flex flex-col gap-3"
            data-testid="contact-vendor"
          >
            <h2 id="contact-vendor-title" className="t-h3 text-ink">
              Becoming a vendor
            </h2>
            <p className="t-body text-ink">
              Manufacturers in jute, leather, ready-made garments and related industries can apply
              to sell on Tenzen through our supplier onboarding. Verified suppliers reach our buyer
              network, RFQ opportunities, order management with payment-clearance tracking, and
              shipment tracking tools.
            </p>
            <p className="t-body">
              <Link href="/sell" className={contentLink}>
                Become a Seller
              </Link>
            </p>
          </Card>
        </div>
      </div>
    </ContentPage>
  );
}
