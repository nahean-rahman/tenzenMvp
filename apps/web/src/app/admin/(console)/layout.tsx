import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireWorkspaceAccess } from "@/components/shell/session";
import { PortalShell } from "@/components/shell/shells";

export const metadata: Metadata = { title: "Admin Console | Tenzen.shop" };

/** Admin Console shell. Guard: no session -> sign-in with ?next=; signed in without the admin workspace -> PermissionDenied. */
export default async function AdminConsoleLayout({ children }: { children: ReactNode }) {
  const access = await requireWorkspaceAccess("admin");
  return (
    <PortalShell kind="admin" access={access}>
      {children}
    </PortalShell>
  );
}
