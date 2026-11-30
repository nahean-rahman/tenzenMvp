// AUSR-01..13 (T1-17, T1-18): admin user directory, account actions with the self / staff / last-Super-Admin guards
// (BR-ADM-13/14, BR-AUTH-13), CSV export (Super Admin only), staff invitations (M-8) and their acceptance through
// TEAM-08/09/06 with several roles. Real route handlers, Better Auth and PostgreSQL.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { GET as listUsers } from "../../apps/web/src/app/api/v1/admin/users/route";
import { GET as exportUsers } from "../../apps/web/src/app/api/v1/admin/users/export/route";
import { POST as bulkSuspend } from "../../apps/web/src/app/api/v1/admin/users/bulk-suspend/route";
import { GET as getUser } from "../../apps/web/src/app/api/v1/admin/users/[userId]/route";
import { POST as suspend } from "../../apps/web/src/app/api/v1/admin/users/[userId]/suspend/route";
import { POST as reactivate } from "../../apps/web/src/app/api/v1/admin/users/[userId]/reactivate/route";
import { POST as deactivate } from "../../apps/web/src/app/api/v1/admin/users/[userId]/deactivate/route";
import { POST as resetAccess } from "../../apps/web/src/app/api/v1/admin/users/[userId]/reset-access/route";
import { PUT as staffRoles } from "../../apps/web/src/app/api/v1/admin/users/[userId]/staff-roles/route";
import { GET as listInvites, POST as inviteStaff } from "../../apps/web/src/app/api/v1/admin/staff-invitations/route";
import { DELETE as revokeInvite } from "../../apps/web/src/app/api/v1/admin/staff-invitations/[invitationId]/route";
import { POST as resendInvite } from "../../apps/web/src/app/api/v1/admin/staff-invitations/[invitationId]/resend/route";
import { POST as acceptInvite } from "../../apps/web/src/app/api/v1/invitations/accept/route";
import { POST as lookupInvite } from "../../apps/web/src/app/api/v1/invitations/lookup/route";
import { POST as registerInvite } from "../../apps/web/src/app/api/v1/invitations/register/route";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { resetClock } from "../../apps/web/src/server/clock";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { __private } from "../../apps/web/src/server/services/admin-users";
import { call, createBuyer, createSupplier, createUser, db, json, signIn, uniqueEmail } from "./_helpers";
import { auditActions, staffWith2fa, staffWithout2fa } from "./_staff";

afterEach(() => {
  resetClock();
  resetFlagCache();
});
afterAll(async () => db.$disconnect());

const reason = { reason: "Fictional test reason" };
const p = (userId: string) => ({ params: { userId } });

/** The invitation token from the newest invitation email to `email`. */
async function inviteToken(email: string): Promise<string> {
  const row = await db.emailOutbox.findFirst({ where: { toEmail: email, template: "invitation" }, orderBy: { createdAt: "desc" } });
  const m = /\/auth\/invite\/([A-Za-z0-9_-]+)/.exec(row?.text ?? "");
  if (!m) throw new Error(`no invitation email for ${email}`);
  return m[1]!;
}

/** Runs `fn` while every OTHER active Super Admin in the shared test database is out of the way (BR-ADM-14 tests). */
async function aloneWith(keep: string[], fn: () => Promise<void>) {
  const others = await db.user.findMany({
    where: { status: "active", id: { notIn: keep }, staffRoles: { some: { role: "super_admin" } } },
    select: { id: true },
  });
  const ids = others.map((o) => o.id);
  await db.user.updateMany({ where: { id: { in: ids } }, data: { status: "deactivated" } });
  try {
    await fn();
  } finally {
    await db.user.updateMany({ where: { id: { in: ids } }, data: { status: "active" } });
  }
}

