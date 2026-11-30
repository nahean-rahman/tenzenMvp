import { can, type PermissionKey } from "@tenzen/shared";
import { PermissionDenied } from "@tenzen/ui";
import { requireWorkspace } from "@/server/guards";
import type { SessionContext } from "@/server/session";

/** The caller's supplier workspace key (`supplier:SUP-1001`), used to switch before uploads (ME-02). */
export function supplierWorkspaceKey(ctx: SessionContext): string | null {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  return m ? `supplier:${m.companyPublicId}` : null;
}

/**
 * Server-side page guard for a supplier portal page ("every page guards itself"): the workspace guard (sign-in
 * redirect; the layout renders its own denial), then the page's permission key. `denied` → render
 * <SupplierPageDenied/>; `layout` → the layout already shows the denial, render nothing.
 */
export async function guardSupplierPage(
  key: PermissionKey,
): Promise<{ status: "ok"; ctx: SessionContext } | { status: "denied" } | { status: "layout" }> {
  const r = await requireWorkspace("supplier");
  if (!r.ok) return { status: "layout" };
  return can(r.ctx.principal, key) ? { status: "ok", ctx: r.ctx } : { status: "denied" };
}

/** Page-level permission-denied state inside the supplier portal (the layout already passed the workspace guard). */
export function SupplierPageDenied({ resource }: { resource: string }) {
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)" data-testid="permission-denied">
      <PermissionDenied
        headingLevel={1}
        resource={resource}
        hint="Your role in this company doesn't include it. Ask your company Owner for access."
        exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
      />
    </div>
  );
}
