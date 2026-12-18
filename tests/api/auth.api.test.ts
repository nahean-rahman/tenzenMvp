// AUTH-01 … AUTH-08 through the real Better Auth handler and Tenzen wrapper (WF-131, WF-132).
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "../../apps/web/src/env";
import { resetClock } from "../../apps/web/src/server/clock";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { LOCKED_UNTIL_RESET } from "../../apps/web/src/server/auth-handler";
import { Jar, authCall, call, createUser, db, json, latestOtp, signIn, uniqueEmail } from "./_helpers";
import { withFlag } from "./_verification";

afterEach(() => resetClock());
afterAll(async () => db.$disconnect());

describe("sign-up → e-mailed 6-digit code → verify → sign-in (AUTH-01, 05, 06, 02)", () => {
  it("runs end to end and writes audit rows", async () => {
    const email = uniqueEmail("signup");
    const jar = new Jar();
    const res = await authCall("/sign-up/email", {
      jar,
      body: { email, password: "Sign-up-Pass-2026", name: "Emma Test", accountType: "buyer", country: "DE", acceptTerms: true },
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.token).toBeNull(); // no session until the e-mail is verified
    expect(body.user.email).toBe(email);
    expect(res.headers.get("x-request-id")).toMatch(/^req_/);

    const user = await db.user.findUniqueOrThrow({ where: { email } });
    expect(user.status).toBe("pending_email");
    expect(user.signupAccountType).toBe("buyer");
    expect(user.signupCountry).toBe("DE");
    expect(user.termsAcceptedAt).not.toBeNull();

    // Sign-in before verification is refused.
    const early = await signIn(email, "Sign-up-Pass-2026");
    expect(early.res.status).toBe(403);
    expect(early.body.code).toBe("EMAIL_NOT_VERIFIED");

    // The code went to the outbox (no real e-mail in test).
    const otp = await latestOtp(email);
    expect(otp).toMatch(/^\d{6}$/);
    const wrong = await authCall("/email-otp/verify-email", { jar, body: { email, otp: otp === "000000" ? "111111" : "000000" } });
    expect(wrong.status).toBe(400);

    const verified = await authCall("/email-otp/verify-email", { jar, body: { email, otp } });
    expect(verified.status).toBe(200);
    expect((await json(verified)).status).toBe(true);
    expect(jar.has("session_token")).toBe(true); // auto sign-in after verification
    const after = await db.user.findUniqueOrThrow({ where: { email } });
    expect(after.emailVerified).toBe(true);
    expect(after.status).toBe("active");

    const me = await call(getMe, "/api/v1/me", { jar });
    expect(me.status).toBe(200);
    expect((await json(me)).user.email).toBe(email);

    const again = await signIn(email, "Sign-up-Pass-2026");
    expect(again.res.status).toBe(200);
    expect(again.jar.has("session_token")).toBe(true);

    const actions = (await db.auditLog.findMany({ where: { entityId: user.id }, orderBy: { createdAt: "asc" } })).map(
      (a) => a.action,
    );
    expect(actions).toEqual(expect.arrayContaining(["user.signed_up", "user.email_verified", "auth.signed_in"]));
  });

  it("answers a duplicate email with 200 and sends no code (anti-enumeration, AUTH-01)", async () => {
    const existing = await createUser({ email: uniqueEmail("dup") });
    const res = await authCall("/sign-up/email", {
      body: { email: existing.email, password: "Sign-up-Pass-2026", name: "Dup Licate", accountType: "buyer", acceptTerms: true },
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.token).toBeNull();
    expect(body.user.email).toBe(existing.email);
    // Nothing changed: no second user, no e-mail, no audit row for the synthetic user.
    expect(await db.user.count({ where: { email: existing.email } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { toEmail: existing.email } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "user.signed_up", entityId: body.user.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "user.signed_up", entityId: existing.id } })).toBe(0);
  });

  it("validates the body with the shared schema (acceptTerms must be true)", async () => {
    const res = await authCall("/sign-up/email", {
      body: { email: uniqueEmail("bad"), password: "Sign-up-Pass-2026", name: "X", accountType: "buyer", acceptTerms: false },
    });
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.code).toBe("VALIDATION_ERROR");
    expect(body.issues[0].path).toBe("acceptTerms");
  });

  it("enforces the 60 s resend cooldown (BR-AUTH-09)", async () => {
    const email = uniqueEmail("cooldown");
    await authCall("/sign-up/email", {
      body: { email, password: "Sign-up-Pass-2026", name: "Cool Down", accountType: "supplier", acceptTerms: true },
    });
    const res = await authCall("/email-otp/send-verification-otp", { body: { email, type: "email-verification" } });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toMatch(/^\d+$/);
  });
});

