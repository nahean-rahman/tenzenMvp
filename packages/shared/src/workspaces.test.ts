import { describe, expect, it } from "vitest";
import { STAFF_ROLES, type StaffRole } from "./permissions";
import {
  STAFF_SUPPORT_TICKETS_CAPABILITY,
  consoleAccessFor,
  parseWorkspaceKey,
  resolveActiveWorkspace,
  workspacesFor,
} from "./workspaces";

const buyer = { companyKind: "buyer" as const, companyPublicId: "BUY-2001", companyName: "Nordlicht Home GmbH", role: "owner" as const };
const supplier = { companyKind: "supplier" as const, companyPublicId: "SUP-1001", companyName: "Rupsha Jute Mills", role: "sales" as const };

describe("role-aware workspace switcher (D-13)", () => {
  it.each([
    ["no roles", [], [], []],
    ["buyer only", [buyer], [], ["buyer:BUY-2001"]],
    ["buyer + supplier", [buyer, supplier], [], ["buyer:BUY-2001", "supplier:SUP-1001"]],
    ["super admin", [], ["super_admin"], ["admin", "support"]],
    // FF_SUPPORT_NO_ADMIN_CONSOLE off (default): spec 12 console.admin.access is held by every staff role.
    ["support only", [], ["support"], ["admin", "support"]],
    // Spec 12 "Support tickets: E" for Finance, so Finance also holds the Support console (BR-ACC-12).
    ["finance", [], ["finance"], ["admin", "support"]],
    ["finance + support", [], ["finance", "support"], ["admin", "support"]],
  ] as const)("%s", (_l, memberships, staffRoles, keys) => {
    expect(workspacesFor({ memberships, staffRoles }).map((w) => w.key)).toEqual(keys);
  });

  it("with FF_SUPPORT_NO_ADMIN_CONSOLE on, only a support-only user loses the Admin console (BR-ACC-13)", () => {
    const on = { supportNoAdminConsole: true };
    expect(workspacesFor({ memberships: [], staffRoles: ["support"] }, on).map((w) => w.key)).toEqual(["support"]);
    expect(workspacesFor({ memberships: [], staffRoles: ["support", "finance"] }, on).map((w) => w.key)).toEqual([
      "admin",
      "support",
    ]);
    for (const role of STAFF_ROLES.filter((r) => r !== "support")) {
      expect(consoleAccessFor([role], on), role).toEqual({ admin: true, support: true });
    }
  });

  it("every staff role whose spec 12 'Support tickets' capability is E or F holds the Support console", () => {
    for (const role of STAFF_ROLES) {
      expect(["E", "F"]).toContain(STAFF_SUPPORT_TICKETS_CAPABILITY[role]);
      expect(consoleAccessFor([role]).support, role).toBe(true);
      expect(consoleAccessFor([role]).admin, role).toBe(true);
    }
    expect(consoleAccessFor([] as StaffRole[])).toEqual({ admin: false, support: false });
  });

  it("the switcher lists exactly the consoles consoleAccessFor allows, for every role and flag value", () => {
    for (const supportNoAdminConsole of [false, true])
      for (const role of STAFF_ROLES) {
        const access = consoleAccessFor([role], { supportNoAdminConsole });
        const kinds = workspacesFor({ memberships: [], staffRoles: [role] }, { supportNoAdminConsole }).map(
          (w) => w.kind,
        );
        expect(kinds.includes("admin"), `${role} admin`).toBe(access.admin);
        expect(kinds.includes("support"), `${role} support`).toBe(access.support);
      }
  });

  it("labels and home paths", () => {
    const [ws] = workspacesFor({ memberships: [supplier], staffRoles: [] });
    expect(ws).toEqual({
      key: "supplier:SUP-1001",
      kind: "supplier",
      label: "Rupsha Jute Mills",
      roleLabel: "Supplier workspace - Sales",
      homePath: "/supplier",
      companyId: "SUP-1001",
    });
  });

  it("parses keys and rejects mismatched prefixes", () => {
    expect(parseWorkspaceKey("buyer:BUY-2001")).toEqual({ kind: "buyer", companyPublicId: "BUY-2001" });
    expect(parseWorkspaceKey("admin")).toEqual({ kind: "admin", companyPublicId: null });
    expect(parseWorkspaceKey("buyer:SUP-1001")).toBeNull();
    expect(parseWorkspaceKey("root")).toBeNull();
  });

  it("falls back to the first workspace when the stored key is no longer valid", () => {
    const ws = workspacesFor({ memberships: [buyer, supplier], staffRoles: [] });
    expect(resolveActiveWorkspace("supplier:SUP-1001", ws)?.key).toBe("supplier:SUP-1001");
    expect(resolveActiveWorkspace("supplier:SUP-9999", ws)?.key).toBe("buyer:BUY-2001");
    expect(resolveActiveWorkspace(null, [])).toBeNull();
  });
});
