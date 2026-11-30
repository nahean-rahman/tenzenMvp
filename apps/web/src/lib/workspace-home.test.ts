import { describe, expect, it } from "vitest";
import { can, STAFF_ROLES, type Principal, type StaffRole } from "@tenzen/shared";
import { SIDEBARS, navFor } from "@/components/shell/nav-config";
import { consoleHomePath, withRoleHomes } from "./workspace-home";

const staff = (role: StaffRole): Principal => ({ userId: "u", staffRoles: [role], memberships: [], twoFactorVerified: true });

describe("T1-00 role-specific console home (UX R2 N1)", () => {
  it("sends every staff role to a console page it can see, never a denied dashboard", () => {
    for (const role of STAFF_ROLES) {
      const p = staff(role);
      for (const kind of ["admin", "support"] as const) {
        const home = consoleHomePath(kind, p);
        const item = SIDEBARS[kind].flatMap((g) => g.items).find((i) => i.href === home);
        expect(item, `${role} ${kind} → ${home}`).toBeTruthy();
        expect(navFor(SIDEBARS[kind], p).flatMap((g) => g.items).map((i) => i.href)).toContain(home);
      }
    }
  });

  it("Support Agent opens the Admin console at Verification, not the dashboard it is denied", () => {
    const p = staff("support");
    expect(can(p, "admin.dashboard.view")).toBe(false);
    expect(consoleHomePath("admin", p)).toBe("/admin/verification");
    expect(consoleHomePath("support", p)).toBe("/support");
  });

  it("Finance opens the Support console at the ticket queue, not the dashboard it is denied", () => {
    const p = staff("finance");
    expect(can(p, "support.dashboard.view")).toBe(false);
    expect(consoleHomePath("support", p)).toBe("/support/tickets");
    expect(consoleHomePath("admin", p)).toBe("/admin");
  });

  it("keeps the dashboards for roles that hold them and leaves customer workspaces alone", () => {
    expect(consoleHomePath("admin", staff("super_admin"))).toBe("/admin");
    expect(consoleHomePath("support", staff("super_admin"))).toBe("/support");
    const ws = withRoleHomes(
      [
        { kind: "buyer" as const, homePath: "/buyer" },
        { kind: "admin" as const, homePath: "/admin" },
        { kind: "support" as const, homePath: "/support" },
      ],
      staff("finance"),
    );
    expect(ws.map((w) => w.homePath)).toEqual(["/buyer", "/admin", "/support/tickets"]);
  });
});
