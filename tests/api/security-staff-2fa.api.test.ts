// Security regressions for mandatory staff 2FA (M0 review: security H-1).
// - A backup code issued by an unconfirmed /two-factor/enable never satisfies 2FA (no verified TOTP yet).
// - The session's "2FA passed" flag and the user.two_factor_enabled audit row follow the database, not the path.
// - In-session second-factor attempts are limited: after 5 wrong codes the session is ended.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { resetClock } from "../../apps/web/src/server/clock";
import { MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS } from "../../apps/web/src/server/auth-handler";
import { authCall, call, createUser, db, json, signIn, totpFromUri, uniqueEmail } from "./_helpers";

afterEach(() => resetClock());
afterAll(async () => db.$disconnect());

async function unenrolledStaff(role: "super_admin" | "finance" = "super_admin") {
  const u = await createUser({ email: uniqueEmail(`h1-${role}`), staffRoles: [role] });
  const { jar, body } = await signIn(u.email);
  expect(body.twoFactorEnrollmentRequired).toBe(true);
  return { ...u, jar };
}

const sessionFlag = async (userId: string) =>
  (await db.session.findMany({ where: { userId }, select: { twoFactorVerified: true } })).map((s) => s.twoFactorVerified);

describe("staff 2FA cannot be satisfied with a backup code before TOTP is confirmed (H-1)", () => {
  it("refuses verify-backup-code in a restricted session, keeps the session restricted and writes no false audit", async () => {
    const s = await unenrolledStaff();
    const enable = await authCall("/two-factor/enable", { jar: s.jar, body: { password: s.password } });
    expect(enable.status).toBe(200);
    const { backupCodes } = await json(enable);
    expect((await call(getMe, "/api/v1/me", { jar: s.jar })).status).toBe(403);

    const v = await authCall("/two-factor/verify-backup-code", { jar: s.jar, body: { code: backupCodes[0] } });
    expect(v.status).toBe(403);
    expect((await json(v)).code).toBe("TWO_FACTOR_NOT_ENROLLED");

    const me = await call(getMe, "/api/v1/me", { jar: s.jar });
    expect(me.status).toBe(403);
    expect((await json(me)).error.details).toMatchObject({ reason: "two_factor_required", twoFactorEnrolled: false });
    expect(await sessionFlag(s.id)).toEqual([false]);
    expect((await db.user.findUniqueOrThrow({ where: { id: s.id } })).twoFactorEnabled).toBe(false);
    expect(await db.auditLog.count({ where: { entityId: s.id, action: "user.two_factor_enabled" } })).toBe(0);

    // A second sign-in + re-enable does not open the door either (PoC R2).
    const again = await signIn(s.email);
    const en2 = await json(await authCall("/two-factor/enable", { jar: again.jar, body: { password: s.password } }));
    const v2 = await authCall("/two-factor/verify-backup-code", { jar: again.jar, body: { code: en2.backupCodes[0] } });
    expect(v2.status).toBe(403);
    expect((await call(getMe, "/api/v1/me", { jar: again.jar })).status).toBe(403);
  });

  it("still enrols with a TOTP code, after which backup codes work for later sign-ins", async () => {
    const s = await unenrolledStaff("finance");
    const { totpURI, backupCodes } = await json(
      await authCall("/two-factor/enable", { jar: s.jar, body: { password: s.password } }),
    );
    const ok = await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: totpFromUri(totpURI) } });
    expect(ok.status).toBe(200);
    expect((await call(getMe, "/api/v1/me", { jar: s.jar })).status).toBe(200);
    expect(await sessionFlag(s.id)).toEqual([true]);
    const audits = await db.auditLog.findMany({ where: { entityId: s.id, action: "user.two_factor_enabled" } });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.after).toEqual({ twoFactorEnabled: true });

    const later = await signIn(s.email);
    expect(later.body.twoFactorRedirect).toBe(true);
    const r = await authCall("/two-factor/verify-backup-code", { jar: later.jar, body: { code: backupCodes[0] } });
    expect(r.status).toBe(200);
    expect((await call(getMe, "/api/v1/me", { jar: later.jar })).status).toBe(200);
    // Re-verifying inside an enrolled, verified session is not an enrolment: no second two_factor_enabled row.
    expect(await db.auditLog.count({ where: { entityId: s.id, action: "user.two_factor_enabled" } })).toBe(1);
  });
});

describe("in-session second-factor attempt limit (H-1)", () => {
  it("ends the session after 5 wrong TOTP codes during enrolment", async () => {
    expect(MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS).toBe(5);
    const s = await unenrolledStaff();
    const { totpURI } = await json(await authCall("/two-factor/enable", { jar: s.jar, body: { password: s.password } }));
    const right = totpFromUri(totpURI);
    const wrong = right === "000000" ? "111111" : "000000";
    for (let i = 1; i < MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS; i++) {
      const r = await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: wrong } });
      expect(r.status, `attempt ${i}`).toBe(401);
    }
    const last = await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: wrong } });
    expect(last.status).toBe(401);
    expect((await json(last)).code).toBe("TWO_FACTOR_ATTEMPTS_EXCEEDED");
    expect(await db.session.count({ where: { userId: s.id } })).toBe(0);
    // The right code no longer helps: the session is gone.
    const late = await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: right } });
    expect(late.status).toBe(401);
    expect((await call(getMe, "/api/v1/me", { jar: s.jar })).status).toBe(401);
    expect(await db.auditLog.count({ where: { entityId: s.id, action: "auth.two_factor_attempts_exceeded" } })).toBe(1);
    expect((await db.user.findUniqueOrThrow({ where: { id: s.id } })).twoFactorEnabled).toBe(false);
  });

  it("counts parallel attempts atomically", async () => {
    const s = await unenrolledStaff();
    const { totpURI } = await json(await authCall("/two-factor/enable", { jar: s.jar, body: { password: s.password } }));
    const wrong = totpFromUri(totpURI) === "000000" ? "111111" : "000000";
    const all = await Promise.all(
      Array.from({ length: 12 }, () => authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: wrong } })),
    );
    expect(all.every((r) => r.status === 401)).toBe(true);
    expect(await db.session.count({ where: { userId: s.id } })).toBe(0);
  });

  it("resets the count after a correct code", async () => {
    const s = await unenrolledStaff();
    const { totpURI } = await json(await authCall("/two-factor/enable", { jar: s.jar, body: { password: s.password } }));
    const wrong = totpFromUri(totpURI) === "000000" ? "111111" : "000000";
    for (let i = 0; i < MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS - 1; i++) {
      await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: wrong } });
    }
    expect((await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: totpFromUri(totpURI) } })).status).toBe(200);
    // Fresh budget in the same session.
    const r = await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: wrong } });
    expect(r.status).toBe(401);
    expect(await db.session.count({ where: { userId: s.id } })).toBe(1);
  });
});
