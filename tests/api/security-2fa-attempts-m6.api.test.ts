// M6 T6-05 (C6-7, C6-9): hardening of the in-session second-factor attempt limit (H-1).
// - Under 12 parallel wrong codes, exactly one auth.two_factor_attempts_exceeded row per ended session, and every
//   answer is 401 (never 429, never 500) (reviewer SF-1).
// - A second-factor call with neither a session nor a two_factor challenge cookie answers 401
//   INVALID_TWO_FACTOR_COOKIE before Better Auth's per-IP rate limit, so a burst never turns into 429.
// - The session-end + audit statement is retried once on failure and each failure is logged with the request id
//   (security M5 re-check L-1, reviewer N2).
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS } from "../../apps/web/src/server/auth-handler";
import { db as appDb } from "../../apps/web/src/server/db";
import { Jar, authCall, createUser, db, freshIp, json, signIn, totpFromUri, uniqueEmail } from "./_helpers";

afterEach(() => vi.restoreAllMocks());
afterAll(async () => db.$disconnect());

async function enrollingStaff() {
  const u = await createUser({ email: uniqueEmail("c69-staff"), staffRoles: ["super_admin"] });
  const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
  const { totpURI } = await json(await authCall("/two-factor/enable", { jar, body: { password: u.password } }));
  const wrong = totpFromUri(totpURI) === "000000" ? "111111" : "000000";
  return { ...u, jar, wrong };
}

const exceededRows = (userId: string) =>
  db.auditLog.count({ where: { entityId: userId, action: "auth.two_factor_attempts_exceeded" } });

describe("12 parallel wrong second-factor codes (C6-9)", () => {
  it("answers 401 to every attempt (never 429) and writes exactly one audit row for the ended session", async () => {
    const s = await enrollingStaff();
    const all = await Promise.all(
      Array.from({ length: 12 }, () => authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: s.wrong } })),
    );
    expect(all.map((r) => r.status)).toEqual(Array(12).fill(401));
    const codes = await Promise.all(all.map(async (r) => (await json(r)).code as string));
    expect(codes).toContain("TWO_FACTOR_ATTEMPTS_EXCEEDED");
    expect(await db.session.count({ where: { userId: s.id } })).toBe(0);
    expect(await exceededRows(s.id)).toBe(1);
    const row = await db.auditLog.findFirstOrThrow({
      where: { entityId: s.id, action: "auth.two_factor_attempts_exceeded" },
    });
    expect(row.metadata).toMatchObject({ attempts: MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS });
  });

  it("writes one row per ended session when two sessions of the same user are attacked in parallel", async () => {
    const s = await enrollingStaff();
    const second = await signIn(s.email, undefined, new Jar(freshIp()));
    const burst = (jar: Jar) =>
      Array.from({ length: 12 }, () => authCall("/two-factor/verify-totp", { jar, body: { code: s.wrong } }));
    const all = await Promise.all([...burst(s.jar), ...burst(second.jar)]);
    expect(all.every((r) => r.status === 401)).toBe(true);
    expect(await db.session.count({ where: { userId: s.id } })).toBe(0);
    expect(await exceededRows(s.id)).toBe(2);
  });
});