describe("AUSR-01 / AUSR-02 directory and detail", () => {
  it("lists users by tab with filters for every staff role; detail carries sessions, activity and allowed actions", async () => {
    const b = await createBuyer("ausr-list");
    const s = await createSupplier("ausr-list-s");
    const finance = await staffWith2fa(["finance"]);
    const sa = await staffWith2fa(["super_admin"]);

    const buyers = await json(await call(listUsers, `/api/v1/admin/users?type=buyer&q=${encodeURIComponent(b.email)}`, { jar: finance.jar }));
    expect(buyers.items).toHaveLength(1);
    expect(buyers.items[0]).toMatchObject({
      id: b.id,
      email: b.email,
      type: "buyer",
      roles: ["owner"],
      status: "active",
      company: { id: b.company.publicId, kind: "buyer" },
      country: "DE",
      emailVerified: true,
    });
    const sup = await json(await call(listUsers, `/api/v1/admin/users?type=supplier&verificationLevel=verified&q=${encodeURIComponent(s.email)}`, { jar: finance.jar }));
    expect(sup.items.map((x: { id: string }) => x.id)).toEqual([s.id]);
    expect(sup.items[0].verificationLevel).toBe("verified");
    const staff = await json(await call(listUsers, `/api/v1/admin/users?type=staff&role=finance&q=${encodeURIComponent(finance.email)}`, { jar: sa.jar }));
    expect(staff.items[0]).toMatchObject({ id: finance.id, type: "staff", roles: ["finance"], twoFactorEnabled: true });

    // Paging: limit 1 → nextCursor → next page.
    const p1 = await json(await call(listUsers, "/api/v1/admin/users?limit=1&sort=joined_asc", { jar: sa.jar }));
    expect(p1.items).toHaveLength(1);
    const p2 = await json(await call(listUsers, `/api/v1/admin/users?limit=1&sort=joined_asc&cursor=${p1.nextCursor}`, { jar: sa.jar }));
    expect(p2.items[0].id).not.toBe(p1.items[0].id);

    const d = await json(await call(getUser, `/api/v1/admin/users/${b.id}`, { jar: sa.jar, ...p(b.id) }));
    expect(d.user.id).toBe(b.id);
    expect(d.memberships[0]).toMatchObject({ companyKind: "buyer", companyId: b.company.publicId, role: "owner" });
    expect(d.sessions.length).toBeGreaterThan(0);
    expect(d.sessions[0].ipMasked).toMatch(/\.x$/);
    expect(d.linked).toEqual({ orders: 0, rfqs: 0, inquiries: 0, tickets: 0 });
    expect(d.allowedActions).toEqual(expect.arrayContaining(["suspend", "reset_access", "send_reset_link", "impersonate"]));
    expect(d.allowedActions).not.toContain("assign_roles");
    const fin = await json(await call(getUser, "/x", { jar: finance.jar, ...p(b.id) }));
    expect(fin.allowedActions).toEqual([]);
  });

  it("401 without a session, 403 for buyers/suppliers and for staff without 2FA, 422 bad query, 404 unknown user", async () => {
    const b = await createBuyer("ausr-deny");
    const s = await createSupplier("ausr-deny-s");
    const no2fa = await staffWithout2fa(["super_admin"]);
    const sa = await staffWith2fa(["super_admin"]);
    expect((await call(listUsers, "/api/v1/admin/users")).status).toBe(401);
    for (const jar of [b.jar, s.jar]) {
      const r = await call(listUsers, "/api/v1/admin/users", { jar });
      expect(r.status).toBe(403);
      expect((await json(r)).error.details.reason).toBe("staff_only");
      // Cross-tenant attempt: a supplier cannot read another user's detail either (403 before any lookup).
      expect((await call(getUser, "/x", { jar, ...p(b.id) })).status).toBe(403);
    }
    const r = await call(listUsers, "/api/v1/admin/users", { jar: no2fa.jar });
    expect(r.status).toBe(403);
    expect((await json(r)).error.details.reason).toBe("two_factor_required");
    expect((await call(listUsers, "/api/v1/admin/users?type=robots", { jar: sa.jar })).status).toBe(422);
    expect((await call(listUsers, "/api/v1/admin/users?role=pilot", { jar: sa.jar })).status).toBe(422);
    expect((await call(listUsers, "/api/v1/admin/users?cursor=bad", { jar: sa.jar })).status).toBe(422);
    expect((await call(getUser, "/x", { jar: sa.jar, ...p("00000000-0000-4000-8000-000000000000") })).status).toBe(404);
    expect((await call(getUser, "/x", { jar: sa.jar, ...p("not-a-uuid") })).status).toBe(404);
  });
});

