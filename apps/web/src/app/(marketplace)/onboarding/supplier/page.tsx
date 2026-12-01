import type { Metadata } from "next";
import Link from "@/components/link";
import { can } from "@tenzen/shared";
import { Breadcrumbs, Button, InlineAlert, PermissionDenied } from "@tenzen/ui";
import { HydrationMarker } from "@/components/auth/hydration-marker";
import { getCategories } from "@/components/shell/session";
import { RegistrationWizard } from "@/components/supplier/registration/wizard";
import { requireUser } from "@/server/guards";
import { privateMetadata } from "@/server/seo/metadata";

// ADR-007 §4: onboarding is private, `noindex, nofollow` in every environment.
export const metadata: Metadata = privateMetadata("Register as a Supplier");
export const dynamic = "force-dynamic";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6 px-4 py-6 md:px-8 md:py-10"
      data-testid="supplier-onboarding"
    >
      <HydrationMarker />
      <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Register as a Supplier" }]} />
      {children}
    </div>
  );
}

/**
 * `/onboarding/supplier`: WF-031..033 supplier registration (SONB-01..04, VER-02, VER-05, TEAM-02). Guarded on the
 * server: signed out → sign-in with `?next=`; staff (while FF_STAFF_NO_COMPANY) and supplier team members who are not
 * the Owner → permission denied. A finished registration redirects to the Verification Center (client, from SONB-02).
 */
export default async function SupplierOnboardingPage() {
  const ctx = await requireUser();
  const membership = ctx.memberships.find((m) => m.companyKind === "supplier") ?? null;

  if (ctx.isStaff && ctx.rules.staffNoCompany) {
    return (
      <Shell>
        <div data-testid="permission-denied">
          <PermissionDenied
            headingLevel={1}
            resource="supplier registration"
            hint="Staff accounts can't hold a supplier company. Use a separate account to sell on Tenzen."
            exit={{ href: ctx.workspaces[0]?.homePath ?? "/", label: "Go Back" }}
          />
        </div>
      </Shell>
    );
  }
  // Only the Owner registers (SONB-02/03/04 need supplier.company.legal.manage).
  if (membership && !can(ctx.principal, "supplier.company.legal.manage")) {
    return (
      <Shell>
        <div data-testid="permission-denied">
          <PermissionDenied
            headingLevel={1}
            resource="your company's registration"
            hint="Only the company Owner can complete the supplier registration."
            exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
          />
        </div>
      </Shell>
    );
  }

  const header = (
    <div>
      <h1 className="t-h1 text-ink">Register as a Supplier</h1>
      <p className="t-body-lg mt-1 text-ink-muted">
        Three short steps. Your progress is saved after each one, so you can finish later.
      </p>
    </div>
  );

  if (!membership && !ctx.user.emailVerified) {
    return (
      <Shell>
        {header}
        <InlineAlert
          tone="warning"
          title="Verify your email address first"
          action={
            <Button asChild variant="primary" size="sm">
              <Link href={`/auth/verify-email?type=supplier`}>Verify Email</Link>
            </Button>
          }
        >
          We sent a 6-digit code to {ctx.user.email}. Enter it to start your supplier registration.
        </InlineAlert>
      </Shell>
    );
  }

  const cats = await getCategories();
  return (
    <Shell>
      {header}
      <RegistrationWizard
        hasCompany={membership !== null}
        categories={cats.ok ? cats.data.map((c) => ({ id: c.id, name: c.name })) : null}
        user={{ name: ctx.user.name, email: ctx.user.email, phone: ctx.user.phone ?? "" }}
        workspaceKey={membership ? `supplier:${membership.companyPublicId}` : null}
        canManageBank={membership ? can(ctx.principal, "supplier.bank.manage") : true}
      />
    </Shell>
  );
}
