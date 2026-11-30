import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireWorkspaceAccess } from "@/components/shell/session";
import { PortalShell } from "@/components/shell/shells";

export const metadata: Metadata = { title: "Supplier Portal | Tenzen.shop" };

/** Supplier Portal shell. Guard: no session -> sign-in with ?next=; signed in without the supplier workspace -> PermissionDenied. */
export default async function SupplierPortalLayout({ children }: { children: ReactNode }) {
  const access = await requireWorkspaceAccess("supplier");
  return (
    <PortalShell kind="supplier" access={access}>
      {children}
    </PortalShell>
  );
}
