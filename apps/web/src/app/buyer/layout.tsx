import type { Metadata } from "next";
import type { ReactNode } from "react";
import { requireWorkspaceAccess } from "@/components/shell/session";
import { PortalShell } from "@/components/shell/shells";
import { GuestRecentMergeGate } from "@/components/discovery/guest-recent-merge-gate";

export const metadata: Metadata = { title: "Buyer | Tenzen.shop" };

/** Buyer shell. Guard: no session -> sign-in with ?next=; signed in without the buyer workspace -> PermissionDenied. */
export default async function BuyerLayout({ children }: { children: ReactNode }) {
  const access = await requireWorkspaceAccess("buyer");
  return (
    <PortalShell kind="buyer" access={access}>
      {children}
      {access.status === "ok" ? <GuestRecentMergeGate /> : null}
    </PortalShell>
  );
}
