// Security regressions for the verification-code resend (AUTH-05; M0 review: security M-1, BR-AUTH-09).
// - The 60 s cooldown is keyed by the normalized e-mail whether or not an account exists (no enumeration).
// - Already-verified accounts never get a code, but the answer is the same 200.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { OTP_RESEND_COOLDOWN_SECONDS } from "@tenzen/shared";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { Jar, authCall, createUser, db, json, uniqueEmail } from "./_helpers";

afterEach(() => resetClock());
afterAll(async () => db.$disconnect());

const send = (email: string) =>
  authCall("/email-otp/send-verification-otp", { jar: new Jar(), body: { email, type: "email-verification" } });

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
