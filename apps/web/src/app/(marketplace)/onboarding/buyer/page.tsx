import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Breadcrumbs, PermissionDenied } from "@tenzen/ui";
import { BuyerOnboardingForm } from "@/components/auth/buyer-onboarding-form";
import { HydrationMarker } from "@/components/auth/hydration-marker";
import { getCategories } from "@/components/shell/session";
import { countryOptions } from "@/lib/countries";
import { requireUser } from "@/server/guards";
import { privateMetadata } from "@/server/seo/metadata";

// ADR-007 §4: onboarding is private, `noindex, nofollow` in every environment.
export const metadata: Metadata = privateMetadata("Set Up Your Buyer Company");
export const dynamic = "force-dynamic";

function consoleExit(workspaces: { kind: string; homePath: string; label: string }[]) {
  const ws = workspaces.find((w) => w.kind === "admin" || w.kind === "support");
  return ws ? { href: ws.homePath, label: `Go to ${ws.label}` } : { href: "/", label: "Go to Homepage" };
}

/** WF-132 step 3: buyer company setup posting ONB-01, then the buyer workspace (/buyer). */
export default async function BuyerOnboardingPage() {
  const ctx = await requireUser(); // signed out -> /auth/sign-in?next=/onboarding/buyer
  if (ctx.memberships.some((m) => m.companyKind === "buyer")) redirect("/buyer");

  // BR-ACC-05 (proposed, B-29): only while FF_STAFF_NO_COMPANY is on.
  if (ctx.isStaff && ctx.rules.staffNoCompany) {
    return (
      <div
        className="mx-auto max-w-(--layout-content-max) px-4 py-10 md:px-8"
        data-testid="permission-denied"
      >
        <PermissionDenied
          headingLevel={1}
          resource="buyer company setup"
          hint="Staff accounts can't hold a buyer company. Use a separate personal account to buy on Tenzen."
          exit={consoleExit(ctx.workspaces)}
        />
      </div>
    );
  }

  const cats = await getCategories();
  return (
    <div
      className="mx-auto flex max-w-[960px] flex-col gap-6 px-4 py-6 md:px-8 md:py-10"
      data-testid="onboarding-page"
    >
      <HydrationMarker />
      <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Set Up Your Buyer Company" }]} />
      <div>
        <h1 className="t-h1 text-ink">Set up your buyer company</h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          Tell suppliers who you are. It takes about two minutes and you can edit it later.
        </p>
      </div>
      <BuyerOnboardingForm
        defaults={{
          contactName: ctx.user.name,
          email: ctx.user.email,
          phone: ctx.user.phone ?? "",
        }}
        countries={countryOptions()}
        categories={cats.ok ? cats.data.map((c) => ({ id: c.id, name: c.name })) : null}
      />
    </div>
  );
}
