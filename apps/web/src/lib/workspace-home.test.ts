import { describe, expect, it } from "vitest";
import { can, STAFF_ROLES, type Principal, type StaffRole } from "@tenzen/shared";
import { SIDEBARS, navFor } from "@/components/shell/nav-config";
import { consoleHomePath, withRoleHomes } from "./workspace-home";

const staff = (role: StaffRole): Principal => ({ userId: "u", staffRoles: [role], memberships: [], twoFactorVerified: true });

// Before T6-00 these homes were computed under the release switches (a sidebar narrowed by `gatedNav`, with a /help
// fallback while M5 was off). Every release switch is removed (T5-00, T6-00), so the home is the first sidebar item
// the role can see and there is no Help Center fallback.
describe("T1-00 role-specific console home (UX R2 N1)", () => {
  it("sends every staff role to a console page it can see, never a denied dashboard or the Help Center", () => {
    for (const role of STAFF_ROLES) {
      const p = staff(role);
      for (const kind of ["admin", "support"] as const) {
        const home = consoleHomePath(kind, p);
        const visible = navFor(SIDEBARS[kind], p).flatMap((g) => g.items).map((i) => i.href);
        expect(visible, `${role} ${kind} → ${home}`).toContain(home);
        expect(home, `${role} ${kind}`).not.toBe("/help");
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

  it("ticket-only staff open the ticket queue (was: the Help Center while M5 was off, M3 D4)", () => {
    for (const role of STAFF_ROLES) {
      const p = staff(role);
      if (!can(p, "support.dashboard.view") && can(p, "support.tickets.view")) {
        expect(consoleHomePath("support", p), role).toBe("/support/tickets");
      }
    }
    for (const role of ["verification", "moderator", "operations", "finance", "disputes"] as const) {
      expect(consoleHomePath("support", staff(role)), role).toBe("/support/tickets");
    }
  });

  it("admin homes are the first admin page the role holds", () => {
    for (const role of STAFF_ROLES) {
      const p = staff(role);
      const first = navFor(SIDEBARS.admin, p)[0]?.items[0]?.href;
      if (first) expect(consoleHomePath("admin", p), role).toBe(first);
    }
  });

  it("staff before 2FA see no item: the static home (its guard sends them to the 2FA step)", () => {
    const p = { ...staff("finance"), twoFactorVerified: false };
    expect(consoleHomePath("support", p)).toBe("/support");
    expect(consoleHomePath("admin", p)).toBe("/admin");
  });

  it("keeps the dashboards for roles that hold them and leaves customer workspaces alone", () => {
    expect(consoleHomePath("admin", staff("super_admin"))).toBe("/admin");
    expect(consoleHomePath("support", staff("super_admin"))).toBe("/support");
    const workspaces = [
      { kind: "buyer" as const, homePath: "/buyer" },
      { kind: "admin" as const, homePath: "/admin" },
      { kind: "support" as const, homePath: "/support" },
    ];
    expect(withRoleHomes(workspaces, staff("finance")).map((w) => w.homePath)).toEqual([
      "/buyer",
      "/admin",
      "/support/tickets",
    ]);
  });
});
