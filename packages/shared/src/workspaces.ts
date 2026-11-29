// Role-aware workspace switcher (D-13, BR-ACC-07, OpenAPI Workspace / ME-01 / ME-02).
import type { BuyerRole, StaffRole, SupplierRole } from "./permissions";

export const WORKSPACE_KINDS = ["buyer", "supplier", "admin", "support"] as const;
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number];

export interface Workspace {
  /** `buyer:BUY-2001` | `supplier:SUP-1001` | `admin` | `support` */
  key: string;
  kind: WorkspaceKind;
  label: string;
  roleLabel: string;
  homePath: string;
  /** Public company ID for buyer/supplier workspaces, null for consoles. */
  companyId: string | null;
}

export const WORKSPACE_HOME: Record<WorkspaceKind, string> = {
  buyer: "/buyer",
  supplier: "/supplier",
  admin: "/admin",
  support: "/support",
};

/** Where an unauthenticated visitor of each workspace signs in (spec 03 §B, BR-AUTH-14). */
export const WORKSPACE_SIGN_IN: Record<WorkspaceKind, string> = {
  buyer: "/auth/sign-in",
  supplier: "/auth/sign-in",
  admin: "/admin/sign-in",
  support: "/support/sign-in",
};

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  manager: "Manager",
  viewer: "Viewer",
  sales: "Sales",
  logistics: "Logistics",
  finance: "Finance",
  super_admin: "Super Admin",
  verification: "Verification Officer",
  moderator: "Moderator",
  operations: "Operations",
  disputes: "Dispute Manager",
  support: "Support Agent",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

export interface WorkspaceSource {
  memberships: readonly {
    companyKind: "buyer" | "supplier";
    companyPublicId: string;
    companyName: string;
    role: BuyerRole | SupplierRole;
  }[];
  staffRoles: readonly StaffRole[];
}

/**
 * Spec 12 "Staff roles" table, row "Support tickets": F = full, E = edit (own category for Verification and
 * Moderator). Every role with E or F works tickets, so it holds the Support console (BR-ACC-12).
 */
export const STAFF_SUPPORT_TICKETS_CAPABILITY: Record<StaffRole, "F" | "E" | "V" | "-"> = {
  super_admin: "F",
  verification: "E",
  moderator: "E",
  operations: "E",
  finance: "E",
  disputes: "E",
  support: "F",
};

/** Rule switches that come from feature flags (the caller resolves the flags; this module stays pure). */
export interface ConsoleRuleOptions {
  /**
   * FF_SUPPORT_NO_ADMIN_CONSOLE (BR-ACC-13, proposed, B-46): a user whose only staff role is Support does not hold
   * the Admin console. Off by default: every staff role holds the Admin console shell (spec 12, ROLES_AND_PERMISSIONS
   * `console.admin.access`); Admin pages still check their own keys (the dashboard needs `admin.dashboard.view`).
   */
  supportNoAdminConsole?: boolean;
}

/**
 * THE rule for which staff console a user may enter (BR-ACC-12). The console page guards (requireWorkspace) and the
 * ME-01 workspace switcher (workspacesFor) both derive from this function, so they can never disagree (QA-02).
 */
export function consoleAccessFor(
  staffRoles: readonly StaffRole[],
  opts: ConsoleRuleOptions = {},
): { admin: boolean; support: boolean } {
  const supportOnly = staffRoles.length > 0 && staffRoles.every((r) => r === "support");
  const admin = staffRoles.length > 0 && !(opts.supportNoAdminConsole && supportOnly);
  const support = staffRoles.some(
    (r) => r === "support" || r === "super_admin" || ["E", "F"].includes(STAFF_SUPPORT_TICKETS_CAPABILITY[r]),
  );
  return { admin, support };
}

/**
 * Only the workspaces the user holds a role in (D-13): one per company membership, plus the staff consoles from
 * consoleAccessFor (BR-ACC-12).
 */
export function workspacesFor(src: WorkspaceSource, opts: ConsoleRuleOptions = {}): Workspace[] {
  const out: Workspace[] = [];
  for (const kind of ["buyer", "supplier"] as const) {
    const m = src.memberships.find((x) => x.companyKind === kind);
    if (!m) continue;
    out.push({
      key: `${kind}:${m.companyPublicId}`,
      kind,
      label: m.companyName,
      roleLabel: `${kind === "buyer" ? "Buyer" : "Supplier"} workspace - ${roleLabel(m.role)}`,
      homePath: WORKSPACE_HOME[kind],
      companyId: m.companyPublicId,
    });
  }
  const staff = src.staffRoles;
  const staffLabel = staff.map(roleLabel).join(", ");
  const consoles = consoleAccessFor(staff, opts);
  if (consoles.admin) {
    out.push({
      key: "admin",
      kind: "admin",
      label: "Admin console",
      roleLabel: `Admin console - ${staffLabel}`,
      homePath: WORKSPACE_HOME.admin,
      companyId: null,
    });
  }
  if (consoles.support) {
    out.push({
      key: "support",
      kind: "support",
      label: "Support console",
      roleLabel: `Support console - ${staffLabel}`,
      homePath: WORKSPACE_HOME.support,
      companyId: null,
    });
  }
  return out;
}

/** Parses a workspace key; returns null when malformed. */
export function parseWorkspaceKey(
  key: string,
): { kind: WorkspaceKind; companyPublicId: string | null } | null {
  if (key === "admin" || key === "support") return { kind: key, companyPublicId: null };
  const m = /^(buyer|supplier):((?:BUY|SUP)-\d{4,8})$/.exec(key);
  if (!m) return null;
  const kind = m[1] as "buyer" | "supplier";
  if ((kind === "buyer") !== m[2]!.startsWith("BUY-")) return null;
  return { kind, companyPublicId: m[2]! };
}

/** The stored active workspace if still valid, else the first workspace the user holds (or null). */
export function resolveActiveWorkspace(
  stored: string | null | undefined,
  workspaces: readonly Workspace[],
): Workspace | null {
  return workspaces.find((w) => w.key === stored) ?? workspaces[0] ?? null;
}
