// Staff security (BR-AUTH-01/02/14, AUTH-02/09/10, ME-01): staff-only console sign-in, mandatory TOTP, restricted session before enrolment,
// 30-minute sliding idle timeout with the injectable clock, and role separation between buyers and staff.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { LOCKED_UNTIL_RESET } from "../../apps/web/src/server/auth-handler";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { decideAccess } from "../../apps/web/src/server/guards";
import { route } from "../../apps/web/src/server/http/route";
import { resolveSession } from "../../apps/web/src/server/session";
import { Jar, authCall, call, createBuyer, createUser, db, json, makeRequest, signIn, totpFromUri, uniqueEmail } from "./_helpers";
import { withFlag } from "./_verification";

// A staff-only endpoint built with the same wrapper every /api/v1 admin route uses.
const staffOnly = route(async ({ session }) => ({ body: { ok: true, roles: session.staffRoles } }), {
  auth: "staff",
  permission: "console.admin.access",
});

afterEach(() => resetClock());
afterAll(async () => db.$disconnect());

async function enrolledStaff(role: "super_admin" | "finance" | "support" = "super_admin") {
  const u = await createUser({ email: uniqueEmail(`staff-${role}`), staffRoles: [role] });
  const { jar, body } = await signIn(u.email);
  expect(body.twoFactorEnrollmentRequired).toBe(true);
  const enable = await authCall("/two-factor/enable", { jar, body: { password: u.password } });
  expect(enable.status).toBe(200);
  const { totpURI, backupCodes } = await json(enable);
  const verify = await authCall("/two-factor/verify-totp", { jar, body: { code: totpFromUri(totpURI) } });
  expect(verify.status).toBe(200);
  return { ...u, jar, totpURI, backupCodes: backupCodes as string[] };
}

