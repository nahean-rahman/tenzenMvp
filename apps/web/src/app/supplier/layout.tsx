import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireWorkspaceAccess } from "@/components/shell/session";
import { PortalShell } from "@/components/shell/shells";
import { SuspendedSupplierBanner } from "@/components/supplier/suspended-banner";
import { isEnabled } from "@/server/flags";
import { getCurrentUser } from "@/server/guards";

export const metadata: Metadata = { title: "Supplier Portal | Tenzen.shop" };

/** Supplier Portal shell. Guard: no session -> sign-in with ?next=; signed in without the supplier workspace -> PermissionDenied. */
export default async function SupplierPortalLayout({ children }: { children: ReactNode }) {
  const access = await requireWorkspaceAccess("supplier");
  // BR-SUP-06 (B-25): a suspended company's members still sign in; the banner says what stays writable.
  const ctx = access.status === "ok" ? await getCurrentUser() : null;
  const suspended =
    !!ctx?.memberships.some((m) => m.companyKind === "supplier" && m.companyStatus === "suspended") &&
    (await isEnabled("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS"));
  return (
    <PortalShell kind="supplier" access={access}>
      {suspended ? <SuspendedSupplierBanner /> : null}
      {children}
    </PortalShell>
  );
}
