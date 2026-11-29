import { CircleHelp, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button, Logo, ToastProvider } from "@tenzen/ui";
import { SiteFooter } from "@/components/shell/footer";
import { MaintenanceBanner } from "@/components/shell/maintenance";
import { getPublicConfig } from "@/components/shell/session";
import { SkipLink } from "@/components/shell/shells";
import { HydrationMarker } from "./hydration-marker";

/**
 * Chrome for the public auth screens (WF-131, WF-132): a slim top bar (logo, Help Center, Contact Us) and the
 * marketplace footer (WF-116), as drawn in the wireframes. No search or category menu while signing in.
 */
export async function AuthShell({ children }: { children: ReactNode }) {
  const cfg = await getPublicConfig();
  return (
    <ToastProvider>
      <HydrationMarker />
      <SkipLink />
      <MaintenanceBanner config={cfg.ok ? cfg.data : null} />
      <header className="border-b border-line bg-surface-raised" data-testid="auth-topbar">
        <div className="mx-auto flex min-h-16 max-w-[1280px] flex-wrap items-center justify-between gap-2 px-4 py-2 md:px-8">
          <Link
            href="/"
            aria-label="Tenzen home"
            className="inline-flex min-h-11 items-center rounded-md focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
          >
            <Logo />
          </Link>
          <nav aria-label="Help" className="flex items-center gap-1">
            <Button asChild variant="ghost" size="sm">
              <Link href="/help">
                <CircleHelp aria-hidden="true" size={16} />
                Help Center
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm">
              {/* /contact ships in M2; until then the Help Center carries the contact note (D-18). */}
              <Link href="/help#contact">Contact Us</Link>
            </Button>
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="bg-surface outline-none">
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-6 md:px-8 md:py-10">
          {children}
        </div>
      </main>
      <SiteFooter />
    </ToastProvider>
  );
}

const CONSOLE_COPY = {
  admin: {
    title: "Tenzen Admin Console",
    subtitle: "Platform governance for verification, moderation, operations, finance and disputes.",
  },
  support: {
    title: "Tenzen Support",
    subtitle: "Help buyers and suppliers resolve tickets within SLA.",
  },
} as const;

/**
 * Split layout for the staff consoles (WF-056, WF-057, WF-076): night brand panel + sign-in card.
 * The panel stacks above the card under 768px.
 */
export async function StaffAuthShell({
  console: kind,
  heading,
  subheading,
  children,
}: {
  console: "admin" | "support";
  /** Overrides the panel title (e.g. "Verify it's you" on the 2FA step). */
  heading?: string;
  subheading?: string;
  children: ReactNode;
}) {
  const cfg = await getPublicConfig();
  const copy = CONSOLE_COPY[kind];
  return (
    <ToastProvider>
      <HydrationMarker />
      <SkipLink />
      <MaintenanceBanner config={cfg.ok ? cfg.data : null} />
      <div className="flex min-h-dvh flex-col md:flex-row" data-testid={`${kind}-sign-in-layout`}>
        <section
          aria-label={copy.title}
          className="flex flex-col justify-between gap-8 bg-night px-6 py-8 text-on-night md:flex-1 md:px-12 md:py-12"
        >
          <Logo inverse size={40} />
          <div className="flex max-w-md flex-col gap-3">
            <p className="t-h1 text-on-night" data-testid="staff-console-title">
              {heading ?? copy.title}
            </p>
            <p className="t-body-lg text-on-night-muted">{subheading ?? copy.subtitle}</p>
          </div>
          <p className="t-small flex items-center gap-2 text-on-night-muted">
            <ShieldCheck aria-hidden="true" size={16} />
            Authorized Tenzen staff only. All access is logged.
          </p>
        </section>
        <main
          id="main"
          tabIndex={-1}
          className="flex flex-1 items-start justify-center bg-surface px-4 py-8 outline-none md:items-center md:px-6 md:py-12"
        >
          <div className="w-full max-w-[440px]">{children}</div>
        </main>
      </div>
    </ToastProvider>
  );
}