describe("AUSR-03 / AUSR-04 / AUSR-08 suspend and reactivate", () => {
  it("suspends (sessions revoked, audited), refuses repeats, self and staff targets for Operations; reactivates", async () => {
    const b = await createBuyer("ausr-susp");
    const ops = await staffWith2fa(["operations"]);
    const fin = await staffWith2fa(["finance"]);
    const otherStaff = await staffWith2fa(["moderator"]);

    expect((await call(suspend, "/x", { jar: fin.jar, body: reason, ...p(b.id) })).status).toBe(403);
    expect((await call(suspend, "/x", { jar: ops.jar, body: { reason: "x" }, ...p(b.id) })).status).toBe(422);
    expect((await call(suspend, "/x", { jar: ops.jar, body: reason, ...p("00000000-0000-4000-8000-000000000001") })).status).toBe(404);

    const ok = await call(suspend, "/x", { jar: ops.jar, body: reason, ...p(b.id) });
    expect(ok.status).toBe(200);
    expect((await json(ok)).status).toBe("suspended");
    expect(await db.session.count({ where: { userId: b.id } })).toBe(0);
    expect((await call(getMe, "/api/v1/me", { jar: b.jar })).status).toBe(401);
    expect(await auditActions(b.id)).toContain("user.suspended");

    const again = await call(suspend, "/x", { jar: ops.jar, body: reason, ...p(b.id) });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("invalid_state_transition");

    const self = await call(suspend, "/x", { jar: ops.jar, body: reason, ...p(ops.id) });
    expect(self.status).toBe(403); // a staff target (even self) needs admin.staff.manage first
    const staffTarget = await call(suspend, "/x", { jar: ops.jar, body: reason, ...p(otherStaff.id) });
    expect(staffTarget.status).toBe(403);
    expect((await json(staffTarget)).error.details.reason).toBe("missing_permission");

    const back = await call(reactivate, "/x", { jar: ops.jar, body: reason, ...p(b.id) });
    expect(back.status).toBe(200);
    expect((await json(back)).status).toBe("active");
    expect((await call(reactivate, "/x", { jar: ops.jar, body: reason, ...p(b.id) })).status).toBe(409);
    expect(await auditActions(b.id)).toContain("user.reactivated");
  });

  it("Super Admin: self → 409 self_action; bulk suspend reports per item", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const self = await call(suspend, "/x", { jar: sa.jar, body: reason, ...p(sa.id) });
    expect(self.status).toBe(409);
    expect((await json(self)).error.details.reason).toBe("self_action");

    const a = await createBuyer("bulk-a");
    const c = await createSupplier("bulk-c");
    const missing = "00000000-0000-4000-8000-000000000002";
    const r = await call(bulkSuspend, "/x", { jar: sa.jar, body: { userIds: [a.id, c.id, sa.id, missing], reason: "Fictional bulk reason" } });
    expect(r.status).toBe(200);
    const { results } = await json(r);
    expect(results).toEqual([
      { id: a.id, ok: true, error: null },
      { id: c.id, ok: true, error: null },
      { id: sa.id, ok: false, error: expect.objectContaining({ code: "CONFLICT" }) },
      { id: missing, ok: false, error: expect.objectContaining({ code: "NOT_FOUND" }) },
    ]);
    expect((await call(bulkSuspend, "/x", { jar: sa.jar, body: { userIds: [], reason: "Fictional bulk reason" } })).status).toBe(422);
  });
});

