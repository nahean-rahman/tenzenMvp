import type { Metadata } from "next";
import { MarketplaceShell } from "@/components/shell/shells";
import { NotFoundContent } from "@/components/shell/system-pages";

export const metadata: Metadata = { title: "Page not found | Tenzen.shop" };

/** WF-122: every unknown URL (and every notFound()) renders this with the marketplace header and footer. */
export default function NotFound() {
  return (
    <MarketplaceShell>
      <NotFoundContent />
    </MarketplaceShell>
  );
}
