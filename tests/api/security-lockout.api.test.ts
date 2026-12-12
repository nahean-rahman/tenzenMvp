// Security regressions for the BR-AUTH-07 sign-in lock (M0 review: security M-2, M-3; reviewer B2, S3, S4).
// - The failure counter is atomic: parallel wrong passwords still lock the account, exactly once.
// - The lock, its audit row and the counter change are one transaction.
// - A locked account answers exactly like a wrong password (BR-AUTH-06): no enumeration through the lock.
// - The owner is e-mailed once per lock (at most once per account per 24 h, R2-06) with the way back in (password
//   reset clears the lock).
// - Unknown e-mails are tracked too, so they do the same work as existing accounts.
import { createHash } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { MAX_FAILED_SIGN_INS } from "@tenzen/shared";
import { LOCK_EMAIL_WINDOW_SECONDS, LOCKED_UNTIL_RESET, signInFailureKey } from "../../apps/web/src/server/auth-handler";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import { Jar, authCall, createUser, db, signIn, uniqueEmail } from "./_helpers";
import { withFlag } from "./_verification";

afterEach(() => resetClock());
afterAll(async () => db.$disconnect());

const wrongSignIn = (email: string, password = "wrong-password-1") =>
  authCall("/sign-in/email", { jar: new Jar(), body: { email, password } });

/** Status, body and header names, without the per-request id and date. */
async function shape(res: Response) {
  const headers = [...res.headers.keys()].filter((h) => !["x-request-id", "date"].includes(h)).sort();
  return { status: res.status, body: await res.json(), headers };
}

describe("atomic sign-in failure counter (M-3, B2)", () => {
  it("locks the account when 20 wrong passwords arrive in parallel, with one lock audit row and one e-mail", async () => {
    const u = await createUser({ email: uniqueEmail("race") });
    const before = Date.now();
    const rs = await Promise.all(Array.from({ length: 20 }, () => wrongSignIn(u.email)));
    expect(rs.every((r) => r.status === 401)).toBe(true);
    const row = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.failedLoginCount).toBeGreaterThanOrEqual(MAX_FAILED_SIGN_INS);
    // FF_AUTH_POLICY on (approved B-24, D-31): a 15-minute lock, set by exactly one request.
    const lockMs = row.lockedUntil!.getTime() - before;
    expect(lockMs).toBeGreaterThan(14 * 60_000);
    expect(lockMs).toBeLessThanOrEqual(15 * 60_000 + 60_000);
    expect(await db.auditLog.count({ where: { entityId: u.id, action: "auth.account_locked" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { toEmail: u.email, template: "account_locked" } })).toBe(1);
    // Locked: even the right password does not sign in.
    const right = await signIn(u.email);
    expect(right.res.status).toBe(401);
    expect(right.jar.has("session_token")).toBe(false);
  });

  it("FF_AUTH_POLICY off: parallel wrong passwords set the until-reset lock exactly once (B-24)", async () => {
    // Off branch kept on purpose: production keeps approved flags off, and there the lock lasts until a reset.
    await withFlag("FF_AUTH_POLICY", false, async () => {
      const u = await createUser({ email: uniqueEmail("raceoff") });
      const rs = await Promise.all(Array.from({ length: 20 }, () => wrongSignIn(u.email)));
      expect(rs.every((r) => r.status === 401)).toBe(true);
      const row = await db.user.findUniqueOrThrow({ where: { id: u.id } });
      expect(row.lockedUntil?.toISOString()).toBe(LOCKED_UNTIL_RESET.toISOString());
      expect(await db.auditLog.count({ where: { entityId: u.id, action: "auth.account_locked" } })).toBe(1);
      expect(await db.emailOutbox.count({ where: { toEmail: u.email, template: "account_locked" } })).toBe(1);
    });
  });
});