describe("AUSR-10 deactivate and AUSR-06 staff roles (BR-ADM-13/14)", () => {
  it("deactivates staff only (422 not_staff), not self, reactivation only by Super Admin", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const ops = await staffWith2fa(["operations"]);
    const mod = await staffWith2fa(["moderator"]);
    const b = await createBuyer("deact-b");

    expect((await call(deactivate, "/x", { jar: ops.jar, body: reason, ...p(mod.id) })).status).toBe(403);
    const notStaff = await call(deactivate, "/x", { jar: sa.jar, body: reason, ...p(b.id) });
    expect(notStaff.status).toBe(422);
    expect((await json(notStaff)).error.details.issues[0].code).toBe("not_staff");
    const self = await call(deactivate, "/x", { jar: sa.jar, body: reason, ...p(sa.id) });
    expect(self.status).toBe(409);
    expect((await json(self)).error.details.reason).toBe("self_action");

    const ok = await call(deactivate, "/x", { jar: sa.jar, body: reason, ...p(mod.id) });
    expect(ok.status).toBe(200);
    expect((await json(ok)).status).toBe("deactivated");
    expect(await db.session.count({ where: { userId: mod.id } })).toBe(0);
    expect((await signIn(mod.email)).res.status).not.toBe(200);
    expect((await call(deactivate, "/x", { jar: sa.jar, body: reason, ...p(mod.id) })).status).toBe(409);

    // Operations may reactivate suspended users but not a deactivated staff account.
    const opsTry = await call(reactivate, "/x", { jar: ops.jar, body: reason, ...p(mod.id) });
    expect(opsTry.status).toBe(403);
    const back = await call(reactivate, "/x", { jar: sa.jar, body: reason, ...p(mod.id) });
    expect(back.status).toBe(200);
    expect(await auditActions(mod.id)).toEqual(expect.arrayContaining(["user.deactivated", "user.reactivated"]));
  });

  it("replaces staff roles with an audit row; 422 for non-staff, 409 self, 403 for non-Super-Admins", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const target = await staffWith2fa(["support"]);
    const ops = await staffWith2fa(["operations"]);
    const b = await createBuyer("roles-b");
    const body = { roles: ["support", "moderator"], reason: "Fictional role change" };
    expect((await call(staffRoles, "/x", { method: "PUT", jar: ops.jar, body, ...p(target.id) })).status).toBe(403);
    expect((await call(staffRoles, "/x", { method: "PUT", jar: sa.jar, body: { roles: [], reason: "Fictional" }, ...p(target.id) })).status).toBe(422);
    expect((await call(staffRoles, "/x", { method: "PUT", jar: sa.jar, body, ...p(b.id) })).status).toBe(422);
    const self = await call(staffRoles, "/x", { method: "PUT", jar: sa.jar, body, ...p(sa.id) });
    expect(self.status).toBe(409);
    const ok = await call(staffRoles, "/x", { method: "PUT", jar: sa.jar, body, ...p(target.id) });
    expect(ok.status).toBe(200);
    expect((await json(ok)).staffRoles.sort()).toEqual(["moderator", "support"]);
    const row = await db.auditLog.findFirstOrThrow({ where: { entityId: target.id, action: "staff.roles_changed" } });
    expect(row.after).toMatchObject({ roles: expect.arrayContaining(["support", "moderator"]) });
  });

  it("BR-ADM-14: of two concurrent demotions between the only two Super Admins exactly one wins (409 last_owner)", async () => {
    const a = await staffWith2fa(["super_admin"], "sa-a");
    const b = await staffWith2fa(["super_admin"], "sa-b");
    await aloneWith([a.id, b.id], async () => {
      const body = { roles: ["support"], reason: "Fictional demotion" };
      const [ra, rb] = await Promise.all([
        call(staffRoles, "/x", { method: "PUT", jar: a.jar, body, ...p(b.id) }),
        call(staffRoles, "/x", { method: "PUT", jar: b.jar, body, ...p(a.id) }),
      ]);
      const statuses = [ra.status, rb.status].sort();
      // The loser either hits the last-owner guard or, having just lost the role itself, the permission check.
      expect(statuses[0]).toBe(200);
      expect([403, 409]).toContain(statuses[1]);
      const loser = ra.status === 200 ? rb : ra;
      if (loser.status === 409) expect((await json(loser)).error.details.reason).toBe("last_owner");
      const left = await db.staffRoleAssignment.count({ where: { userId: { in: [a.id, b.id] }, role: "super_admin" } });
      expect(left).toBe(1);
    });
  });

  it("BR-ADM-14 guard: refuses when the target is the only active Super Admin (checked inside a rolled-back transaction)", async () => {
    // Through the API the caller is itself an active Super Admin, so only a race (test above) can reach the guard.
    const lone = await createUser({ email: uniqueEmail("sa-lone"), staffRoles: ["super_admin"] });
    const rollback = new Error("rollback");
    const err = await db
      .$transaction(async (tx) => {
        await tx.user.updateMany({ where: { id: { not: lone.id }, staffRoles: { some: { role: "super_admin" } } }, data: { status: "deactivated" } });
        const r = await __private.assertNotLastSuperAdmin(tx, lone.id, "suspended").catch((e: unknown) => e);
        // A non-Super-Admin target is never blocked.
        const b = await createUser({ email: uniqueEmail("not-sa") });
        await __private.assertNotLastSuperAdmin(tx, b.id, "suspended");
        throw Object.assign(rollback, { inner: r });
      })
      .catch((e: Error & { inner?: unknown }) => e.inner);
    expect(err).toMatchObject({ status: 409, details: { reason: "last_owner" } });
    expect(await db.user.count({ where: { status: "active", staffRoles: { some: { role: "super_admin" } } } })).toBeGreaterThan(0);
  });
});

