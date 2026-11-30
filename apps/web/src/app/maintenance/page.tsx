import { CheckCircle2, ShieldCheck, Wrench } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button, Logo } from "@tenzen/ui";
import { formatUntil } from "@/components/shell/format";
import { getPublicConfig } from "@/components/shell/session";
import { privateMetadata } from "@/server/seo/metadata";

export const metadata: Metadata = privateMetadata("Service status");
export const dynamic = "force-dynamic";

function Frame({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-night text-on-night">
      <header className="mx-auto flex w-full max-w-[1280px] px-4 py-6 md:px-8">
        <Link
          href="/"
          aria-label="Tenzen home"
          className="inline-flex rounded-md focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        >
          <Logo inverse />
        </Link>
      </header>
      <main
        id="main"
        className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-4 pb-16 text-center"
        data-testid="maintenance-page"
      >
        <span
          aria-hidden="true"
          className="mb-6 inline-flex size-14 items-center justify-center rounded-pill bg-night-raised text-brand-orange"
        >
          {icon}
        </span>
        {children}
      </main>
    </div>
  );
}

const checkAgain = (
  <Button asChild variant="primary" size="lg">
    <Link href="/maintenance" prefetch={false}>
      Check Again
    </Link>
  </Button>
);

/**
 * WF-124 maintenance page. Content is driven by CFG-01 `maintenance` (BR-ADM-01): scheduled maintenance with the
 * expected return time, or a "running normally" state when no maintenance is active.
 */
export default async function MaintenancePage() {
  const r = await getPublicConfig();
  if (!r.ok) {
    return (
      <Frame icon={<Wrench size={28} />}>
        <h1 className="t-h1" data-testid="maintenance-state" data-state="unknown">
          We couldn&apos;t check the service status
        </h1>
        <p className="t-body-lg mt-3 text-on-night-muted">
          Your orders, RFQs and messages are safe. Check again in a moment.
        </p>
        <div className="mt-8">{checkAgain}</div>
      </Frame>
    );
  }
  const m = r.data.maintenance;
  if (!m.enabled) {
    return (
      <Frame icon={<CheckCircle2 size={28} />}>
        <h1 className="t-h1" data-testid="maintenance-state" data-state="off">
          Tenzen.shop is running normally
        </h1>
        <p className="t-body-lg mt-3 text-on-night-muted">No maintenance is scheduled right now.</p>
        <div className="mt-8">
          <Button asChild variant="primary" size="lg">
            <Link href="/">Go to Homepage</Link>
          </Button>
        </div>
      </Frame>
    );
  }
  const until = m.until ? formatUntil(m.until) : "";
  return (
    <Frame icon={<Wrench size={28} />}>
      <h1 className="t-h1" data-testid="maintenance-state" data-state="on">
        Scheduled maintenance
      </h1>
      <p className="t-body-lg mt-3 text-on-night">
        {m.message ?? "Tenzen.shop is being upgraded."}
        {until ? ` We expect to be back by ${until}.` : " We'll be back shortly."}
      </p>
      <p className="t-body mt-4 inline-flex items-center gap-2 text-on-night-muted">
        <ShieldCheck aria-hidden="true" size={16} />
        Orders, RFQs and messages are safe and nothing is lost.
      </p>
      <p className="t-small mt-6 text-on-night-muted">
        Urgent shipment issue? Contact details pending confirmation.
      </p>
      <div className="mt-8">{checkAgain}</div>
    </Frame>
  );
}