describe("second-factor call without a session or challenge cookie (C6-9)", () => {
  it("answers 401 INVALID_TWO_FACTOR_COOKIE, sets no session, and stays 401 past the per-IP auth limit", async () => {
    const jar = new Jar(freshIp());
    // 15 calls from one IP: more than the 10/min Better Auth limit on /two-factor/*, so a 429 would show here.
    for (let i = 0; i < 15; i++) {
      const path = i % 2 ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp";
      const r = await authCall(path, { jar, body: { code: i % 2 ? "abcde-fghij" : "123456" } });
      expect(r.status, `call ${i + 1}`).toBe(401);
      expect((await json(r)).code).toBe("INVALID_TWO_FACTOR_COOKIE");
      expect(r.headers.getSetCookie().filter((c) => !/max-age=0\b/i.test(c))).toEqual([]);
    }
    expect(jar.header()).toBe("");
  });

  it("answers the same after the attempt limit ended the session (stale session cookie, no challenge)", async () => {
    const s = await enrollingStaff();
    const stale = s.jar.header();
    for (let i = 0; i < MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS; i++) {
      await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: s.wrong } });
    }
    expect(await db.session.count({ where: { userId: s.id } })).toBe(0);
    for (let i = 0; i < 12; i++) {
      const r = await authCall("/two-factor/verify-totp", {
        jar: new Jar(s.jar.ip),
        headers: { cookie: stale },
        body: { code: s.wrong },
      });
      expect(r.status, `late call ${i + 1}`).toBe(401);
      expect((await json(r)).code).toMatch(/^(TWO_FACTOR_ATTEMPTS_EXCEEDED|INVALID_TWO_FACTOR_COOKIE)$/);
    }
    expect(await exceededRows(s.id)).toBe(1);
  });
});

describe("session-end statement retry (C6-7)", () => {
  it("retries once after a failure, logs the request id, and still ends the session with one audit row", async () => {
    const s = await enrollingStaff();
    for (let i = 1; i < MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS; i++) {
      await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: s.wrong } });
    }
    const client = appDb();
    const real = client.$executeRaw.bind(client);
    const spy = vi
      .spyOn(client, "$executeRaw")
      .mockImplementationOnce(() => Promise.reject(new Error("transient")) as never)
      .mockImplementation(((...args: Parameters<typeof real>) => real(...args)) as never);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await authCall("/two-factor/verify-totp", {
      jar: s.jar,
      body: { code: s.wrong },
      headers: { "x-request-id": "req_c67retry0001" },
    });
    expect(r.status).toBe(401);
    expect((await json(r)).code).toBe("TWO_FACTOR_ATTEMPTS_EXCEEDED");
    expect(spy).toHaveBeenCalledTimes(2);
    expect(logged.mock.calls.some((c) => String(c[0]).includes("[req_c67retry0001]"))).toBe(true);
    expect(await db.session.count({ where: { userId: s.id } })).toBe(0);
    expect(await exceededRows(s.id)).toBe(1);
  });

  it("answers 401 when both runs fail, logs both with the request id, and the session stays locked out", async () => {
    const s = await enrollingStaff();
    for (let i = 1; i < MAX_IN_SESSION_TWO_FACTOR_ATTEMPTS; i++) {
      await authCall("/two-factor/verify-totp", { jar: s.jar, body: { code: s.wrong } });
    }
    const kept = s.jar.header(); // a client that ignores the expiring Set-Cookie keeps presenting the session
    const spy = vi
      .spyOn(appDb(), "$executeRaw")
      .mockImplementationOnce(() => Promise.reject(new Error("down")) as never)
      .mockImplementationOnce(() => Promise.reject(new Error("down")) as never);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await authCall("/two-factor/verify-totp", {
      jar: s.jar,
      body: { code: s.wrong },
      headers: { "x-request-id": "req_c67retry0002" },
    });
    expect(r.status).toBe(401);
    expect((await json(r)).code).toBe("TWO_FACTOR_ATTEMPTS_EXCEEDED");
    expect(spy).toHaveBeenCalledTimes(2);
    expect(logged.mock.calls.filter((c) => String(c[0]).includes("[req_c67retry0002]"))).toHaveLength(2);
    expect(await exceededRows(s.id)).toBe(0);
    expect(await db.session.count({ where: { userId: s.id } })).toBe(1);
    spy.mockRestore();
    // The counter stays above the limit: the next attempt with the same session is refused without reaching
    // Better Auth and ends the session now.
    const next = await authCall("/two-factor/verify-totp", {
      jar: new Jar(s.jar.ip),
      headers: { cookie: kept },
      body: { code: s.wrong },
    });
    expect((await json(next)).code).toBe("TWO_FACTOR_ATTEMPTS_EXCEEDED");
    expect(next.status).toBe(401);
    expect(await db.session.count({ where: { userId: s.id } })).toBe(0);
    expect(await exceededRows(s.id)).toBe(1);
  });
});