describe("AUSR-05 reset access and AUSR-07 export", () => {
  it("Support may only send a reset link; Operations revokes sessions and resets 2FA; everything audited", async () => {
    const b = await createBuyer("reset-b");
    const support = await staffWith2fa(["support"]);
    const ops = await staffWith2fa(["operations"]);
    const sa = await staffWith2fa(["super_admin"]);
    const mod = await staffWith2fa(["moderator"]);

    const deny = await call(resetAccess, "/x", { jar: support.jar, body: { revokeSessions: true, reason: "Fictional" }, ...p(b.id) });
    expect(deny.status).toBe(403);
    const link = await call(resetAccess, "/x", { jar: support.jar, body: { sendResetLink: true, reason: "Fictional" }, ...p(b.id) });
    expect(link.status).toBe(200);
    expect(await json(link)).toEqual({ resetLinkSent: true, sessionsRevoked: 0, twoFactorReset: false });
    expect(await db.emailOutbox.count({ where: { toEmail: b.email, template: "password_reset" } })).toBe(1);
    expect((await call(resetAccess, "/x", { jar: ops.jar, body: { reason: "Fictional" }, ...p(b.id) })).status).toBe(422);

    const rev = await call(resetAccess, "/x", { jar: ops.jar, body: { revokeSessions: true, reason: "Fictional" }, ...p(b.id) });
    expect(await json(rev)).toMatchObject({ sessionsRevoked: 1, twoFactorReset: false });
    expect(await auditActions(b.id)).toEqual(expect.arrayContaining(["user.reset_link_sent", "user.access_reset"]));

    // Staff 2FA reset needs admin.staff.manage (Super Admin) and forces re-enrolment.
    expect((await call(resetAccess, "/x", { jar: ops.jar, body: { resetTwoFactor: true, reason: "Fictional" }, ...p(mod.id) })).status).toBe(403);
    const tf = await call(resetAccess, "/x", { jar: sa.jar, body: { resetTwoFactor: true, reason: "Fictional" }, ...p(mod.id) });
    expect(await json(tf)).toMatchObject({ twoFactorReset: true });
    expect((await db.user.findUniqueOrThrow({ where: { id: mod.id } })).twoFactorEnabled).toBe(false);
  });

  it("exports CSV for Super Admin only, with formula-safe cells and an audit row", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const ops = await staffWith2fa(["operations"]);
    const evil = await createUser({ email: uniqueEmail("csv"), name: "=HYPERLINK(\"x\")" });
    expect((await call(exportUsers, "/api/v1/admin/users/export", { jar: ops.jar })).status).toBe(403);
    expect((await call(exportUsers, "/api/v1/admin/users/export?status=nope", { jar: sa.jar })).status).toBe(422);
    const r = await call(exportUsers, `/api/v1/admin/users/export?q=${encodeURIComponent(evil.email)}`, { jar: sa.jar });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/csv/);
    expect(r.headers.get("content-disposition")).toMatch(/^attachment; filename="tenzen-users-\d{4}-\d{2}-\d{2}\.csv"$/);
    const lines = (await r.text()).trim().split("\r\n");
    expect(lines[0]).toMatch(/^id,name,email,type/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(await db.auditLog.count({ where: { actorId: sa.id, action: "user.exported" } })).toBe(1);
    expect(__private.csvCell("+1")).toBe("'+1");
    expect(__private.maskIp("10.1.2.3")).toBe("10.1.2.x");
  });
});

