// AUTH-12..15 (change password, list / revoke my sessions, disable optional 2FA), ME-03 (my profile) and NPREF-01/02
// (my notification matrix, BR-NOT-17). WF-029 / WF-055. Ownership is always the caller (SELF): another user's sessions
// and preferences are never listed or changed.
import { afterAll, describe, expect, it } from "vitest";
import { GET as getMe, PATCH as patchMe } from "../../apps/web/src/app/api/v1/me/route";
import { GET as getPrefs, PUT as putPrefs } from "../../apps/web/src/app/api/v1/me/notification-preferences/route";
import { Jar, authCall, call, createBuyer, createSupplier, createUser, db, freshIp, json, signIn, totpFromUri, uniqueEmail } from "./_helpers";
import { staffWith2fa, staffWithout2fa } from "./_staff";
import { withFlag } from "./_products";
import { buyerTeam } from "./_buyer";

afterAll(async () => db.$disconnect());

const listSessions = (jar?: Jar) => authCall("/list-sessions", { method: "GET", jar });
const secondSession = async (email: string) => (await signIn(email, undefined, new Jar(freshIp()))).jar;
const stillSignedIn = async (jar: Jar) => (await call(getMe, "/api/v1/me", { jar })).status === 200;

async function enableTotp(jar: Jar, password: string) {
  const enable = await authCall("/two-factor/enable", { jar, body: { password } });
  expect(enable.status).toBe(200);
  const { totpURI } = await json(enable);
  expect((await authCall("/two-factor/verify-totp", { jar, body: { code: totpFromUri(totpURI) } })).status).toBe(200);
}

describe("AUTH-12 change password", () => {
  it("changes the password with the current one; old password stops working; audit user.password_changed", async () => {
    const b = await createBuyer("chpw");
    const res = await authCall("/change-password", { jar: b.jar, body: { currentPassword: b.password, newPassword: "Another-Horse-77!" } });
    expect(res.status).toBe(200);
    expect((await signIn(b.email, b.password)).res.status).toBe(401);
    expect((await signIn(b.email, "Another-Horse-77!")).res.status).toBe(200);
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: b.id, action: "user.password_changed" } });
    expect(a.metadata).toMatchObject({ revokedOtherSessions: false });
    expect(JSON.stringify(a)).not.toContain("Another-Horse-77!");
  });

  it("revokeOtherSessions ends every other session; this one continues with its workspace", async () => {
    const b = await createBuyer("chpw-revoke");
    const other = await secondSession(b.email);
    const before = await db.session.findFirstOrThrow({ where: { userId: b.id }, orderBy: { createdAt: "asc" } });
    await db.session.update({ where: { id: before.id }, data: { activeWorkspace: `buyer:${b.company.publicId}` } });
    const res = await authCall("/change-password", {
      jar: b.jar,
      body: { currentPassword: b.password, newPassword: "Another-Horse-77!", revokeOtherSessions: true },
    });
    expect(res.status).toBe(200);
    expect(await stillSignedIn(b.jar)).toBe(true);
    expect(await stillSignedIn(other)).toBe(false);
    expect(await db.session.count({ where: { userId: b.id } })).toBe(1);
    expect((await db.session.findFirstOrThrow({ where: { userId: b.id } })).activeWorkspace).toBe(`buyer:${b.company.publicId}`);
    expect((await db.auditLog.findFirstOrThrow({ where: { entityId: b.id, action: "user.password_changed" } })).metadata).toMatchObject({ revokedOtherSessions: true });
  });

  it("a staff session keeps its 2FA state after revoking the other sessions", async () => {
    const s = await staffWith2fa(["support"], "chpw");
    const res = await authCall("/change-password", { jar: s.jar, body: { currentPassword: s.password, newPassword: "Another-Horse-77!", revokeOtherSessions: true } });
    expect(res.status).toBe(200);
    expect((await db.session.findFirstOrThrow({ where: { userId: s.id } })).twoFactorVerified).toBe(true);
    expect(await stillSignedIn(s.jar)).toBe(true);
  });

  it("400 INVALID_PASSWORD for a wrong current password; 400 VALIDATION_ERROR for bad bodies; 401; staff without 2FA 403", async () => {
    const b = await createBuyer("chpw-bad");
    const wrong = await authCall("/change-password", { jar: b.jar, body: { currentPassword: "wrong-password-1", newPassword: "Another-Horse-77!" } });
    expect(wrong.status).toBe(400);
    expect((await json(wrong)).code).toBe("INVALID_PASSWORD");
    for (const body of [{ currentPassword: b.password }, { currentPassword: b.password, newPassword: "short" }, { currentPassword: b.password, newPassword: "Another-Horse-77!", extra: 1 }]) {
      const r = await authCall("/change-password", { jar: b.jar, body });
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect((await json(r)).code).toBe("VALIDATION_ERROR");
    }
    expect((await signIn(b.email, b.password)).res.status).toBe(200);
    expect((await authCall("/change-password", { body: { currentPassword: "x", newPassword: "Another-Horse-77!" } })).status).toBe(401);
    const s = await staffWithout2fa(["support"], "chpw");
    const r = await authCall("/change-password", { jar: s.jar, body: { currentPassword: s.password, newPassword: "Another-Horse-77!" } });
    expect(r.status).toBe(403);
    expect((await json(r)).code).toBe("TWO_FACTOR_REQUIRED");
    const cross = await authCall("/change-password", { jar: b.jar, origin: "https://evil.example", body: { currentPassword: b.password, newPassword: "Another-Horse-77!" } });
    expect(cross.status).toBe(403);
  });
});