describe("sign-in rules", () => {
  /** Five wrong passwords, then the right one: always the generic 401, one lock audit row. Returns the locked row. */
  async function lockAfterFiveFailures(tag: string) {
    const u = await createUser({ email: uniqueEmail(tag) });
    const jar = new Jar();
    for (let i = 0; i < 5; i++) {
      const r = await authCall("/sign-in/email", { jar, body: { email: u.email, password: "wrong-password-1" } });
      expect(r.status).toBe(401);
    }
    const row = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.failedLoginCount).toBe(5);
    // While locked even the right password gets the generic wrong-credentials answer (BR-AUTH-06; security M-2).
    const locked = await authCall("/sign-in/email", { jar, body: { email: u.email, password: u.password } });
    expect(locked.status).toBe(401);
    expect((await json(locked)).code).toBe("INVALID_EMAIL_OR_PASSWORD");
    expect(jar.has("session_token")).toBe(false);
    expect(await db.auditLog.count({ where: { entityId: u.id, action: "auth.account_locked" } })).toBe(1);
    return row;
  }

  it("locks the account after 5 failed attempts with a generic error (BR-AUTH-07)", async () => {
    const before = Date.now();
    const row = await lockAfterFiveFailures("lock");
    // FF_AUTH_POLICY on (approved B-24, D-31): the lock lasts 15 minutes.
    const lockMs = row.lockedUntil!.getTime() - before;
    expect(lockMs).toBeGreaterThan(14 * 60_000);
    expect(lockMs).toBeLessThanOrEqual(15 * 60_000 + 60_000);
  });

  it("an expired 15-minute lock gives 5 fresh attempts, not 1 (BR-AUTH-07, B-24 approved D-31)", async () => {
    const row = await lockAfterFiveFailures("relock");
    // The lock ran out (simulated: lockedUntil in the past); the count is still >= 5 from the locked period.
    await db.user.update({ where: { id: row.id }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    const jar = new Jar();
    const wrong = () => authCall("/sign-in/email", { jar, body: { email: row.email, password: "wrong-password-2" } });
    expect((await wrong()).status).toBe(401);
    let after = await db.user.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.failedLoginCount).toBe(1);
    expect(after.lockedUntil).toBeNull();
    for (let i = 0; i < 3; i++) expect((await wrong()).status).toBe(401);
    after = await db.user.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.failedLoginCount).toBe(4);
    expect(after.lockedUntil).toBeNull();
    // The fifth fresh failure locks again: a second lock audit row.
    expect((await wrong()).status).toBe(401);
    after = await db.user.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    expect(await db.auditLog.count({ where: { entityId: row.id, action: "auth.account_locked" } })).toBe(2);
  });

  it("FF_AUTH_POLICY off: the lock lasts until a password reset (BR-AUTH-07, B-24)", async () => {
    // Off branch kept on purpose: production keeps approved flags off, and there the lock has no approved duration.
    await withFlag("FF_AUTH_POLICY", false, async () => {
      const row = await lockAfterFiveFailures("lockoff");
      expect(row.lockedUntil?.toISOString()).toBe(LOCKED_UNTIL_RESET.toISOString());
    });
  });

  it("refuses suspended accounts (BR-AUTH-13)", async () => {
    const u = await createUser({ email: uniqueEmail("susp"), status: "suspended" });
    const r = await signIn(u.email);
    expect(r.res.status).toBe(403);
    expect(r.body.code).toBe("ACCOUNT_SUSPENDED");
  });

  it("password reset: generic answer, e-mailed link, new password works, lock cleared (AUTH-07, AUTH-08)", async () => {
    const u = await createUser({ email: uniqueEmail("reset") });
    await db.user.update({ where: { id: u.id }, data: { failedLoginCount: 5, lockedUntil: LOCKED_UNTIL_RESET } });
    const unknown = await authCall("/request-password-reset", { body: { email: uniqueEmail("nobody"), redirectTo: "/auth/reset" } });
    expect(unknown.status).toBe(200);
    const req = await authCall("/request-password-reset", { body: { email: u.email, redirectTo: "/auth/reset" } });
    expect(req.status).toBe(200);
    const mail = await db.emailOutbox.findFirstOrThrow({ where: { toEmail: u.email, template: "password_reset" } });
    const token = /reset-password\/([A-Za-z0-9_-]+)/.exec(mail.text)?.[1];
    expect(token).toBeTruthy();
    const reset = await authCall("/reset-password", { body: { token, newPassword: "Brand-New-Pass-77" } });
    expect(reset.status).toBe(200);
    const row = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.lockedUntil).toBeNull();
    expect((await signIn(u.email, "Brand-New-Pass-77")).res.status).toBe(200);
    expect(await db.auditLog.count({ where: { entityId: u.id, action: "auth.password_reset" } })).toBe(1);
  });

  it("staff reset link carries the whitelisted console back to its sign-in (AUTH-07 redirectTo)", async () => {
    const s = await createUser({ email: uniqueEmail("staffreset"), staffRoles: ["support"] });
    const req = await authCall("/request-password-reset", {
      body: { email: s.email, redirectTo: "/auth/reset?portal=support" },
    });
    expect(req.status).toBe(200);
    const mail = await db.emailOutbox.findFirstOrThrow({ where: { toEmail: s.email, template: "password_reset" } });
    const link = /(https?:\/\/\S+\/api\/auth\/reset-password\/\S+)/.exec(mail.text)?.[1];
    expect(link).toBeTruthy();
    const url = new URL(link!);
    const landing = await authCall(`${url.pathname.replace(/^\/api\/auth/, "")}${url.search}`, { method: "GET" });
    expect(landing.status).toBe(302);
    const to = new URL(landing.headers.get("location")!, "http://localhost:3000");
    expect(to.pathname).toBe("/auth/reset");
    expect(to.searchParams.get("portal")).toBe("support");
    expect(to.searchParams.get("token")).toMatch(/^[A-Za-z0-9_-]+$/);

    // Anything else is refused before an e-mail goes out: no open redirect, no unknown console.
    for (const redirectTo of ["https://evil.example/auth/reset", "/auth/reset?portal=buyer", "/admin", "//evil.example"]) {
      const bad = await authCall("/request-password-reset", { body: { email: s.email, redirectTo } });
      expect(bad.status, redirectTo).toBe(400);
      expect((await json(bad)).code).toBe("VALIDATION_ERROR");
    }
    expect(await db.emailOutbox.count({ where: { toEmail: s.email, template: "password_reset" } })).toBe(1);
  });

  it("signs out and audits it (AUTH-03); the session no longer works", async () => {
    const u = await createUser({ email: uniqueEmail("out") });
    const { jar } = await signIn(u.email);
    const out = await authCall("/sign-out", { jar, body: {} });
    expect(out.status).toBe(200);
    expect((await call(getMe, "/api/v1/me", { jar })).status).toBe(401);
    expect(await db.auditLog.count({ where: { actorId: u.id, action: "auth.signed_out" } })).toBe(1);
  });
});

