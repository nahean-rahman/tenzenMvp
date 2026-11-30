import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireWorkspaceAccess } from "@/components/shell/session";
import { PortalShell } from "@/components/shell/shells";

export const metadata: Metadata = { title: "Support Console | Tenzen.shop" };

/** Support Console shell. Guard: no session -> sign-in with ?next=; signed in without the support workspace -> PermissionDenied. */
export default async function SupportConsoleLayout({ children }: { children: ReactNode }) {
  const access = await requireWorkspaceAccess("support");
  return (
    <PortalShell kind="support" access={access}>
      {children}
    </PortalShell>
  );
}
