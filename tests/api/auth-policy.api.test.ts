// FF_AUTH_POLICY on (B-24, BR-AUTH-08/10/11/12, approved D-31): 15-min lock, 10-character passwords that are not the
// e-mail, 15-min verification codes, 60-min reset links, browser sessions of at most 24 h without remember-me.
// Through the real Better Auth handler and Tenzen wrapper (AUTH-01, 02, 06, 08, 12; TEAM-09; CFG-01).
import { afterAll, describe, expect, it } from "vitest";
import { NON_REMEMBERED_SESSION_SECONDS, SESSION_MAX_AGE_SECONDS } from "@tenzen/shared";
import { GET as getConfig } from "../../apps/web/src/app/api/v1/config/route";
import { POST as register } from "../../apps/web/src/app/api/v1/invitations/register/route";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { Jar, authCall, call, createUser, db, freshIp, json, latestOtp, uniqueEmail } from "./_helpers";
import { makeInvite, makeSupplierCompany, memberOf } from "./_supplier";
import { withFlag } from "./_verification";

afterAll(async () => db.$disconnect());

const policyOn = (fn: () => Promise<void>) => withFlag("FF_AUTH_POLICY", true, fn);
/** The flag-off branch, which production keeps until FF_AUTH_POLICY is switched on there. */
const policyOff = (fn: () => Promise<void>) => withFlag("FF_AUTH_POLICY", false, fn);

/** The `session_token` Set-Cookie line of a response. */
function sessionCookie(res: Response): string {
  const line = res.headers.getSetCookie().filter((l) => /session_token=/.test(l.split(";")[0]!)).at(-1);
  expect(line, "session cookie set").toBeTruthy();
  return line!;
}

async function sessionRowFor(userId: string) {
  return db.session.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } });
}

const hoursLeft = (expiresAt: Date) => (expiresAt.getTime() - Date.now()) / 3_600_000;