describe("D-33 soft launch: invite-only self-registration on AUTH-01 (SIGNUP_MODE / SIGNUP_ALLOWLIST)", () => {
  const saved = { mode: process.env.SIGNUP_MODE, list: process.env.SIGNUP_ALLOWLIST };
  const setGate = (mode?: string, list?: string) => {
    if (mode === undefined) delete process.env.SIGNUP_MODE;
    else process.env.SIGNUP_MODE = mode;
    if (list === undefined) delete process.env.SIGNUP_ALLOWLIST;
    else process.env.SIGNUP_ALLOWLIST = list;
    resetEnvCache();
  };
  afterEach(() => setGate(saved.mode, saved.list));
  const body = (email: string) => ({ email, password: "Sign-up-Pass-2026", name: "Invite Test", accountType: "supplier", country: "BD", acceptTerms: true });

  it("allowlist mode refuses an unlisted e-mail with 403 SIGNUP_INVITE_ONLY and creates no user; listed e-mails and domains register", async () => {
    const listed = uniqueEmail("invited");
    setGate("allowlist", `${listed.toUpperCase()}, @knit-invited.example.test`);
    const stranger = uniqueEmail("stranger");
    const refused = await authCall("/sign-up/email", { jar: new Jar(), body: body(stranger) });
    expect(refused.status).toBe(403);
    expect((await json(refused)).code).toBe("SIGNUP_INVITE_ONLY");
    expect(await db.user.count({ where: { email: stranger } })).toBe(0);

    expect((await authCall("/sign-up/email", { jar: new Jar(), body: body(listed) })).status).toBe(200);
    const byDomain = `owner.${Date.now()}@knit-invited.example.test`;
    expect((await authCall("/sign-up/email", { jar: new Jar(), body: body(byDomain) })).status).toBe(200);
  });

  it("closed mode refuses everyone; open (the default outside production) allows sign-up", async () => {
    setGate("closed", uniqueEmail("x"));
    expect((await authCall("/sign-up/email", { jar: new Jar(), body: body(uniqueEmail("closed")) })).status).toBe(403);
    setGate(undefined, undefined);
    expect((await authCall("/sign-up/email", { jar: new Jar(), body: body(uniqueEmail("open")) })).status).toBe(200);
  });
});