describe("AUTH-13 list my sessions", () => {
  it("lists only my unexpired sessions, newest first, marks the current one and never returns tokens", async () => {
    const b = await createBuyer("sessions");
    const other = await secondSession(b.email);
    const stranger = await createBuyer("sessions-other");
    const expired = await db.session.create({
      data: { token: `expired-${b.id}`, userId: b.id, expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await listSessions(other);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { id: string; current: boolean; token?: string }[];
    const mine = await db.session.findMany({ where: { userId: b.id, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
    expect(body.map((s) => s.id)).toEqual(mine.map((s) => s.id));
    expect(body.map((s) => s.id)).not.toContain(expired.id);
    expect(body.filter((s) => s.current)).toHaveLength(1);
    expect(body[0]!.current).toBe(true);
    const raw = JSON.stringify(body);
    for (const s of mine) expect(raw).not.toContain(s.token);
    expect(body.some((s) => "token" in s)).toBe(false);
    const strangerIds = (await db.session.findMany({ where: { userId: stranger.id } })).map((s) => s.id);
    for (const id of strangerIds) expect(raw).not.toContain(id);
  });

  it("401 without a session; staff without 2FA 403", async () => {
    expect((await listSessions()).status).toBe(401);
    const s = await staffWithout2fa(["finance"], "list");
    expect((await listSessions(s.jar)).status).toBe(403);
  });
});

describe("AUTH-14 revoke one of my sessions", () => {
  it("revokes another session by id (audit session.revoked); repeating answers 404", async () => {
    const b = await createBuyer("revoke");
    const other = await secondSession(b.email);
    const list = (await (await listSessions(b.jar)).json()) as { id: string; current: boolean }[];
    const target = list.find((s) => !s.current)!;
    const res = await authCall("/revoke-session", { jar: b.jar, body: { sessionId: target.id } });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: true });
    expect(await stillSignedIn(other)).toBe(false);
    expect(await stillSignedIn(b.jar)).toBe(true);
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: target.id, action: "session.revoked" } });
    expect(a.actorId).toBe(b.id);
    const again = await authCall("/revoke-session", { jar: b.jar, body: { sessionId: target.id } });
    expect(again.status).toBe(404);
    expect((await json(again)).code).toBe("SESSION_NOT_FOUND");
  });

  it("the current session is 400 CANNOT_REVOKE_CURRENT_SESSION; another user's session is 404 and stays alive (IDOR)", async () => {
    const b = await createBuyer("revoke-self");
    const victim = await createBuyer("revoke-victim");
    const current = ((await (await listSessions(b.jar)).json()) as { id: string; current: boolean }[]).find((s) => s.current)!;
    const self = await authCall("/revoke-session", { jar: b.jar, body: { sessionId: current.id } });
    expect(self.status).toBe(400);
    expect((await json(self)).code).toBe("CANNOT_REVOKE_CURRENT_SESSION");
    const victimSession = await db.session.findFirstOrThrow({ where: { userId: victim.id } });
    const idor = await authCall("/revoke-session", { jar: b.jar, body: { sessionId: victimSession.id } });
    expect(idor.status).toBe(404);
    expect(await stillSignedIn(victim.jar)).toBe(true);
    expect((await authCall("/revoke-session", { jar: b.jar, body: { sessionId: "not-a-session" } })).status).toBe(404);
    const bad = await authCall("/revoke-session", { jar: b.jar, body: {} });
    expect(bad.status).toBe(400);
    expect((await json(bad)).code).toBe("VALIDATION_ERROR");
    // A token is not an id: the wrapper never accepts tokens from the browser.
    expect((await authCall("/revoke-session", { jar: b.jar, body: { token: victimSession.token } })).status).toBe(400);
    expect((await authCall("/revoke-session", { body: { sessionId: victimSession.id } })).status).toBe(401);
  });
});

describe("AUTH-15 disable optional 2FA", () => {
  it("a buyer turns 2FA off with the password (audit); the session keeps its workspace", async () => {
    const b = await createBuyer("2fa-off");
    await enableTotp(b.jar, b.password);
    await db.session.updateMany({ where: { userId: b.id }, data: { activeWorkspace: `buyer:${b.company.publicId}` } });
    const wrong = await authCall("/two-factor/disable", { jar: b.jar, body: { password: "wrong-password-1" } });
    expect(wrong.status).toBe(400);
    expect((await json(wrong)).code).toBe("INVALID_PASSWORD");
    const res = await authCall("/two-factor/disable", { jar: b.jar, body: { password: b.password } });
    expect(res.status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: b.id } })).twoFactorEnabled).toBe(false);
    expect(await db.twoFactor.count({ where: { userId: b.id } })).toBe(0);
    expect(await stillSignedIn(b.jar)).toBe(true);
    const sessions = await db.session.findMany({ where: { userId: b.id } });
    expect(sessions.every((s) => s.activeWorkspace === `buyer:${b.company.publicId}`)).toBe(true);
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: b.id, action: "user.two_factor_disabled" } });
    expect(a.after).toMatchObject({ twoFactorEnabled: false });
    const notOn = await authCall("/two-factor/disable", { jar: b.jar, body: { password: b.password } });
    expect(notOn.status).toBe(400);
    expect((await json(notOn)).code).toBe("TWO_FACTOR_NOT_ENABLED");
  });

  it("staff are refused before the password is checked (BR-AUTH-01), also with a buyer membership", async () => {
    const s = await staffWith2fa(["support"], "2fa-off");
    const { company } = await buyerTeam();
    await db.membership.create({ data: { userId: s.id, companyKind: "buyer", buyerCompanyId: company.id, role: "viewer" } });
    for (const password of [s.password, "wrong-password-1"]) {
      const res = await authCall("/two-factor/disable", { jar: s.jar, body: { password } });
      expect(res.status).toBe(403);
      expect((await json(res)).code).toBe("TWO_FACTOR_REQUIRED_FOR_STAFF");
    }
    expect((await db.user.findUniqueOrThrow({ where: { id: s.id } })).twoFactorEnabled).toBe(true);
  });

  it("400 VALIDATION_ERROR without a password; 401 without a session", async () => {
    const b = await createBuyer("2fa-bad");
    expect((await authCall("/two-factor/disable", { jar: b.jar, body: {} })).status).toBe(400);
    expect((await authCall("/two-factor/disable", { body: { password: "x" } })).status).toBe(401);
  });
});

