import { Factory } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Button, EmptyState } from "@tenzen/ui";
import { requireUser } from "@/server/guards";

export const metadata: Metadata = { title: "Supplier Registration | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/onboarding/supplier` after a supplier sign-up (WF-132 supplier path). Supplier registration (WF-031..) ships in
 * M1, so M0 shows an honest empty state instead of a form that can't be submitted.
 */
export default async function SupplierOnboardingPage() {
  const ctx = await requireUser();
  if (ctx.memberships.some((m) => m.companyKind === "supplier")) redirect("/supplier");
  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6 px-4 py-10 md:px-8"
      data-testid="supplier-onboarding"
    >
      <div>
        <h1 className="t-h1 text-ink">Register your company</h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          Your account is ready{ctx.user.emailVerified ? " and your email is verified" : ""}.
        </p>
      </div>
      <EmptyState
        icon={<Factory size={24} />}
        title="Supplier registration arrives in M1"
        description="Company details, documents and verification open in the next release. Your account stays as it is until then."
        action={
          <Button asChild variant="primary">
            <Link href="/">Browse the Marketplace</Link>
          </Button>
        }
      />
    </div>
  );
}