describe("FF_AUTH_POLICY on: password rules (BR-AUTH-12)", () => {
  it("CFG-01 reports the stricter rule and the strength meter; off reports the library defaults", async () => {
    // Approved (D-31): FF_AUTH_POLICY is on by default outside production.
    const on = await json(await call(getConfig, "/api/v1/config"));
    expect(on.auth).toMatchObject({ passwordMinLength: 10, otpExpiryMinutes: 15, passwordNotEmail: true, passwordStrengthMeter: true });
    // Production keeps approved flags off, so the library defaults must still be reported when the flag is off.
    await policyOff(async () => {
      const off = await json(await call(getConfig, "/api/v1/config"));
      expect(off.auth).toMatchObject({ passwordMinLength: 8, otpExpiryMinutes: 5, passwordNotEmail: false, passwordStrengthMeter: false });
    });
  });

  it("sign-up refuses a password under 10 characters or equal to the e-mail, before any account exists", async () => {
    await policyOn(async () => {
      const email = uniqueEmail("pwmail");
      const short = await authCall("/sign-up/email", {
        jar: new Jar(),
        body: { email, password: "Short-123", name: "Short Pass", accountType: "buyer", acceptTerms: true },
      });
      expect(short.status).toBe(400);
      expect((await json(short)).code).toBe("PASSWORD_TOO_SHORT");

      const same = await authCall("/sign-up/email", {
        jar: new Jar(),
        body: { email, password: email.toUpperCase(), name: "Same As Email", accountType: "buyer", acceptTerms: true },
      });
      expect(same.status).toBe(400);
      const body = await json(same);
      expect(body.code).toBe("PASSWORD_EQUALS_EMAIL");
      expect(body.issues[0]).toMatchObject({ path: "password", code: "password_equals_email" });
      expect(await db.user.count({ where: { email } })).toBe(0);
      expect(await db.emailOutbox.count({ where: { toEmail: email } })).toBe(0);
    });
  });

  it("no enumeration: an already-registered e-mail gets the same PASSWORD_EQUALS_EMAIL answer as a new one", async () => {
    await policyOn(async () => {
      const existing = await createUser({ email: uniqueEmail("pwdup") });
      const fresh = uniqueEmail("pwnew");
      const answers = [];
      for (const email of [existing.email, fresh]) {
        const r = await authCall("/sign-up/email", {
          jar: new Jar(),
          body: { email, password: email, name: "Same As Email", accountType: "buyer", acceptTerms: true },
        });
        answers.push({ status: r.status, body: await json(r) });
      }
      expect(answers[0]).toEqual(answers[1]);
    });
  });

  it("change password (AUTH-12) and reset (AUTH-08) refuse the account e-mail; off, the e-mail is accepted", async () => {
    const email = uniqueEmail("pwchange");
    const u = await createUser({ email });
    const jar = new Jar(freshIp());
    expect((await authCall("/sign-in/email", { jar, body: { email, password: u.password, rememberMe: true } })).status).toBe(200);
    await policyOn(async () => {
      const r = await authCall("/change-password", { jar, body: { currentPassword: u.password, newPassword: email } });
      expect(r.status).toBe(400);
      expect(await json(r)).toMatchObject({ code: "PASSWORD_EQUALS_EMAIL", issues: [{ path: "newPassword" }] });
      expect(await db.auditLog.count({ where: { entityId: u.id, action: "user.password_changed" } })).toBe(0);

      expect((await authCall("/request-password-reset", { jar: new Jar(), body: { email, redirectTo: "/auth/reset" } })).status).toBe(200);
      const mail = await db.emailOutbox.findFirstOrThrow({ where: { toEmail: email, template: "password_reset" } });
      expect(mail.text).toMatch(/60 minutes/);
      const token = /reset-password\/([A-Za-z0-9_-]+)/.exec(mail.text)?.[1];
      const reset = await authCall("/reset-password", { jar: new Jar(), body: { token, newPassword: ` ${email} ` } });
      expect(reset.status).toBe(400);
      expect((await json(reset)).code).toBe("PASSWORD_EQUALS_EMAIL");
      // The link still works with an acceptable password.
      const ok = await authCall("/reset-password", { jar: new Jar(), body: { token, newPassword: "Brand-New-Pass-2026" } });
      expect(ok.status).toBe(200);
    });
  });

  it("TEAM-09 refuses the invited e-mail as the password (422 password_equals_email)", async () => {
    const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
    const owner = await memberOf(company.id, "owner");
    const { token, row } = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, role: "sales" });
    await policyOn(async () => {
      const res = await call(register, "/api/v1/invitations/register", {
        body: { token, name: "Invited Person", password: row.email, acceptTerms: true },
        headers: { "x-forwarded-for": freshIp() },
      });
      expect(res.status).toBe(422);
      const body = await json(res);
      expect(body.error.details.issues ?? body.error.details.fields ?? body.error.details).toBeTruthy();
      expect(JSON.stringify(body)).toContain("password_equals_email");
      expect(await db.user.count({ where: { email: row.email } })).toBe(0);
    });
  });
});