describe("ME-03 update my profile", () => {
  it("updates name, phone, currency and time zone; ME-01 reflects it; audit user.profile_updated", async () => {
    const b = await createBuyer("me03");
    const res = await call(patchMe, "/api/v1/me", {
      method: "PATCH",
      jar: b.jar,
      body: { name: "Lena Fictional", phone: "+4940111222", currency: "BDT", timezone: "Europe/Berlin", locale: "en" },
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ id: b.id, name: "Lena Fictional", phone: "+4940111222", currency: "BDT", timezone: "Europe/Berlin", locale: "en" });
    const me = await json(await call(getMe, "/api/v1/me", { jar: b.jar }));
    expect(me.user).toMatchObject({ name: "Lena Fictional", currency: "BDT", timezone: "Europe/Berlin" });
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: b.id, action: "user.profile_updated" } });
    expect(a.before).toMatchObject({ currency: "USD" });
    expect(a.after).toMatchObject({ name: "Lena Fictional", currency: "BDT", timezone: "Europe/Berlin" });
    expect(a.after).not.toHaveProperty("locale");
    // Clearing the phone.
    expect((await json(await call(patchMe, "/api/v1/me", { method: "PATCH", jar: b.jar, body: { phone: null } }))).phone).toBeNull();
  });

  it("422 for empty or unknown fields, bad values, and units while FF_UNIT_PREFERENCE is off", async () => {
    const b = await createBuyer("me03-bad");
    for (const body of [{}, { locale: "bn" }, { currency: "EUR" }, { timezone: "Mars/Phobos" }, { timezone: "+06:00" }, { phone: "017" }, { name: "" }, { email: "x@example.test" }, { id: b.id, name: "x" }]) {
      const res = await call(patchMe, "/api/v1/me", { method: "PATCH", jar: b.jar, body });
      expect(res.status, JSON.stringify(body)).toBe(422);
    }
    await withFlag("FF_UNIT_PREFERENCE", false, async () => {
      // Flag off: no units setting. The whole request is refused (the name with it), nothing is stored, and ME-01
      // carries no `units`.
      const res = await call(patchMe, "/api/v1/me", { method: "PATCH", jar: b.jar, body: { units: "imperial", name: "Units Tester" } });
      expect(res.status).toBe(422);
      expect((await json(res)).error.details.issues).toEqual([expect.objectContaining({ path: "units", code: "unavailable" })]);
      const me = await json(await call(getMe, "/api/v1/me", { jar: b.jar }));
      expect(me.user).not.toHaveProperty("units");
      expect(me.user.name).not.toBe("Units Tester");
    });
    await withFlag("FF_UNIT_PREFERENCE", true, async () => {
      // Flag on: an unknown unit system is still a schema 422.
      for (const units of ["us", "Imperial", "", null, 1]) {
        const res = await call(patchMe, "/api/v1/me", { method: "PATCH", jar: b.jar, body: { units } });
        expect(res.status, JSON.stringify(units)).toBe(422);
      }
    });
    expect((await db.user.findUniqueOrThrow({ where: { id: b.id } })).units).toBe("metric");
    expect(await db.auditLog.count({ where: { entityId: b.id, action: "user.profile_updated" } })).toBe(0);
  });

  it("FF_UNIT_PREFERENCE on: ME-03 stores units (audited), ME-01 returns them; flag off hides them again (BR-ACC-16, B-64)", async () => {
    const b = await createBuyer("me03-units");
    await withFlag("FF_UNIT_PREFERENCE", true, async () => {
      // Default metric, exposed on ME-01.
      expect((await json(await call(getMe, "/api/v1/me", { jar: b.jar }))).user.units).toBe("metric");
      const res = await call(patchMe, "/api/v1/me", { method: "PATCH", jar: b.jar, body: { units: "imperial" } });
      expect(res.status).toBe(200);
      expect(await json(res)).toMatchObject({ id: b.id, units: "imperial" });
      expect((await db.user.findUniqueOrThrow({ where: { id: b.id } })).units).toBe("imperial");
      expect((await json(await call(getMe, "/api/v1/me", { jar: b.jar }))).user.units).toBe("imperial");
      const a = await db.auditLog.findFirstOrThrow({ where: { entityId: b.id, action: "user.profile_updated" } });
      expect(a.before).toEqual({ units: "metric" });
      expect(a.after).toEqual({ units: "imperial" });
      // Same value again: no change, no second audit row; the response still carries units.
      const same = await call(patchMe, "/api/v1/me", { method: "PATCH", jar: b.jar, body: { units: "imperial" } });
      expect(same.status).toBe(200);
      expect((await json(same)).units).toBe("imperial");
      expect(await db.auditLog.count({ where: { entityId: b.id, action: "user.profile_updated" } })).toBe(1);
    });
    await withFlag("FF_UNIT_PREFERENCE", false, async () => {
      // The stored value stays, but nothing exposes it while the flag is off.
      expect((await json(await call(getMe, "/api/v1/me", { jar: b.jar }))).user).not.toHaveProperty("units");
      const res = await call(patchMe, "/api/v1/me", { method: "PATCH", jar: b.jar, body: { name: "Flag Off" } });
      expect(await json(res)).not.toHaveProperty("units");
    });
    expect((await db.user.findUniqueOrThrow({ where: { id: b.id } })).units).toBe("imperial");
  });

  it("401 without a session; 403 for staff without 2FA; only the caller changes (SELF)", async () => {
    expect((await call(patchMe, "/api/v1/me", { method: "PATCH", body: { name: "X" } })).status).toBe(401);
    const s = await staffWithout2fa(["support"], "me03");
    expect((await call(patchMe, "/api/v1/me", { method: "PATCH", jar: s.jar, body: { name: "X" } })).status).toBe(403);
    const a = await createBuyer("me03-a");
    const victim = await createUser({ email: uniqueEmail("me03-victim"), name: "Victim" });
    await call(patchMe, "/api/v1/me", { method: "PATCH", jar: a.jar, body: { name: "Changed" } });
    expect((await db.user.findUniqueOrThrow({ where: { id: victim.id } })).name).toBe("Victim");
  });
});

