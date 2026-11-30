import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Breadcrumbs } from "@tenzen/ui";
import { SettingsNav } from "@/components/buyer/settings-nav";

export const metadata: Metadata = { title: "Account Settings | Tenzen.shop" };

/**
 * WF-029 Buyer Profile & Account Settings frame: breadcrumb, the page h1 and the tab strip. Presentational only; the
 * buyer layout guards the workspace and every tab page guards itself (docs/SYSTEM_ARCHITECTURE.md).
 */
export default function BuyerSettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="buyer-settings"
    >
      <Breadcrumbs
        items={[{ label: "Dashboard", href: "/buyer" }, { label: "Account Settings" }]}
      />
      <header className="flex flex-col gap-1">
        <h1 className="t-h1 text-ink">Account Settings</h1>
        <p className="t-body-lg text-ink-muted">
          Your details, company profile, team access and security.
        </p>
      </header>
      <SettingsNav />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
