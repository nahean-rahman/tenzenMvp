import { can, type PermissionKey } from "@tenzen/shared";
import { PermissionDenied } from "@tenzen/ui";
import { requireWorkspace } from "@/server/guards";
import type { SessionContext } from "@/server/session";

/** The caller's buyer workspace key (`buyer:BUY-2001`), used to switch before uploads (ME-02). */
export function buyerWorkspaceKey(ctx: SessionContext): string | null {
  const m = ctx.memberships.find((x) => x.companyKind === "buyer");
  return m ? `buyer:${m.companyPublicId}` : null;
}

/**
 * Server-side page guard for a buyer page ("every page guards itself"): the workspace guard (sign-in redirect; the
 * buyer layout renders its own denial for supplier-only and staff users), then the page's permission key.
 * `denied` → render <BuyerPageDenied/>; `layout` → the layout already shows the denial, render nothing.
 */
export async function guardBuyerPage(
  key: PermissionKey,
): Promise<{ status: "ok"; ctx: SessionContext } | { status: "denied" } | { status: "layout" }> {
  const r = await requireWorkspace("buyer");
  if (!r.ok) return { status: "layout" };
  return can(r.ctx.principal, key) ? { status: "ok", ctx: r.ctx } : { status: "denied" };
}

/** Page-level permission-denied state inside the buyer portal (the layout already passed the workspace guard). */
export function BuyerPageDenied({
  resource,
  headingLevel = 1,
}: {
  resource: string;
  headingLevel?: 1 | 2;
}) {
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)" data-testid="permission-denied">
      <PermissionDenied
        headingLevel={headingLevel}
        resource={resource}
        hint="Your role in this company doesn't include it. Ask your company Owner for access."
        exit={{ href: "/buyer", label: "Go to Buyer Dashboard" }}
      />
    </div>
  );
}