describe("staff 2FA is mandatory (BR-AUTH-01)", () => {
  it("blocks a staff session without TOTP from staff endpoints, then allows it after enrolment", async () => {
    const u = await createUser({ email: uniqueEmail("staff"), staffRoles: ["operations"] });
    const { jar, res, body } = await signIn(u.email);
    expect(res.status).toBe(200);
    expect(body.twoFactorEnrollmentRequired).toBe(true);

    const blocked = await call(staffOnly, "/api/v1/admin/x", { jar });
    expect(blocked.status).toBe(403);
    const err = await json(blocked);
    expect(err.error.code).toBe("FORBIDDEN");
    expect(err.error.details.reason).toBe("two_factor_required");
    expect(err.error.requestId).toBe(blocked.headers.get("x-request-id"));

    const me = await call(getMe, "/api/v1/me", { jar });
    expect(me.status).toBe(403);
    expect((await json(me)).error.details).toMatchObject({ reason: "two_factor_required", twoFactorEnrolled: false });

    // Restricted session: Better Auth endpoints outside enrolment are not reachable. AUTH-13 (list sessions) is served
    // since M2 and refuses a staff session without 2FA (BR-AUTH-01); unserved endpoints stay 404 (security H-2).
    const other = await authCall("/list-sessions", { method: "GET", jar });
    expect(other.status).toBe(403);
    expect((await json(other)).code).toBe("TWO_FACTOR_REQUIRED");
    const unserved = await authCall("/list-accounts", { method: "GET", jar });
    expect(unserved.status).toBe(404);
    expect((await json(unserved)).code).toBe("NOT_FOUND");

    const enable = await authCall("/two-factor/enable", { jar, body: { password: u.password } });
    expect(enable.status).toBe(200);
    const { totpURI, backupCodes } = await json(enable);
    expect(totpURI).toMatch(/^otpauth:\/\/totp\//);
    expect(backupCodes.length).toBeGreaterThan(0);
    const bad = await authCall("/two-factor/verify-totp", { jar, body: { code: "000000" } });
    expect(bad.status).toBe(401);
    const ok = await authCall("/two-factor/verify-totp", { jar, body: { code: totpFromUri(totpURI) } });
    expect(ok.status).toBe(200);

    const allowed = await call(staffOnly, "/api/v1/admin/x", { jar });
    expect(allowed.status).toBe(200);
    expect(await json(allowed)).toEqual({ ok: true, roles: ["operations"] });

    const me2 = await json(await call(getMe, "/api/v1/me", { jar }));
    expect(me2.staff).toEqual({ roles: ["operations"], twoFactorEnrolled: true, twoFactorVerifiedThisSession: true, idleTimeoutSeconds: 1800 });
    // Operations works tickets (spec 12 "Support tickets: E"), so it holds the Support console too (BR-ACC-12).
    expect(me2.workspaces.map((w: { key: string }) => w.key)).toEqual(["admin", "support"]);
    expect(me2.memberships).toEqual([]);

    const audits = (await db.auditLog.findMany({ where: { entityId: u.id } })).map((a) => a.action);
    expect(audits).toEqual(expect.arrayContaining(["user.two_factor_enrolment_started", "user.two_factor_enabled"]));
  });

  it("an enrolled staff member always gets the second step at sign-in, and staff can't disable 2FA", async () => {
    const s = await enrolledStaff("finance");
    const fresh = await signIn(s.email);
    expect(fresh.res.status).toBe(200);
    expect(fresh.body.twoFactorRedirect).toBe(true);
    expect(fresh.jar.has("session_token")).toBe(false);
    const second = await authCall("/two-factor/verify-totp", {
      jar: fresh.jar,
      body: { code: totpFromUri(s.totpURI, Date.now() + 30_000) },
    });
    expect(second.status).toBe(200);
    expect((await call(staffOnly, "/api/v1/admin/x", { jar: fresh.jar })).status).toBe(200);

    // AUTH-15 (disable optional 2FA, M2) refuses staff before the password is checked (BR-AUTH-01).
    const disable = await authCall("/two-factor/disable", { jar: fresh.jar, body: { password: s.password } });
    expect(disable.status).toBe(403);
    expect((await json(disable)).code).toBe("TWO_FACTOR_REQUIRED_FOR_STAFF");
    expect((await db.user.findUniqueOrThrow({ where: { id: s.id } })).twoFactorEnabled).toBe(true);
    expect(await db.twoFactor.count({ where: { userId: s.id } })).toBe(1);
  });

  it("accepts a single-use backup code as the second step (AUTH-11)", async () => {
    const s = await enrolledStaff("support");
    const fresh = await signIn(s.email);
    expect(fresh.body.twoFactorRedirect).toBe(true);
    const r = await authCall("/two-factor/verify-backup-code", { jar: fresh.jar, body: { code: s.backupCodes[0] } });
    expect(r.status).toBe(200);
    const me = await json(await call(getMe, "/api/v1/me", { jar: fresh.jar }));
    // The backup code yields a full staff session: the consoles of BR-ACC-12. B-46 approved (D-31),
    // FF_SUPPORT_NO_ADMIN_CONSOLE on by default: a support-only user holds only the Support console (BR-ACC-13).
    expect(me.workspaces.map((w: { key: string }) => w.key)).toEqual(["support"]);
    // Off branch (production keeps the flag off): a support agent holds the Admin console shell too (spec 12
    // console.admin.access).
    await withFlag("FF_SUPPORT_NO_ADMIN_CONSOLE", false, async () => {
      const off = await json(await call(getMe, "/api/v1/me", { jar: fresh.jar }));
      expect(off.workspaces.map((w: { key: string }) => w.key)).toEqual(["admin", "support"]);
    });
    const reuse = await signIn(s.email);
    expect((await authCall("/two-factor/verify-backup-code", { jar: reuse.jar, body: { code: s.backupCodes[0] } })).status).toBe(401);
  });
});

describe("staff console sign-in refuses non-staff accounts (AUTH-02 portal=staff, BR-AUTH-14, BR-AUTH-06)", () => {
  const staffSignIn = (email: string, password: string, jar = new Jar()) =>
    authCall("/sign-in/email", { jar, body: { email, password, rememberMe: false, portal: "staff" } });

  it("creates no session or challenge, answers like an unknown email, and audits staff.sign_in.refused", async () => {
    const b = await createUser({ email: uniqueEmail("buyerstaffpage") });
    const sessionsBefore = await db.session.count({ where: { userId: b.id } });
    const jar = new Jar();
    const refused = await staffSignIn(b.email, b.password, jar);
    expect(refused.status).toBe(401);
    const body = await json(refused);
    expect(body).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
    expect(refused.headers.getSetCookie()).toEqual([]);
    expect(jar.has("session_token")).toBe(false);
    expect(await db.session.count({ where: { userId: b.id } })).toBe(sessionsBefore);

    // Unknown email and wrong password give the same answer: nothing reveals that the account exists.
    const unknown = await staffSignIn(uniqueEmail("nobody"), b.password);
    expect(unknown.status).toBe(401);
    expect(await json(unknown)).toEqual(body);
    const wrong = await staffSignIn(b.email, "not-the-password-1");
    expect(wrong.status).toBe(401);
    expect(await json(wrong)).toEqual(body);

    const audits = await db.auditLog.findMany({ where: { entityId: b.id, action: "staff.sign_in.refused" } });
    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({ actorId: null, entityType: "User" });
    // No password was checked, so refused attempts never count towards the BR-AUTH-07 lock.
    expect((await db.user.findUniqueOrThrow({ where: { id: b.id } })).failedLoginCount).toBe(0);

    // The same account still signs in on the marketplace.
    const market = await signIn(b.email);
    expect(market.res.status).toBe(200);
    expect(market.jar.has("session_token")).toBe(true);
  });

  it("gives no two-factor challenge to a non-staff account with 2FA and hides a lock", async () => {
    const withTotp = await createUser({ email: uniqueEmail("buyer2fa") });
    await db.user.update({ where: { id: withTotp.id }, data: { twoFactorEnabled: true } });
    const jar = new Jar();
    const r = await staffSignIn(withTotp.email, withTotp.password, jar);
    expect(r.status).toBe(401);
    expect(jar.has("two_factor")).toBe(false);

    const locked = await createUser({ email: uniqueEmail("buyerlocked") });
    await db.user.update({ where: { id: locked.id }, data: { failedLoginCount: 5, lockedUntil: LOCKED_UNTIL_RESET } });
    const l = await staffSignIn(locked.email, locked.password);
    expect(l.status).toBe(401);
    expect((await json(l)).code).toBe("INVALID_EMAIL_OR_PASSWORD");
  });

  it("signs staff in as before and validates the portal value", async () => {
    const s = await createUser({ email: uniqueEmail("staffportal"), staffRoles: ["support"] });
    const ok = await staffSignIn(s.email, s.password);
    expect(ok.status).toBe(200);
    expect((await json(ok)).twoFactorEnrollmentRequired).toBe(true);
    expect(await db.auditLog.count({ where: { entityId: s.id, action: "staff.sign_in.refused" } })).toBe(0);

    const bad = await authCall("/sign-in/email", { body: { email: s.email, password: s.password, portal: "admin" } });
    expect(bad.status).toBe(400);
    expect((await json(bad)).code).toBe("VALIDATION_ERROR");
  });
});

describe("staff idle timeout (BR-AUTH-02)", () => {
  it("slides with activity and rejects a session idle for more than 30 minutes", async () => {
    const s = await enrolledStaff();
    advanceClock(20 * 60_000);
    expect((await call(staffOnly, "/api/v1/admin/x", { jar: s.jar })).status).toBe(200);
    advanceClock(20 * 60_000); // 40 min since sign-in, 20 since last activity
    expect((await call(staffOnly, "/api/v1/admin/x", { jar: s.jar })).status).toBe(200);
    advanceClock(31 * 60_000);
    const res = await call(staffOnly, "/api/v1/admin/x", { jar: s.jar });
    expect(res.status).toBe(401);
    const body = await json(res);
    expect(body.error).toMatchObject({ code: "UNAUTHENTICATED", details: { reason: "session_idle_timeout" } });
    // The session is gone; Better Auth reports no session either.
    const after = await authCall("/get-session", { method: "GET", jar: s.jar });
    expect(await after.json()).toBeNull();
  });

  it("reports the seconds left in the idle window on every staff API response (X-Session-Idle-Remaining)", async () => {
    const s = await enrolledStaff();
    const first = await call(staffOnly, "/api/v1/admin/x", { jar: s.jar });
    expect(first.status).toBe(200);
    expect(Number(first.headers.get("x-session-idle-remaining"))).toBeGreaterThan(1800 - 15);
    // 10 s later (below the 15 s activity write interval): the window has not been rewritten, 10 s fewer remain.
    advanceClock(10_000);
    const me = await call(getMe, "/api/v1/me", { jar: s.jar });
    expect(me.status).toBe(200);
    const left = Number(me.headers.get("x-session-idle-remaining"));
    expect(left).toBeLessThanOrEqual(1790);
    expect(left).toBeGreaterThan(1790 - 15);
    // After 20 idle minutes the next request slides the window back to the full 30 minutes.
    advanceClock(20 * 60_000);
    const later = await call(getMe, "/api/v1/me", { jar: s.jar });
    expect(Number(later.headers.get("x-session-idle-remaining"))).toBe(1800);
  });

  it("does not apply to buyers (7-day sessions)", async () => {
    const b = await createBuyer("idlebuyer");
    advanceClock(3 * 60 * 60_000);
    const me = await call(getMe, "/api/v1/me", { jar: b.jar });
    expect(me.status).toBe(200);
    expect(me.headers.get("x-session-idle-remaining")).toBeNull();
  });
});

describe("role separation", () => {
  it("a buyer calling a staff endpoint gets 403; no session gets 401", async () => {
    const b = await createBuyer("notstaff");
    const res = await call(staffOnly, "/api/v1/admin/x", { jar: b.jar });
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe("FORBIDDEN");
    const anon = await call(staffOnly, "/api/v1/admin/x", { jar: new Jar() });
    expect(anon.status).toBe(401);
    expect((await json(anon)).error.code).toBe("UNAUTHENTICATED");
  });

  it("rejects state-changing requests from another origin (CSRF)", async () => {
    const b = await createBuyer("csrf");
    const post = route(async () => ({ body: { ok: true } }), { auth: "user" });
    const res = await call(post, "/api/v1/x", { method: "POST", jar: b.jar, body: {}, origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("origin_mismatch");
    expect((await call(post, "/api/v1/x", { method: "POST", jar: b.jar, body: {} })).status).toBe(200);
  });
});

describe("page guards (decideAccess)", () => {
  it("redirects, denies or allows per workspace", async () => {
    const none = decideAccess({ ctx: null }, { workspace: "buyer" }, "/buyer/orders");
    expect(none).toEqual({ type: "redirect", to: "/auth/sign-in?next=%2Fbuyer%2Forders" });
    const idle = decideAccess({ ctx: null, reason: "session_idle_timeout" }, { workspace: "admin" }, "/admin");
    expect(idle).toEqual({ type: "redirect", to: "/admin/sign-in?next=%2Fadmin&reason=timeout" });

    const b = await createBuyer("guard");
    const bctx = (await resolveSession(makeRequest("/", { jar: b.jar }).headers)).ctx!;
    expect(decideAccess({ ctx: bctx }, { workspace: "buyer" }, "/buyer").type).toBe("ok");
    expect(decideAccess({ ctx: bctx }, { workspace: "admin" }, "/admin")).toMatchObject({ type: "denied", reason: "forbidden" });
    expect(decideAccess({ ctx: bctx }, { workspace: "supplier" }, "/supplier")).toMatchObject({
      type: "denied",
      reason: "onboarding_required",
      onboardingPath: "/onboarding/supplier",
    });

    const u = await createUser({ email: uniqueEmail("guardstaff"), staffRoles: ["moderator"] });
    const { jar } = await signIn(u.email);
    const sctx = (await resolveSession(makeRequest("/", { jar }).headers)).ctx!;
    expect(decideAccess({ ctx: sctx }, { workspace: "admin" }, "/admin/moderation")).toEqual({
      type: "redirect",
      to: "/admin/sign-in?step=two-factor&next=%2Fadmin%2Fmoderation",
    });
  });
});
