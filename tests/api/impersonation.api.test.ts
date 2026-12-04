// IMP-01..03 (T1-17): read-only "View as user" for Super Admin and Support only (BR-IMP-01), every write refused while
// the overlay is active (BR-IMP-02), 30-minute expiry recorded on the next request (BR-IMP-05, injectable clock),
// staff not impersonable, and start / end audit-logged with actor, target and reason (BR-IMP-04).
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { DELETE as endImp, GET as getImp, POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { GET as listUsers } from "../../apps/web/src/app/api/v1/admin/users/route";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { PUT as setWorkspace } from "../../apps/web/src/app/api/v1/me/active-workspace/route";
import { GET as listNotifications } from "../../apps/web/src/app/api/v1/notifications/route";
import { POST as markRead } from "../../apps/web/src/app/api/v1/notifications/[notificationId]/read/route";
import { POST as readAll } from "../../apps/web/src/app/api/v1/notifications/read-all/route";
import { GET as unreadCount } from "../../apps/web/src/app/api/v1/notifications/unread-count/route";
import { GET as getPrefs, PUT as putPrefs } from "../../apps/web/src/app/api/v1/me/notification-preferences/route";
import { GET as listMyTickets, POST as createTicket } from "../../apps/web/src/app/api/v1/me/tickets/route";
import { GET as getMyTicket } from "../../apps/web/src/app/api/v1/me/tickets/[ticketId]/route";
import { POST as replyTicket } from "../../apps/web/src/app/api/v1/me/tickets/[ticketId]/messages/route";
import { GET as supplierTeam } from "../../apps/web/src/app/api/v1/supplier/team/route";
import { GET as company, PATCH as patchCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { markAllRead as markAllReadService, markRead as markReadService } from "../../apps/web/src/server/services/notifications";
import { updateNotificationPreferences } from "../../apps/web/src/server/services/account";
import { createMyTicket, replyMyTicket } from "../../apps/web/src/server/services/tickets";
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
    // Reads guarded by a manage key are refused (the overlay holds `*.view` keys plus the named read set only, IMP-01).
    expect((await call(supplierTeam, "/api/v1/supplier/team", { jar: sa.jar })).status).toBe(403);
    // CTO D13 (T5-28): the target's notification centre is part of that read set.
    expect((await call(listNotifications, "/api/v1/notifications", { jar: sa.jar })).status).toBe(200);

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

  it("CTO D13: reads the target's notifications, preferences and own tickets; their writes are 403 impersonation_read_only, change nothing and are audited", async () => {
    const b = await createBuyer("imp-read-set");
    const created = await call(createTicket, "/api/v1/me/tickets", {
      jar: b.jar,
      body: { category: "shipment", subject: "Container booking question", description: "Fictional question about an FCL booking." },
    });
    expect(created.status).toBe(201);
    const tk = await json(created);
    const tkRow = await db.ticket.findUniqueOrThrow({ where: { publicId: tk.id } });
    const messagesBefore = await db.ticketMessage.count({ where: { ticketId: tkRow.id } });
    const n = await db.notification.create({
      data: { userId: b.id, type: "payment.cleared", title: "Payment cleared (fictional)", link: "/buyer/orders" },
    });
    const prefsBefore = await db.notificationPreference.findMany({ where: { userId: b.id } });
    const ticketsBefore = await db.ticket.count({ where: { requesterId: b.id } });

    const sa = await staffWith2fa(["support"]);
    const started = await json(await start(sa.jar, b.id));

    // Reads answer as the target.
    const list = await call(listNotifications, "/api/v1/notifications", { jar: sa.jar });
    expect(list.status).toBe(200);
    expect((await json(list)).items.map((i: { id: string }) => i.id)).toContain(n.id);
    expect((await call(unreadCount, "/api/v1/notifications/unread-count", { jar: sa.jar })).status).toBe(200);
    const prefs = await call(getPrefs, "/api/v1/me/notification-preferences", { jar: sa.jar });
    expect(prefs.status).toBe(200);
    const prefItems = (await json(prefs)).items as { event: string; inApp: boolean; email: boolean }[];
    expect(prefItems.length).toBeGreaterThan(0);
    const mine = await call(listMyTickets, "/api/v1/me/tickets", { jar: sa.jar });
    expect(mine.status).toBe(200);
    expect((await json(mine)).items.map((i: { id: string }) => i.id)).toContain(tk.id);
    const detail = await call(getMyTicket, `/api/v1/me/tickets/${tk.id}`, { jar: sa.jar, params: { ticketId: tk.id } });
    expect(detail.status).toBe(200);
    expect((await json(detail)).id).toBe(tk.id);

    // Writes are refused, change nothing and are audited.
    const first = prefItems[0]!;
    for (const res of [
      await call(markRead, "/x", { jar: sa.jar, body: {}, params: { notificationId: n.id } }),
      await call(readAll, "/api/v1/notifications/read-all", { jar: sa.jar, body: {} }),
      await call(putPrefs, "/api/v1/me/notification-preferences", {
        method: "PUT",
        jar: sa.jar,
        body: { items: [{ ...first, email: !first.email }] },
      }),
      await call(createTicket, "/api/v1/me/tickets", {
        jar: sa.jar,
        body: { category: "shipment", subject: "Should not exist", description: "Fictional write during a view-as." },
      }),
      await call(replyTicket, `/api/v1/me/tickets/${tk.id}/messages`, { jar: sa.jar, params: { ticketId: tk.id }, body: { body: "Should not post" } }),
    ]) {
      expect(res.status).toBe(403);
      expect((await json(res)).error.details.reason).toBe("impersonation_read_only");
    }
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
    expect(await db.notificationPreference.findMany({ where: { userId: b.id } })).toEqual(prefsBefore);
    expect(await db.ticket.count({ where: { requesterId: b.id } })).toBe(ticketsBefore);
    expect(await db.ticketMessage.count({ where: { ticketId: tkRow.id } })).toBe(messagesBefore);
    expect((await call(endImp, "/x", { method: "DELETE", jar: sa.jar })).status).toBe(204);
    expect(await auditActions(started.id)).toEqual([
      "impersonation.started",
      ...Array(5).fill("impersonation.write_refused"),
      "impersonation.ended",
    ]);
  });

  it("T5-28 S4 layer 3: the notification and own-ticket services refuse a view-as context themselves, before any write", async () => {
    const b = await createBuyer("imp-layer3");
    const tk = await json(
      await call(createTicket, "/api/v1/me/tickets", {
        jar: b.jar,
        body: { category: "shipment", subject: "Layer three probe", description: "Fictional question for the write gate." },
      }),
    );
    const tkRow = await db.ticket.findUniqueOrThrow({ where: { publicId: tk.id } });
    const n = await db.notification.create({ data: { userId: b.id, type: "payment.cleared", title: "Payment cleared (fictional)", link: "/buyer/orders" } });
    const messagesBefore = await db.ticketMessage.count({ where: { ticketId: tkRow.id } });
    const ticketsBefore = await db.ticket.count({ where: { requesterId: b.id } });
    // A view-as overlay as route() hands it to a service (keys widened by IMPERSONATION_READ_KEYS reach the service).
    const ctx = { impersonation: { id: "imp-probe", targetUserId: b.id }, user: { id: b.id } } as never;
    const meta = { ip: null, userAgent: null };
    const refused = async (p: Promise<unknown>) => {
      const err = (await p.then(() => null, (e: unknown) => e)) as { status?: number; details?: { reason?: string } } | null;
      expect(err?.status).toBe(403);
      expect(err?.details?.reason).toBe("impersonation_read_only");
    };
    await refused(markReadService(ctx, n.id, meta));
    await refused(markAllReadService(ctx, undefined, undefined, meta));
    await refused(updateNotificationPreferences(ctx, { items: [] } as never, meta));
    await refused(createMyTicket(ctx, { category: "shipment", subject: "Should not exist", description: "Fictional write." } as never, meta));
    await refused(replyMyTicket(ctx, tk.id, { body: "Should not post" } as never, meta));
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
    expect(await db.ticket.count({ where: { requesterId: b.id } })).toBe(ticketsBefore);
    expect(await db.ticketMessage.count({ where: { ticketId: tkRow.id } })).toBe(messagesBefore);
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
