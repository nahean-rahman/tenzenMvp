import type { ReactNode } from "react";
import { Breadcrumbs, InlineAlert } from "@tenzen/ui";
import { SupplierSettingsNav, type SupplierSettingsTab } from "./supplier-settings-nav";

/**
 * WF-055 "Notifications & Settings" frame for `/supplier/settings/{profile,security,notifications}` (03 §D; F-SUP-09,
 * F-NOT-01): breadcrumb, the page h1, the tab strip and, during a staff "view as" session, the read-only notice
 * (BR-IMP-02; every write answers 403 `impersonation_read_only`). Each tab is its own route with its own server guard.
 */
export function SupplierSettingsFrame({
  children,
  showTeam,
  readOnly,
}: {
  children: ReactNode;
  /** Team & Access is Owner only (supplier.team.manage); the tab shows only when the caller can open it. */
  showTeam: boolean;
  readOnly: boolean;
}) {
  const tabs: SupplierSettingsTab[] = [
    { href: "/supplier/settings/profile", label: "My Details" },
    { href: "/supplier/settings/security", label: "Security" },
    { href: "/supplier/settings/notifications", label: "Notifications" },
    ...(showTeam ? [{ href: "/supplier/settings/team", label: "Team & Access" }] : []),
  ];
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="supplier-settings">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/supplier" }, { label: "Settings" }]} />
      <header className="flex flex-col gap-1">
        <h1 className="t-h1 text-ink">Notifications &amp; Settings</h1>
        <p className="t-body-lg text-ink-muted">
          Your details, sign-in security and how you hear about orders, RFQs and verification.
        </p>
      </header>
      <SupplierSettingsNav tabs={tabs} />
      {readOnly ? (
        <div data-testid="read-only-notice">
          <InlineAlert tone="info" title="Read-only view">
            You are viewing this account as another user. Changes are disabled and this session is audit-logged.
          </InlineAlert>
        </div>
      ) : null}
      <div className="min-w-0">{children}</div>
    </div>
  );
}