describe("NPREF-01 / NPREF-02 notification matrix", () => {
  it("a buyer gets the buyer events with defaults on; saved_search.alert only while FF_SAVED_SEARCHES is on", async () => {
    const b = await createBuyer("npref");
    await withFlag("FF_SAVED_SEARCHES", true, async () => {
      const body = await json(await call(getPrefs, "/api/v1/me/notification-preferences", { jar: b.jar }));
      expect(body.items.map((i: { event: string }) => i.event)).toEqual([
        "inquiry.replied",
        "quotation.received",
        "order.status",
        "shipment.status",
        "payment.status",
        "dispute.status",
        "ticket.status",
        "saved_search.alert",
      ]);
      expect(body.items.every((i: { audience: string; inApp: boolean; email: boolean }) => i.audience === "buyer" && i.inApp && i.email)).toBe(true);
    });
    await withFlag("FF_SAVED_SEARCHES", false, async () => {
      const body = await json(await call(getPrefs, "/api/v1/me/notification-preferences", { jar: b.jar }));
      expect(body.items.map((i: { event: string }) => i.event)).not.toContain("saved_search.alert");
    });
  });

  it("a user with buyer and supplier memberships gets both audiences; staff get the staff events", async () => {
    const sup = await createSupplier("npref-both");
    const { company } = await buyerTeam();
    await db.membership.create({ data: { userId: sup.id, companyKind: "buyer", buyerCompanyId: company.id, role: "viewer" } });
    const body = await json(await call(getPrefs, "/api/v1/me/notification-preferences", { jar: sup.jar }));
    const audiences = new Set(body.items.map((i: { audience: string }) => i.audience));
    expect([...audiences].sort()).toEqual(["buyer", "supplier"]);
    expect(body.items).toContainEqual({ event: "product.moderation", audience: "supplier", inApp: true, email: true });
    const s = await staffWith2fa(["finance"], "npref");
    const staffBody = await json(await call(getPrefs, "/api/v1/me/notification-preferences", { jar: s.jar }));
    expect(staffBody.items.map((i: { audience: string }) => i.audience)).toEqual(Array(8).fill("staff"));
    expect(staffBody.items.map((i: { event: string }) => i.event)).toContain("system.alert");
  });

  it("PUT replaces the listed switches only, returns the full matrix and audits the changed rows", async () => {
    const b = await createBuyer("npref-put");
    const res = await call(putPrefs, "/api/v1/me/notification-preferences", {
      method: "PUT",
      jar: b.jar,
      body: { items: [{ event: "ticket.status", inApp: true, email: false }, { event: "order.status", inApp: false, email: false }, { event: "payment.status", inApp: true, email: true }] },
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    const byEvent = Object.fromEntries(body.items.map((i: { event: string }) => [i.event, i]));
    expect(byEvent["ticket.status"]).toMatchObject({ inApp: true, email: false });
    expect(byEvent["order.status"]).toMatchObject({ inApp: false, email: false });
    expect(byEvent["inquiry.replied"]).toMatchObject({ inApp: true, email: true });
    expect(await db.notificationPreference.count({ where: { userId: b.id } })).toBe(2);
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: b.id, action: "notification_preference.updated" } });
    expect(a.before).toEqual({ "ticket.status": { inApp: true, email: true }, "order.status": { inApp: true, email: true } });
    expect(a.after).toEqual({ "ticket.status": { inApp: true, email: false }, "order.status": { inApp: false, email: false } });
    const again = await json(await call(getPrefs, "/api/v1/me/notification-preferences", { jar: b.jar }));
    expect(again.items.find((i: { event: string }) => i.event === "order.status")).toMatchObject({ inApp: false, email: false });
  });

  it("422 unknown_event for an event the caller can't receive; 422 for duplicates or an empty list; 401; staff without 2FA 403", async () => {
    const b = await createBuyer("npref-bad");
    const unknown = await call(putPrefs, "/api/v1/me/notification-preferences", { method: "PUT", jar: b.jar, body: { items: [{ event: "product.moderation", inApp: false, email: false }] } });
    expect(unknown.status).toBe(422);
    expect((await json(unknown)).error.details.issues[0]).toMatchObject({ path: "items.0.event", code: "unknown_event" });
    for (const body of [
      { items: [] },
      { items: [{ event: "ticket.status", inApp: true, email: true }, { event: "ticket.status", inApp: false, email: true }] },
      { items: [{ event: "made.up", inApp: true, email: true }] },
      { items: [{ event: "ticket.status", inApp: true }] },
    ]) {
      expect((await call(putPrefs, "/api/v1/me/notification-preferences", { method: "PUT", jar: b.jar, body })).status, JSON.stringify(body)).toBe(422);
    }
    expect(await db.notificationPreference.count({ where: { userId: b.id } })).toBe(0);
    expect((await call(getPrefs, "/api/v1/me/notification-preferences")).status).toBe(401);
    expect((await call(putPrefs, "/api/v1/me/notification-preferences", { method: "PUT", body: { items: [{ event: "ticket.status", inApp: true, email: true }] } })).status).toBe(401);
    const s = await staffWithout2fa(["support"], "npref");
    expect((await call(getPrefs, "/api/v1/me/notification-preferences", { jar: s.jar })).status).toBe(403);
  });

  it("one user's PUT never changes another user's matrix (SELF)", async () => {
    const { owner, viewer } = await buyerTeam();
    await call(putPrefs, "/api/v1/me/notification-preferences", { method: "PUT", jar: owner.jar, body: { items: [{ event: "ticket.status", inApp: false, email: false }] } });
    const body = await json(await call(getPrefs, "/api/v1/me/notification-preferences", { jar: viewer.jar }));
    expect(body.items.find((i: { event: string }) => i.event === "ticket.status")).toMatchObject({ inApp: true, email: true });
    expect(await db.notificationPreference.count({ where: { userId: viewer.id } })).toBe(0);
  });
});
