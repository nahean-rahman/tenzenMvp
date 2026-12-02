import type { ReactElement } from "react";
import { PermissionDenied } from "@tenzen/ui";
import { can, type PermissionKey } from "@tenzen/shared";
import { consoleHomePath } from "@/lib/workspace-home";
import { isEnabled } from "@/server/flags";
import { requirePermission } from "@/server/guards";
import type { ConsoleViewer } from "./case-workspace";

export type VerificationPageAccess =
  | { ok: true; viewer: ConsoleViewer; canExport: boolean; exportsEnabled: boolean; home: string }
  | { ok: false; element: ReactElement | null };

/**
 * Page guard for /admin/verification/** (spec 12 "Verification queue & documents": F Super Admin and Verification,
 * V Moderator, Operations, Disputes and Support, none for Finance). The console layout has already admitted the
 * caller; this page checks `admin.verification.view` itself and renders the permission-denied state with an exit to
 * the first console page the role can see (T1-00). Every API call checks again on the server.
 */
export async function verificationPageAccess(
  resource: string,
  key: PermissionKey = "admin.verification.view",
): Promise<VerificationPageAccess> {
  const r = await requirePermission("admin", key);
  const inConsole = r.ctx.workspaces.some((w) => w.kind === "admin");
  // Not in the Admin console at all: the layout already shows its own denied state.
  if (!inConsole) return { ok: false, element: null };
  const home = consoleHomePath("admin", r.ctx.principal, r.ctx.rules.releaseGates);
  if (!r.ok) {
    return {
      ok: false,
      element: (
        <div className="mx-auto max-w-(--layout-content-max)" data-testid="page-permission-denied">
          <PermissionDenied
            headingLevel={1}
            resource={resource}
            hint="Your staff role doesn't include supplier verification. Ask a Super Admin if you need access."
            exit={{ href: home, label: "Go to your console home" }}
          />
        </div>
      ),
    };
  }
  const [partialApprove, exportsEnabled] = await Promise.all([
    isEnabled("FF_VERIFICATION_PARTIAL_APPROVE"),
    isEnabled("FF_EXTRA_EXPORTS"),
  ]);
  return {
    ok: true,
    home,
    canExport: can(r.ctx.principal, "admin.audit.export"),
    exportsEnabled,
    viewer: {
      userId: r.ctx.user.id,
      canReview: can(r.ctx.principal, "admin.verification.review"),
      partialApprove,
    },
  };
}
