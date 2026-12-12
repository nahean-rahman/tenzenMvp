import type { ReactNode } from "react";
import { GuestRecentMergeGate } from "@/components/discovery/guest-recent-merge-gate";
import { MarketplaceShell } from "@/components/shell/shells";

/** Public marketplace chrome: header (WF-110/111), mega menu (WF-112), search (WF-113), footer (WF-116). */
export default function MarketplaceLayout({ children }: { children: ReactNode }) {
  return (
    <MarketplaceShell>
      {children}
      <GuestRecentMergeGate />
    </MarketplaceShell>
  );
}
