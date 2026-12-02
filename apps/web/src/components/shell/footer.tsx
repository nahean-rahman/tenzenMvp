import { BadgeCheck, Building2, CircleHelp, ShieldCheck, type LucideIcon } from "lucide-react";
import Link from "@/components/link";
import { Logo } from "@tenzen/ui";
import {
  TRUST_BADGES,
  footerColumns,
  type MarketplaceGates,
  type MarketplaceViewer,
} from "./nav-config";

const BADGE_ICONS: LucideIcon[] = [ShieldCheck, BadgeCheck, Building2, CircleHelp];

const footLink =
  "t-body inline-flex min-h-8 items-center rounded-sm text-on-night hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:min-h-11 max-md:min-w-11";

/**
 * WF-116 marketplace footer (spec 03 columns). Contact details are a labelled placeholder until the founder
 * confirms them (D-18). The copyright year is computed (D-23). Pure view, so it also renders on error pages.
 * Gated links (Post an RFQ behind FF_RELEASE_M3_QUOTING, D2; Featured suppliers behind FF_FEATURED_SUPPLIERS_HUB) only
 * show when the caller passes their gate on; error and auth pages pass nothing, so they never link to a missing page.
 * `viewer` adjusts caller-specific links (Post an RFQ, Supplier login; M3 D4); omitted = a visitor.
 */
export function SiteFooter({
  gates,
  viewer,
}: { gates?: Partial<MarketplaceGates>; viewer?: MarketplaceViewer } = {}) {
  const year = new Date().getFullYear();
  return (
    <footer className="bg-night-deep text-on-night" data-testid="site-footer">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-10 px-4 py-12 md:px-8">
        <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-[minmax(0,1.4fr)_repeat(5,minmax(0,1fr))]">
          <div className="col-span-2 flex flex-col gap-3 md:col-span-3 lg:col-span-1">
            <Logo inverse />
            <p className="t-body max-w-sm text-on-night-muted">
              A B2B marketplace connecting verified Bangladeshi manufacturers and exporters with
              buyers worldwide.
            </p>
          </div>
          {footerColumns(gates, viewer).map((col) => (
            <nav key={col.title} aria-label={col.title}>
              <h2 className="t-label-caps mb-3 text-on-night-muted uppercase">{col.title}</h2>
              <ul className="flex flex-col gap-1">
                {col.links.map((l) => (
                  <li key={l.label}>
                    <Link href={l.href} className={footLink}>
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <section aria-labelledby="tz-trust" className="border-t border-night-active pt-8">
          <h2 id="tz-trust" className="t-label-caps mb-4 text-on-night-muted uppercase">
            Trust programs
          </h2>
          <ul
            className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
            data-testid="trust-badges"
          >
            {TRUST_BADGES.map((b, i) => {
              const Icon = BADGE_ICONS[i] ?? ShieldCheck;
              return (
                <li key={b.label} className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-night-raised text-brand-orange"
                  >
                    <Icon size={20} />
                  </span>
                  <span>
                    <span className="t-body-strong block text-on-night">{b.label}</span>
                    <span className="t-small block text-on-night-muted">{b.detail}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="flex flex-col gap-6 border-t border-night-active pt-8 lg:flex-row lg:items-start lg:justify-between">
          <section aria-labelledby="tz-contact" data-testid="footer-contact">
            <h2 id="tz-contact" className="t-label-caps mb-2 text-on-night-muted uppercase">
              Contact
            </h2>
            <p className="t-body text-on-night">Contact details pending confirmation</p>
            <p className="t-small text-on-night-muted">
              Official email, phone and address will appear here once confirmed. Use the{" "}
              <Link href="/help" className="underline hover:text-on-night">
                Help center
              </Link>{" "}
              meanwhile.
            </p>
          </section>
          <div className="flex flex-col gap-1 lg:items-end">
            <p className="t-body text-on-night" data-testid="footer-copyright">
              © {year} Tenzen.shop. All rights reserved.
            </p>
            <p className="t-small text-on-night-muted">
              Registered in Bangladesh &amp; United States
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