describe("AUSR-09 / 11 / 12 / 13 staff invitations and acceptance (M-8, T1-18)", () => {
  it("invites with several roles; new account registers (TEAM-09) and gets every role, then must enrol TOTP", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const email = uniqueEmail("staff-invitee");
    const ops = await staffWith2fa(["operations"]);
    const body = { email, name: "Fictional Analyst", roles: ["verification", "support"] };
    expect((await call(inviteStaff, "/x", { jar: ops.jar, body })).status).toBe(403);
    expect((await call(inviteStaff, "/x", { jar: sa.jar, body: { ...body, roles: [] } })).status).toBe(422);
    const r = await call(inviteStaff, "/x", { jar: sa.jar, body });
    expect(r.status).toBe(201);
    const inv = await json(r);
    expect(inv).toMatchObject({ email, kind: "staff", role: null, staffRoles: ["verification", "support"], status: "pending" });
    // Stored on the invitation itself (team_invites.staff_roles), first role mirrored in staff_role.
    expect(await db.teamInvite.findUniqueOrThrow({ where: { id: inv.id }, select: { staffRole: true, staffRoles: true } })).toEqual({
      staffRole: "verification",
      staffRoles: ["verification", "support"],
    });
    const dup = await call(inviteStaff, "/x", { jar: sa.jar, body });
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.details.reason).toBe("already_exists");
    expect(await auditActions(inv.id)).toEqual(["invitation.created"]);

    const list = await json(await call(listInvites, `/api/v1/admin/staff-invitations?q=${encodeURIComponent(email)}`, { jar: sa.jar }));
    expect(list.items.map((x: { id: string }) => x.id)).toEqual([inv.id]);
    expect(list.items[0].staffRoles).toEqual(["verification", "support"]);

    const token = await inviteToken(email);
    const look = await json(await call(lookupInvite, "/x", { body: { token } }));
    expect(look).toMatchObject({ kind: "staff", staffRoles: ["verification", "support"], requiresTwoFactorEnrolment: true, accountExists: false });
    const reg = await call(registerInvite, "/x", { body: { token, name: "Fictional Analyst", password: "Another-Horse-42!", acceptTerms: true } });
    expect(reg.status).toBe(201);
    expect(await json(reg)).toMatchObject({ kind: "staff", next: "staff_sign_in", requiresTwoFactorEnrolment: true });
    const user = await db.user.findUniqueOrThrow({ where: { email }, include: { staffRoles: true } });
    expect(user.staffRoles.map((x) => x.role).sort()).toEqual(["support", "verification"]);
    // Hand-off to WF-057: the first staff sign-in is a restricted session that must enrol TOTP before any console call.
    const si = await signIn(email, "Another-Horse-42!");
    expect(si.body.twoFactorEnrollmentRequired).toBe(true);
    const blocked = await call(listUsers, "/api/v1/admin/users", { jar: si.jar });
    expect((await json(blocked)).error.details.reason).toBe("two_factor_required");
    // The used link no longer works.
    expect((await call(registerInvite, "/x", { body: { token, name: "X", password: "Another-Horse-42!", acceptTerms: true } })).status).toBe(409);
  });

  it("an existing (buyer) account accepts with TEAM-06; wrong account is refused", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const buyer = await createBuyer("staff-from-buyer");
    const other = await createBuyer("staff-wrong");
    const inv = await json(await call(inviteStaff, "/x", { jar: sa.jar, body: { email: buyer.email, name: "Fictional", roles: ["moderator"] } }));
    const token = await inviteToken(buyer.email);
    const wrong = await call(acceptInvite, "/x", { jar: other.jar, body: { token } });
    expect(wrong.status).toBe(403);
    expect((await json(wrong)).error.details.reason).toBe("invitation_email_mismatch");
    const ok = await call(acceptInvite, "/x", { jar: buyer.jar, body: { token } });
    expect(ok.status).toBe(200);
    expect((await json(ok)).staffRoles).toEqual(["moderator"]);
    expect(await auditActions(inv.id)).toEqual(["invitation.created", "invitation.accepted"]);
    // Now staff without TOTP in this session: console calls ask for 2FA first (BR-ADM-03).
    const me = await call(getMe, "/api/v1/me", { jar: buyer.jar });
    expect((await json(me)).error.details.reason).toBe("two_factor_required");
  });

  it("revokes and resends (expired → pending with a new token); accepted/revoked → 409; team invites are 404 here", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const email = uniqueEmail("staff-resend");
    const inv = await json(await call(inviteStaff, "/x", { jar: sa.jar, body: { email, name: "Fictional", roles: ["finance"] } }));
    const first = await inviteToken(email);

    // Past its 7-day expiry (moved in the database: advancing the clock 8 days would also end the staff session).
    await db.teamInvite.update({ where: { id: inv.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const expired = await json(await call(listInvites, `/api/v1/admin/staff-invitations?status=expired&q=${encodeURIComponent(email)}`, { jar: sa.jar }));
    expect(expired.items.map((x: { id: string; status: string }) => [x.id, x.status])).toEqual([[inv.id, "expired"]]);
    const resent = await call(resendInvite, "/x", { jar: sa.jar, params: { invitationId: inv.id }, body: {} });
    expect(resent.status).toBe(200);
    expect((await json(resent)).status).toBe("pending");
    const second = await inviteToken(email);
    expect(second).not.toBe(first);
    expect((await call(lookupInvite, "/x", { body: { token: first } })).status).toBe(404);

    const rv = await call(revokeInvite, "/x", { method: "DELETE", jar: sa.jar, params: { invitationId: inv.id } });
    expect(rv.status).toBe(204);
    const rv2 = await call(revokeInvite, "/x", { method: "DELETE", jar: sa.jar, params: { invitationId: inv.id } });
    expect(rv2.status).toBe(409);
    expect((await call(resendInvite, "/x", { jar: sa.jar, params: { invitationId: inv.id }, body: {} })).status).toBe(409);
    expect(await auditActions(inv.id)).toEqual(["invitation.created", "invitation.resent", "invitation.revoked"]);

    // A supplier team invitation is not a staff invitation: 404 (no cross-kind access).
    const s = await createSupplier("staff-inv-team");
    const team = await db.teamInvite.create({
      data: {
        id: crypto.randomUUID(),
        companyKind: "supplier",
        supplierCompanyId: s.company.id,
        email: uniqueEmail("team"),
        role: "sales",
        tokenHash: crypto.randomUUID(),
        invitedById: s.id,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    expect((await call(revokeInvite, "/x", { method: "DELETE", jar: sa.jar, params: { invitationId: team.id } })).status).toBe(404);
    expect((await call(resendInvite, "/x", { jar: sa.jar, params: { invitationId: team.id }, body: {} })).status).toBe(404);
    // And the supplier cannot reach the staff invitation endpoints at all.
    expect((await call(revokeInvite, "/x", { method: "DELETE", jar: s.jar, params: { invitationId: inv.id } })).status).toBe(403);
  });
});

describe("B-46 (FF_SUPPORT_NO_ADMIN_CONSOLE) does not change the admin users API", () => {
  it("Support reads the directory with the flag off and on (permission keys, not the console shell)", async () => {
    const support = await staffWith2fa(["support"]);
    const key = "FF_SUPPORT_NO_ADMIN_CONSOLE";
    const before = await db.featureFlag.findUnique({ where: { key } });
    try {
      for (const enabled of [false, true]) {
        await db.featureFlag.upsert({ where: { key }, create: { key, enabled, description: "test" }, update: { enabled } });
        resetFlagCache();
        expect((await call(listUsers, "/api/v1/admin/users?limit=1", { jar: support.jar })).status).toBe(200);
        expect((await call(suspend, "/x", { jar: support.jar, body: reason, ...p(support.id) })).status).toBe(403);
      }
    } finally {
      if (before) await db.featureFlag.update({ where: { key }, data: { enabled: before.enabled } });
      else await db.featureFlag.delete({ where: { key } });
      resetFlagCache();
    }
  });
});
