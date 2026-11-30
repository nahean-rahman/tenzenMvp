import { LifeBuoy } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Badge, Breadcrumbs, Card } from "@tenzen/ui";
import { LEGAL_DOCS } from "@/components/content/legal-docs";

export const metadata: Metadata = { title: "Help Center | Tenzen.shop" };

const linkClass =
  "t-body inline-flex min-h-11 items-center rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent md:min-h-8";

/** Account tasks that already work today (real routes, no invented articles). */
const ACCOUNT_LINKS = [
  { href: "/auth/sign-in", label: "Sign in to your account" },
  { href: "/auth/forgot", label: "Reset your password" },
  { href: "/auth/verify-email", label: "Verify your email address" },
  { href: "/auth/sign-up?type=buyer", label: "Create a buyer account" },
  { href: "/auth/sign-up?type=supplier", label: "Create a supplier account" },
] as const;

/**
 * `/help` Help Center landing (spec 03). Published help articles (KbArticle) need a public read API that does not
 * exist yet, so this page shows a labelled draft introduction, the account tasks that work today, the policy pages
 * (D-19 drafts) and the contact note (D-18 placeholder). It is the target of every "Contact Support" link until
 * `/contact` ships. No articles or contact details are invented.
 */
export default function HelpCenterPage() {
  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-8 px-4 py-6 md:px-8 md:py-10"
      data-testid="help-center"
    >
      <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Help Center" }]} />
      <header className="flex flex-col items-start gap-3">
        <Badge tone="warning" data-testid="draft-label">
          Draft
        </Badge>
        <h1 className="t-h1 text-ink">Help Center</h1>
        <p className="t-body-lg max-w-2xl text-ink-muted">
          Help articles for buyers and suppliers are being written and will be published here. Until
          then, the links below cover account access and our draft policies.
        </p>
      </header>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card tone="raised" className="flex flex-col gap-2">
          <h2 className="t-h3 text-ink">Account and sign-in</h2>
          <ul className="flex flex-col gap-1">
            {ACCOUNT_LINKS.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className={linkClass}>
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card tone="raised" className="flex flex-col gap-2">
          <h2 className="t-h3 text-ink">Policies (drafts)</h2>
          <ul className="flex flex-col gap-1">
            {LEGAL_DOCS.map((d) => (
              <li key={d.slug}>
                <Link href={`/legal/${d.slug}`} className={linkClass}>
                  {d.title}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <section
        id="contact"
        aria-labelledby="help-contact"
        className="flex scroll-mt-24 flex-col gap-2"
        data-testid="help-contact"
      >
        <Card tone="cool" className="flex flex-col gap-2">
          <h2 id="help-contact" className="t-h3 flex items-center gap-2 text-ink">
            <LifeBuoy aria-hidden="true" size={20} />
            Contact support
          </h2>
          <p className="t-body text-ink">Contact details pending confirmation</p>
          <p className="t-body text-ink-muted">
            Tenzen&apos;s official support email, phone and address will appear here once they are
            confirmed. A contact form is coming soon.
          </p>
          <p id="report" className="t-body scroll-mt-24 text-ink-muted">
            Reporting a problem with a listing, an order or a supplier will also start here once
            support requests open.
          </p>
        </Card>
      </section>
    </div>
  );
}
