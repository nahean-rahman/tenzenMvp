// Security regressions for the verification-code resend (AUTH-05; M0 review: security M-1, BR-AUTH-09).
// - The 60 s cooldown is keyed by the normalized e-mail whether or not an account exists (no enumeration).
// - Already-verified accounts never get a code, but the answer is the same 200.
// - Verified e-mails go through the same path as every other e-mail, including Better Auth's per-IP rate limit, so
//   an exhausted IP quota does not turn the endpoint into a verified-account oracle (security R2-01).
// - The account-locked e-mail goes out at most once per account per 24 h (security R2-06).
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { MAX_FAILED_SIGN_INS, OTP_RESEND_COOLDOWN_SECONDS } from "@tenzen/shared";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { Jar, authCall, createUser, db, json, uniqueEmail } from "./_helpers";

afterEach(() => resetClock());
afterAll(async () => db.$disconnect());

const send = (email: string, jar = new Jar()) =>
  authCall("/email-otp/send-verification-otp", { jar, body: { email, type: "email-verification" } });

/** Status, body and header names, without the per-request id, date and the second-granular retry values. */
async function shape(res: Response) {
  const headers = [...res.headers.keys()].filter((h) => !["x-request-id", "date"].includes(h)).sort();
  return { status: res.status, body: await res.json(), headers };
}

describe("verification-code resend cooldown does not reveal accounts (M-1)", () => {
  it("answers unknown, unverified and verified e-mails identically: 200, then 429 inside the cooldown", async () => {
    const ghost = uniqueEmail("ghostotp");
    const unverified = await createUser({ email: uniqueEmail("unverotp"), emailVerified: false, status: "pending_email" });
    const verified = await createUser({ email: uniqueEmail("verotp") });
    const results: Record<string, number[]> = {};
    for (const [name, email] of [["unknown", ghost], ["unverified", unverified.email], ["verified", verified.email]] as const) {
      const a = await send(email);
      const b = await send(email.toUpperCase());
      results[name] = [a.status, b.status];
      expect(await json(a)).toEqual({ success: true });
      const bb = await json(b);
      expect(bb.code).toBe("RESEND_COOLDOWN");
      expect(b.headers.get("retry-after")).toMatch(/^\d+$/);
    }
    expect(results).toEqual({ unknown: [200, 429], unverified: [200, 429], verified: [200, 429] });
  });

  it("sends a code only to an unverified account; never to a verified one", async () => {
    const unverified = await createUser({ email: uniqueEmail("unver2"), emailVerified: false, status: "pending_email" });
    const verified = await createUser({ email: uniqueEmail("ver2") });
    expect((await send(unverified.email)).status).toBe(200);
    expect((await send(verified.email)).status).toBe(200);
    expect(await db.emailOutbox.count({ where: { toEmail: unverified.email, template: "verification_otp" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { toEmail: verified.email } })).toBe(0);
    expect(await db.verification.count({ where: { identifier: { contains: verified.email } } })).toBe(0);
  });

  it("opens again after the cooldown (injectable clock)", async () => {
    const ghost = uniqueEmail("ghostclock");
    expect((await send(ghost)).status).toBe(200);
    expect((await send(ghost)).status).toBe(429);
    advanceClock((OTP_RESEND_COOLDOWN_SECONDS + 1) * 1000);
    expect((await send(ghost)).status).toBe(200);
  });

  it("starts the cooldown at sign-up for a new and for an already-registered e-mail alike", async () => {
    const fresh = uniqueEmail("signupcool");
    const existing = await createUser({ email: uniqueEmail("signupdup") });
    for (const email of [fresh, existing.email]) {
      const res = await authCall("/sign-up/email", {
        jar: new Jar(),
        body: { email, password: "Sign-up-Pass-2026", name: "Cool Down", accountType: "buyer", acceptTerms: true },
      });
      expect(res.status).toBe(200);
      expect((await send(email)).status, email).toBe(429);
    }
  });
});

describe("an exhausted per-IP quota does not reveal verified accounts (R2-01)", () => {
  it("answers a verified e-mail exactly like an unknown and an unverified one once the IP is rate-limited", async () => {
    const verified = await createUser({ email: uniqueEmail("verquota") });
    const unverified = await createUser({ email: uniqueEmail("unverquota"), emailVerified: false, status: "pending_email" });
    const jar = new Jar();
    // Burn this IP's quota with fresh unknown e-mails (each one is outside its own e-mail cooldown).
    let burned = false;
    for (let i = 0; i < 30 && !burned; i++) burned = (await send(uniqueEmail("burn"), jar)).status === 429;
    expect(burned).toBe(true);

    const v = await shape(await send(verified.email, jar));
    const u = await shape(await send(uniqueEmail("ghostquota"), jar));
    const n = await shape(await send(unverified.email, jar));
    expect(v.status).toBe(429);
    expect(v).toEqual(u);
    expect(n).toEqual(u);
    // The verified account still gets nothing, and no code row is left behind.
    expect(await db.emailOutbox.count({ where: { toEmail: verified.email } })).toBe(0);
    expect(await db.verification.count({ where: { identifier: { contains: verified.email } } })).toBe(0);
  });

  it("charges the same per-IP bucket for verified e-mails as for any other e-mail", async () => {
    const jar = new Jar();
    // Only verified e-mails from this IP: they must use up the quota exactly like unknown ones do.
    let limited = false;
    for (let i = 0; i < 30 && !limited; i++) {
      const v = await createUser({ email: uniqueEmail("verburn") });
      limited = (await send(v.email, jar)).status === 429;
    }
    expect(limited).toBe(true);
    expect((await send(uniqueEmail("ghostafter"), jar)).status).toBe(429);
  });

  it("never e-mails nor leaves a usable code for a verified account on the normal path", async () => {
    const verified = await createUser({ email: uniqueEmail("vernormal") });
    const res = await send(verified.email);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ success: true });
    expect(await db.emailOutbox.count({ where: { toEmail: verified.email } })).toBe(0);
    expect(await db.verification.count({ where: { identifier: { contains: verified.email } } })).toBe(0);
  });
});

describe("account-locked e-mail is capped at one per account per 24 h (R2-06)", () => {
  const wrongSignIn = (email: string) =>
    authCall("/sign-in/email", { jar: new Jar(), body: { email, password: "wrong-password-1" } });
  const lock = async (email: string) => {
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) await wrongSignIn(email);
  };
  const unlock = (id: string) => db.user.update({ where: { id }, data: { lockedUntil: null, failedLoginCount: 0 } });
  const lockMails = (email: string) => db.emailOutbox.count({ where: { toEmail: email, template: "account_locked" } });

  it("re-locking inside 24 h writes the audit row but sends no second e-mail; after 24 h it e-mails again", async () => {
    const u = await createUser({ email: uniqueEmail("lockcap") });
    await lock(u.email);
    expect(await lockMails(u.email)).toBe(1);

    for (let round = 0; round < 3; round++) {
      await unlock(u.id);
      advanceClock(60 * 60 * 1000);
      await lock(u.email);
    }
    expect(await db.auditLog.count({ where: { entityId: u.id, action: "auth.account_locked" } })).toBe(4);
    expect(await lockMails(u.email)).toBe(1);

    await unlock(u.id);
    advanceClock(21 * 60 * 60 * 1000 + 1000); // > 24 h after the first e-mail
    await lock(u.email);
    expect(await lockMails(u.email)).toBe(2);
  });
});
