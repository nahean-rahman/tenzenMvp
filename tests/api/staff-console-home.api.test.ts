// T1-00 on the server: ME-01 `workspaces[].homePath` and the /auth/continue redirect use the same role-specific
// console home the shell computes (consoleHomePath: first nav item the role can see), for every staff role, so no
// role is sent to a console dashboard it is denied. M3 D4 (ADR-007 §8 amendment): homes skip pages behind an off release
// switch. M5 D1 (T5-19): FF_RELEASE_M5_MONEY_SUPPORT ships on, so ticket-only staff now open the ticket queue
// /support/tickets (before T5-19 they got the Help Center; the expected behaviour changed by D1).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STAFF_ROLES, can, type StaffRole } from "@tenzen/shared";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { SIDEBARS, gatedNav, navFor } from "../../apps/web/src/components/shell/nav-config";
import { RELEASE_FALLBACK_HOME, consoleHomePath } from "../../apps/web/src/lib/workspace-home";
import { continueTarget } from "../../apps/web/src/server/continue-target";
import { resolveSession } from "../../apps/web/src/server/session";
import { call, db, json, makeRequest, type Jar } from "./_helpers";
import { staff, staffWithout2fa } from "./_verification";

afterAll(async () => db.$disconnect());

/**
 * Expected homes per role (admin console, support console) with the shipped release switches (M5
 * FF_RELEASE_M5_MONEY_SUPPORT on since T5-19, so the ticket queue /support/tickets is the support home of roles without
 * the dashboard key); null = no such console.
 */
const EXPECTED: Record<StaffRole, { admin: string; support: string | null }> = {
  super_admin: { admin: "/admin", support: "/support" },
  verification: { admin: "/admin", support: "/support/tickets" },
  moderator: { admin: "/admin", support: "/support/tickets" },
  operations: { admin: "/admin", support: "/support/tickets" },
  finance: { admin: "/admin", support: "/support/tickets" },
  disputes: { admin: "/admin", support: "/support/tickets" },
  support: { admin: "/admin/verification", support: "/support" },
};

const users = new Map<StaffRole, Awaited<ReturnType<typeof staff>>>();
beforeAll(async () => {
  for (const role of STAFF_ROLES) users.set(role, await staff(role, `Home ${role}`));
}, 120_000);

const ctxOf = async (jar: Jar) => (await resolveSession(makeRequest("/auth/continue", { jar }).headers)).ctx;

describe("ME-01 homePath = role-specific console home (T1-00)", () => {
  it.each(STAFF_ROLES)("%s", async (role) => {
    const u = users.get(role)!;
    const res = await call(getMe, "/api/v1/me", { jar: u.jar });
    expect(res.status).toBe(200);
    const ws = (await json(res)).workspaces as { kind: string; homePath: string }[];
    const homes = Object.fromEntries(ws.filter((w) => w.kind === "admin" || w.kind === "support").map((w) => [w.kind, w.homePath]));
    expect(homes).toEqual(
      Object.fromEntries(Object.entries(EXPECTED[role]).filter(([, v]) => v !== null)),
    );
    // Same answer as the shell's function, and a page the role can actually see.
    const ctx = (await ctxOf(u.jar))!;
    // T5-19 (D1): the M5 switch ships on, so no role falls back to the Help Center any more.
    expect(ctx.rules.releaseGates.money).toBe(true);
    for (const [kind, path] of Object.entries(homes) as ["admin" | "support", string][]) {
      expect(path).toBe(consoleHomePath(kind, ctx.principal, ctx.rules.releaseGates));
      expect(path).not.toBe(RELEASE_FALLBACK_HOME);
      const visible = navFor(gatedNav(SIDEBARS[kind], ctx.rules.releaseGates), ctx.principal);
      expect(visible.flatMap((g) => g.items).map((i) => i.href)).toContain(path);
    }
    if (!can(ctx.principal, "admin.dashboard.view")) expect(homes.admin).not.toBe("/admin");
    if (!can(ctx.principal, "support.dashboard.view") && homes.support) expect(homes.support).not.toBe("/support");
  });
});

describe("/auth/continue redirect (BR-AUTH-17) opens the same home", () => {
  it.each(STAFF_ROLES)("%s", async (role) => {
    const ctx = (await ctxOf(users.get(role)!.jar))!;
    const active = ctx.activeWorkspace ?? ctx.workspaces[0]!;
    const target = continueTarget(ctx, null);
    expect(target).toBe(EXPECTED[role][active.kind as "admin" | "support"]);
    // A validated `next` still wins.
    expect(continueTarget(ctx, "/admin/users")).toBe("/admin/users");
  });

  it("Support Agent lands on Admin › Verification, not the denied admin dashboard", async () => {
    const ctx = (await ctxOf(users.get("support")!.jar))!;
    expect(can(ctx.principal, "admin.dashboard.view")).toBe(false);
    expect(continueTarget(ctx, null)).toBe("/admin/verification");
  });

  it("staff without 2FA still go to the 2FA step first; signed out goes to sign-in", async () => {
    const u = await staffWithout2fa("finance");
    const ctx = (await ctxOf(u.jar))!;
    expect(continueTarget(ctx, null)).toBe("/admin/sign-in?step=two-factor");
    expect(continueTarget(null, "/admin/users")).toBe("/auth/sign-in?next=%2Fadmin%2Fusers");
  });
});