describe("FF_AUTH_POLICY on: lock and codes (BR-AUTH-08, BR-AUTH-11)", () => {
  it("5 failures lock the account for 15 minutes with the generic answer", async () => {
    await policyOn(async () => {
      const u = await createUser({ email: uniqueEmail("lock15") });
      const jar = new Jar();
      for (let i = 0; i < 5; i++) {
        expect((await authCall("/sign-in/email", { jar, body: { email: u.email, password: "wrong-password-1" } })).status).toBe(401);
      }
      const row = await db.user.findUniqueOrThrow({ where: { id: u.id } });
      const minutes = (row.lockedUntil!.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(14);
      expect(minutes).toBeLessThanOrEqual(15);
      const locked = await authCall("/sign-in/email", { jar, body: { email: u.email, password: u.password } });
      expect(locked.status).toBe(401);
      expect((await json(locked)).code).toBe("INVALID_EMAIL_OR_PASSWORD");
    });
  });
});

describe("FF_AUTH_POLICY on: sessions without remember-me (BR-AUTH-12, BR-AUTH-03)", () => {
  it("unticked or omitted remember-me: cookie without Max-Age (ends with the browser), session of at most 24 h", async () => {
    await policyOn(async () => {
      for (const rememberMe of [false, undefined]) {
        const u = await createUser({ email: uniqueEmail("browser") });
        const res = await authCall("/sign-in/email", {
          jar: new Jar(),
          body: { email: u.email, password: u.password, ...(rememberMe === undefined ? {} : { rememberMe }) },
        });
        expect(res.status).toBe(200);
        expect(sessionCookie(res)).not.toMatch(/max-age|expires/i);
        const left = hoursLeft((await sessionRowFor(u.id)).expiresAt);
        expect(left).toBeLessThanOrEqual(NON_REMEMBERED_SESSION_SECONDS / 3600);
        expect(left).toBeGreaterThan(23);
      }
    });
  });

  it("staff console sign-in (portal staff, rememberMe false) still works with the flag on", async () => {
    await policyOn(async () => {
      const s = await createUser({ email: uniqueEmail("staffpol"), staffRoles: ["support"] });
      const res = await authCall("/sign-in/email", {
        jar: new Jar(),
        body: { email: s.email, password: s.password, rememberMe: false, portal: "staff" },
      });
      expect(res.status).toBe(200);
      const plain = await createUser({ email: uniqueEmail("plainpol") });
      const r2 = await authCall("/sign-in/email", { jar: new Jar(), body: { email: plain.email, password: plain.password } });
      expect(r2.status).toBe(200);
    });
  });

  it("remember-me keeps the approved 7-day session (BR-AUTH-03)", async () => {
    await policyOn(async () => {
      const u = await createUser({ email: uniqueEmail("remember") });
      const res = await authCall("/sign-in/email", { jar: new Jar(), body: { email: u.email, password: u.password, rememberMe: true } });
      expect(res.status).toBe(200);
      expect(sessionCookie(res)).toMatch(new RegExp(`Max-Age=${SESSION_MAX_AGE_SECONDS}`, "i"));
      expect(hoursLeft((await sessionRowFor(u.id)).expiresAt)).toBeGreaterThan(24 * 6.9);
    });
  });

  it("the auto sign-in after the e-mail code (AUTH-06) is a browser session of at most 24 h; the code lasts 15 min", async () => {
    await policyOn(async () => {
      const email = uniqueEmail("verify24");
      const jar = new Jar();
      const up = await authCall("/sign-up/email", {
        jar,
        body: { email, password: "Sign-up-Pass-2026", name: "Verify Me", accountType: "buyer", acceptTerms: true },
      });
      expect(up.status).toBe(200);
      const mail = await db.emailOutbox.findFirstOrThrow({ where: { toEmail: email }, orderBy: { createdAt: "desc" } });
      expect(mail.text).toMatch(/15 minutes/);
      const verified = await authCall("/email-otp/verify-email", { jar, body: { email, otp: await latestOtp(email) } });
      expect(verified.status).toBe(200);
      expect(sessionCookie(verified)).not.toMatch(/max-age|expires/i);
      const user = await db.user.findUniqueOrThrow({ where: { email } });
      expect(hoursLeft((await sessionRowFor(user.id)).expiresAt)).toBeLessThanOrEqual(24);
      expect((await call(getMe, "/api/v1/me", { jar })).status).toBe(200);
    });
  });

  it("off: the library default stays (omitted remember-me is remembered for 7 days)", async () => {
    // Off branch kept on purpose: production keeps FF_AUTH_POLICY off (approved flags are on outside production only).
    await policyOff(async () => {
      const u = await createUser({ email: uniqueEmail("offdefault") });
      const res = await authCall("/sign-in/email", { jar: new Jar(), body: { email: u.email, password: u.password } });
      expect(res.status).toBe(200);
      expect(sessionCookie(res)).toMatch(/max-age/i);
      expect(hoursLeft((await sessionRowFor(u.id)).expiresAt)).toBeGreaterThan(24 * 6.9);
    });
  });
});