describe("a locked account looks like a wrong password (M-2, BR-AUTH-06)", () => {
  it("answers the same 401 as an unknown e-mail and a wrong password, also with the right password", async () => {
    const u = await createUser({ email: uniqueEmail("lockgeneric") });
    const wrong = await shape(await wrongSignIn(u.email));
    const unknown = await shape(await wrongSignIn(uniqueEmail("nobody")));
    expect(unknown).toEqual(wrong);
    for (let i = 1; i < MAX_FAILED_SIGN_INS; i++) await wrongSignIn(u.email);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).lockedUntil).not.toBeNull();

    const lockedRight = await shape(await wrongSignIn(u.email, u.password));
    const lockedWrong = await shape(await wrongSignIn(u.email));
    expect(lockedRight).toEqual(wrong);
    expect(lockedWrong).toEqual(wrong);
    expect(lockedRight.body).toEqual({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
    expect(await db.auditLog.count({ where: { entityId: u.id, action: "auth.sign_in_blocked_locked" } })).toBe(2);
  });

  it("e-mails the owner once per lock (max one per 24 h) with the password-reset way back in; the reset clears the lock", async () => {
    const u = await createUser({ email: uniqueEmail("lockmail") });
    for (let i = 0; i < MAX_FAILED_SIGN_INS + 3; i++) await wrongSignIn(u.email);
    const mails = await db.emailOutbox.findMany({ where: { toEmail: u.email, template: "account_locked" } });
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toMatch(/\/auth\/forgot\b/);
    expect(mails[0]!.text).not.toMatch(/wrong-password/);

    // Self-recovery: request a reset, set a new password, sign in.
    await authCall("/request-password-reset", { jar: new Jar(), body: { email: u.email, redirectTo: "/auth/reset" } });
    const reset = await db.emailOutbox.findFirstOrThrow({ where: { toEmail: u.email, template: "password_reset" } });
    const token = /reset-password\/([A-Za-z0-9_-]+)/.exec(reset.text)?.[1];
    expect((await authCall("/reset-password", { jar: new Jar(), body: { token, newPassword: "Recovered-Pass-88" } })).status).toBe(200);
    const row = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.lockedUntil).toBeNull();
    expect(row.failedLoginCount).toBe(0);
    expect((await signIn(u.email, "Recovered-Pass-88")).res.status).toBe(200);

    // A new lock after recovery is audited, but within 24 h of the last lock e-mail it sends no second one (R2-06).
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) await wrongSignIn(u.email);
    expect(await db.auditLog.count({ where: { entityId: u.id, action: "auth.account_locked" } })).toBe(2);
    expect(await db.emailOutbox.count({ where: { toEmail: u.email, template: "account_locked" } })).toBe(1);

    // More than 24 h later, a new lock e-mails again (injectable clock; lock cleared as a reset would).
    await db.user.update({ where: { id: u.id }, data: { lockedUntil: null, failedLoginCount: 0 } });
    advanceClock(LOCK_EMAIL_WINDOW_SECONDS * 1000 + 1000);
    for (let i = 0; i < MAX_FAILED_SIGN_INS; i++) await wrongSignIn(u.email);
    expect(await db.emailOutbox.count({ where: { toEmail: u.email, template: "account_locked" } })).toBe(2);
  });

  it("tracks failures for unknown e-mails by normalized e-mail hash, without creating anything else", async () => {
    const ghost = uniqueEmail("ghostfail");
    for (let i = 0; i < 3; i++) await wrongSignIn(i === 1 ? ghost.toUpperCase() : ghost);
    const key = signInFailureKey(ghost);
    expect(key).toContain(createHash("sha256").update(ghost).digest("hex"));
    expect(key).not.toContain(ghost);
    const rl = await db.rateLimit.findUnique({ where: { key } });
    expect(rl?.count).toBe(3);
    expect(await db.user.count({ where: { email: ghost } })).toBe(0);
    expect(await db.emailOutbox.count({ where: { toEmail: ghost } })).toBe(0);
  });

  it("a successful sign-in resets the counter (lock + reset are bookkept transactionally)", async () => {
    const u = await createUser({ email: uniqueEmail("lockreset") });
    for (let i = 0; i < MAX_FAILED_SIGN_INS - 1; i++) await wrongSignIn(u.email);
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).failedLoginCount).toBe(MAX_FAILED_SIGN_INS - 1);
    expect((await signIn(u.email)).res.status).toBe(200);
    const row = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.failedLoginCount).toBe(0);
    expect(row.lockedUntil).toBeNull();
    const audits = await db.auditLog.findMany({ where: { entityId: u.id }, orderBy: { createdAt: "asc" } });
    expect(audits.filter((a) => a.action === "auth.sign_in_failed")).toHaveLength(MAX_FAILED_SIGN_INS - 1);
    expect(audits.at(-1)!.action).toBe("auth.signed_in");
  });
});
