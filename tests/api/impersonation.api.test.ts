// IMP-01..03 (T1-17): read-only "View as user" for Super Admin and Support only (BR-IMP-01), every write refused while
// the overlay is active (BR-IMP-02), 30-minute expiry recorded on the next request (BR-IMP-05, injectable clock),
// staff not impersonable, and start / end audit-logged with actor, target and reason (BR-IMP-04).
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { DELETE as endImp, GET as getImp, POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { GET as listUsers } from "../../apps/web/src/app/api/v1/admin/users/route";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { PUT as setWorkspace } from "../../apps/web/src/app/api/v1/me/active-workspace/route";
import { GET as listNotifications } from "../../apps/web/src/app/api/v1/notifications/route";
import { GET as supplierTeam } from "../../apps/web/src/app/api/v1/supplier/team/route";
import { GET as company, PATCH as patchCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { authCall, call, createBuyer, createSupplier, db, json, signIn, type Jar } from "./_helpers";
import { auditActions, staffWith2fa, staffWithout2fa } from "./_staff";

afterEach(() => {
  resetClock();
  resetFlagCache();
});
afterAll(async () => db.$disconnect());

const start = (jar: Jar, targetUserId: string, extra: Record<string, unknown> = {}) =>
  call(startImp, "/api/v1/admin/impersonation", { jar, body: { targetUserId, reason: "Fictional support case 42", ...extra } });

describe("IMP-01 start: who and whom", () => {
  it("Super Admin and Support may start; other staff roles, non-staff and staff without 2FA may not", async () => {
    const b = await createBuyer("imp-who");
    for (const role of ["verification", "moderator", "operations", "finance", "disputes"] as const) {
      const s = await staffWith2fa([role]);
      const r = await start(s.jar, b.id);
      expect(r.status, role).toBe(403);
    }
    expect((await start(b.jar, b.id)).status).toBe(403);
    expect((await call(startImp, "/x", { body: { targetUserId: b.id, reason: "Fictional reason" } })).status).toBe(401);
    const no2fa = await staffWithout2fa(["super_admin"]);
    expect((await json(await start(no2fa.jar, b.id))).error.details.reason).toBe("two_factor_required");

    const support = await staffWith2fa(["support"]);
    const r = await start(support.jar, b.id);
    expect(r.status).toBe(201);
    const body = await json(r);
    expect(body).toMatchObject({
      staff: { id: support.id, kind: "staff" },
      target: { id: b.id, email: b.email, type: "buyer" },
      workspace: { kind: "buyer" },
      reason: "Fictional support case 42",
      readOnly: true,
    });
    expect(new Date(body.expiresAt).getTime() - new Date(body.startedAt).getTime()).toBe(30 * 60 * 1000);
    await call(endImp, "/x", { method: "DELETE", jar: support.jar });
  });

  it("422 for staff targets, inactive targets, a missing workspace and a bad body; 404 unknown target; 409 second session", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const otherStaff = await staffWith2fa(["finance"]);
    const b = await createBuyer("imp-422");
    const suspended = await createBuyer("imp-susp");
    await db.user.update({ where: { id: suspended.id }, data: { status: "suspended" } });

    const staffT = await start(sa.jar, otherStaff.id);
    expect(staffT.status).toBe(422);
    expect((await json(staffT)).error.details.issues[0].code).toBe("target_is_staff");
    expect((await json(await start(sa.jar, sa.id))).error.details.issues[0].code).toBe("target_is_staff");
    expect((await json(await start(sa.jar, suspended.id))).error.details.issues[0].code).toBe("target_inactive");
    expect((await json(await start(sa.jar, b.id, { workspaceKind: "supplier" }))).error.details.issues[0].code).toBe("no_workspace");
    expect((await call(startImp, "/x", { jar: sa.jar, body: { targetUserId: b.id } })).status).toBe(422);
    expect((await start(sa.jar, "00000000-0000-4000-8000-0000000000ff")).status).toBe(404);

    expect((await start(sa.jar, b.id)).status).toBe(201);
    const second = await start(sa.jar, b.id);
    expect(second.status).toBe(409);
    expect((await json(second)).error.details.reason).toBe("already_exists");
    await call(endImp, "/x", { method: "DELETE", jar: sa.jar });
  });
});

describe("the overlay is read-only (BR-IMP-02) and shows the target", () => {
  it("reads as the target with *.view keys only; every write is 403 impersonation_read_only; IMP-03 ends it", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const s = await createSupplier("imp-view");
    const before = await db.supplierCompany.findUniqueOrThrow({ where: { id: s.company.id } });

    const started = await json(await start(sa.jar, s.id));
    expect(started.workspace).toMatchObject({ kind: "supplier", companyId: s.company.publicId });
    expect(await auditActions(started.id)).toEqual(["impersonation.started"]);
    const startRow = await db.auditLog.findFirstOrThrow({ where: { entityId: started.id, action: "impersonation.started" } });
    expect(startRow.actorId).toBe(sa.id);
    expect(startRow.metadata).toMatchObject({ targetUserId: s.id, reason: "Fictional support case 42" });

    // ME-01 answers as the target with the banner data.
    const me = await json(await call(getMe, "/api/v1/me", { jar: sa.jar }));
    expect(me.user.id).toBe(s.id);
    expect(me.staff).toBeNull();
    expect(me.impersonation).toMatchObject({ active: true, targetUserId: s.id, readOnly: true });
    expect(me.workspaces.map((w: { kind: string }) => w.kind)).toEqual(["supplier"]);

    // Reads with a *.view key work and show the target's data.
    const c = await call(company, "/api/v1/supplier/company", { jar: sa.jar });
    expect(c.status).toBe(200);
    expect((await json(c)).id).toBe(s.company.publicId);
    // Reads guarded by a manage key are refused (the overlay holds `*.view` keys only, IMP-01 contract).
    expect((await call(supplierTeam, "/api/v1/supplier/team", { jar: sa.jar })).status).toBe(403);
    expect((await call(listNotifications, "/api/v1/notifications", { jar: sa.jar })).status).toBe(403);

    // Every mutating /api/v1 call is refused, including the target's own writes and the workspace switch.
    for (const r of [
      await call(patchCompany, "/api/v1/supplier/company", { method: "PATCH", jar: sa.jar, body: { version: before.version, about: "Hijacked" } }),
      await call(setWorkspace, "/api/v1/me/active-workspace", { method: "PUT", jar: sa.jar, body: { workspace: "admin" } }),
      await start(sa.jar, s.id),
    ]) {
      if (r.status === 409) continue; // IMP-01 itself answers already_exists
      expect(r.status).toBe(403);
      expect((await json(r)).error.details.reason).toBe("impersonation_read_only");
    }
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: s.company.id } })).version).toBe(before.version);
    // Console endpoints are not reachable as the target.
    expect((await call(listUsers, "/api/v1/admin/users", { jar: sa.jar })).status).toBe(403);

    // IMP-02 shows the session; IMP-03 ends it (audited) and the staff member is back.
    const cur = await json(await call(getImp, "/x", { jar: sa.jar }));
    expect(cur).toMatchObject({ id: started.id, target: { id: s.id, type: "supplier" }, readOnly: true });
    expect((await call(endImp, "/x", { method: "DELETE", jar: sa.jar })).status).toBe(204);
    // ADR-011 item 10 (M5, CTO D13): each refused write (the PATCH and the PUT above; IMP-01 itself answers 409) is
    // audit-logged on the impersonation session as `impersonation.write_refused` (method and path, never the body).
    expect(await auditActions(started.id)).toEqual([
      "impersonation.started",
      "impersonation.write_refused",
      "impersonation.write_refused",
      "impersonation.ended",
    ]);
    const refused = await db.auditLog.findMany({ where: { entityId: started.id, action: "impersonation.write_refused" }, orderBy: { createdAt: "asc" } });
    expect(refused.map((r) => (r.metadata as { method: string; path: string }).method)).toEqual(["PATCH", "PUT"]);
    expect(refused.every((r) => r.actorId === sa.id && !JSON.stringify(r.metadata).includes("Hijacked"))).toBe(true);
    const ended = await db.impersonationSession.findUniqueOrThrow({ where: { id: started.id } });
    expect(ended.endedReason).toBe("ended_by_staff");
    expect(await json(await call(getImp, "/x", { jar: sa.jar }))).toBeNull();
    const me2 = await json(await call(getMe, "/api/v1/me", { jar: sa.jar }));
    expect(me2.user.id).toBe(sa.id);
    expect(me2.impersonation).toBeNull();
    expect((await call(listUsers, "/api/v1/admin/users?limit=1", { jar: sa.jar })).status).toBe(200);
    // Idempotent end: 204 and no extra audit row.
    expect((await call(endImp, "/x", { method: "DELETE", jar: sa.jar })).status).toBe(204);
    expect(await auditActions(started.id)).toHaveLength(4); // started, 2 × write_refused, ended
  });

  it("expires after 30 minutes (recorded as expired on the next request) and never carries over to a new sign-in", async () => {
    const support = await staffWith2fa(["support"]);
    const b = await createBuyer("imp-exp");
    const first = await json(await start(support.jar, b.id));
    advanceClock(29 * 60 * 1000);
    expect((await json(await call(getMe, "/x", { jar: support.jar }))).user.id).toBe(b.id);
    advanceClock(2 * 60 * 1000);
    // Staff idle window: the request at +29 min refreshed it, so the session is still valid at +31 min.
    const me = await json(await call(getMe, "/x", { jar: support.jar }));
    expect(me.user.id).toBe(support.id);
    expect(me.impersonation).toBeNull();
    const row = await db.impersonationSession.findUniqueOrThrow({ where: { id: first.id } });
    expect(row.endedReason).toBe("expired");
    expect(await auditActions(first.id)).toEqual(["impersonation.started", "impersonation.ended"]);
    resetClock();

    // A fresh sign-in session never inherits an open view-as session.
    const second = await json(await start(support.jar, b.id));
    await db.user.update({ where: { id: support.id }, data: { twoFactorEnabled: false } });
    const again = await signIn(support.email);
    await db.session.updateMany({ where: { userId: support.id }, data: { twoFactorVerified: true } });
    const me3 = await json(await call(getMe, "/x", { jar: again.jar }));
    expect(me3.user.id).toBe(support.id);
    expect((await db.impersonationSession.findUniqueOrThrow({ where: { id: second.id } })).endedReason).toBe("session_ended");
  });

  it("Better Auth calls during the overlay act for the staff member (sign-out audit names the staff user)", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const b = await createBuyer("imp-signout");
    await start(sa.jar, b.id);
    const out = await authCall("/sign-out", { jar: sa.jar, body: {} });
    expect(out.status).toBe(200);
    const row = await db.auditLog.findFirst({ where: { action: "auth.signed_out", actorId: sa.id }, orderBy: { createdAt: "desc" } });
    expect(row).not.toBeNull();
    expect(await db.auditLog.count({ where: { action: "auth.signed_out", actorId: b.id } })).toBe(0);
  });
});
