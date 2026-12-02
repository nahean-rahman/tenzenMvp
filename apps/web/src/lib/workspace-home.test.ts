import { describe, expect, it } from "vitest";
import { can, STAFF_ROLES, type Principal, type StaffRole } from "@tenzen/shared";
import { SIDEBARS, gatedNav, navFor } from "@/components/shell/nav-config";
import { RELEASE_FALLBACK_HOME, consoleHomePath, withRoleHomes } from "./workspace-home";

const staff = (role: StaffRole): Principal => ({ userId: "u", staffRoles: [role], memberships: [], twoFactorVerified: true });
/** Every release switch on (M5 shipped). */
const ALL = { rfq: true, orders: true, money: true };
/** The code defaults after T3-30: M3 on, M4 off, M5 off. */
const SHIPPED = { rfq: true, orders: false, money: false };

describe("T1-00 role-specific console home (UX R2 N1)", () => {
  it.each([
    ["all switches on", ALL],
    ["shipped switches", SHIPPED],
    ["all switches off", {}],
  ] as const)("sends every staff role to a console page it can see, never a denied dashboard (%s)", (_, gates) => {
    for (const role of STAFF_ROLES) {
      const p = staff(role);
      for (const kind of ["admin", "support"] as const) {
        const home = consoleHomePath(kind, p, gates);
        if (home === RELEASE_FALLBACK_HOME) continue; // asserted below
        const visible = navFor(gatedNav(SIDEBARS[kind], gates), p).flatMap((g) => g.items).map((i) => i.href);
        expect(visible, `${role} ${kind} → ${home}`).toContain(home);
      }
    }
  });

  it("Support Agent opens the Admin console at Verification, not the dashboard it is denied", () => {
    const p = staff("support");
    expect(can(p, "admin.dashboard.view")).toBe(false);
    expect(consoleHomePath("admin", p, SHIPPED)).toBe("/admin/verification");
    expect(consoleHomePath("support", p, SHIPPED)).toBe("/support");
  });

  it("Finance opens the Support console at the ticket queue once M5 ships, not the dashboard it is denied", () => {
    const p = staff("finance");
    expect(can(p, "support.dashboard.view")).toBe(false);
    expect(consoleHomePath("support", p, ALL)).toBe("/support/tickets");
    expect(consoleHomePath("admin", p, ALL)).toBe("/admin");
  });

  it("M3 D4: ticket-only staff never resolve to /support/tickets while M5 is off; they get the Help Center", () => {
    for (const role of STAFF_ROLES) {
      const p = staff(role);
      for (const gates of [SHIPPED, {}, { rfq: true, orders: true, money: false }]) {
        const home = consoleHomePath("support", p, gates);
        expect(home, role).not.toBe("/support/tickets");
        expect(home, role).not.toMatch(/^\/support\/(tickets|search|kb)/);
        if (!can(p, "support.dashboard.view") && can(p, "support.tickets.view")) {
          expect(home, role).toBe(RELEASE_FALLBACK_HOME);
        }
      }
    }
    expect(RELEASE_FALLBACK_HOME).toBe("/help");
    for (const role of ["verification", "moderator", "operations", "finance", "disputes"] as const) {
      expect(consoleHomePath("support", staff(role), SHIPPED), role).toBe("/help");
    }
  });

  it("admin homes never land behind an off switch", () => {
    for (const role of STAFF_ROLES) {
      const home = consoleHomePath("admin", staff(role), SHIPPED);
      const m5 = ["/admin/disputes", "/admin/finance", "/admin/audit", "/admin/settings/roles", "/admin/orders", "/admin/shipments"];
      expect(m5, role).not.toContain(home);
    }
  });

  it("staff before 2FA see no item: the static home (its guard sends them to the 2FA step), not the fallback", () => {
    const p = { ...staff("finance"), twoFactorVerified: false };
    expect(consoleHomePath("support", p, SHIPPED)).toBe("/support");
    expect(consoleHomePath("admin", p, SHIPPED)).toBe("/admin");
  });

  it("keeps the dashboards for roles that hold them and leaves customer workspaces alone", () => {
    expect(consoleHomePath("admin", staff("super_admin"), SHIPPED)).toBe("/admin");
    expect(consoleHomePath("support", staff("super_admin"), SHIPPED)).toBe("/support");
    const workspaces = [
      { kind: "buyer" as const, homePath: "/buyer" },
      { kind: "admin" as const, homePath: "/admin" },
      { kind: "support" as const, homePath: "/support" },
    ];
    expect(withRoleHomes(workspaces, staff("finance"), ALL).map((w) => w.homePath)).toEqual([
      "/buyer",
      "/admin",
      "/support/tickets",
    ]);
    expect(withRoleHomes(workspaces, staff("finance"), SHIPPED).map((w) => w.homePath)).toEqual([
      "/buyer",
      "/admin",
      "/help",
    ]);
  });
});
