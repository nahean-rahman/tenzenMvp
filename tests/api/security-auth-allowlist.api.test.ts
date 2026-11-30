// Security regressions for /api/auth/* (M0 review: security H-2, M-4, L-3; reviewer B1).
// - Deny by default: only the documented AUTH-01..15 operations (docs/api/openapi.yaml; AUTH-12..15 since M2) are
//   served; every other Better Auth endpoint answers 404 and has no effect, a known path with the wrong method 405.
// - accountType / country are sign-up-only fields (input:false after sign-up).
// - Cross-origin POSTs to /api/auth are refused (CSRF), with Better Auth's origin check explicitly on.
import { afterAll, describe, expect, it } from "vitest";
import { handleAuthRequest } from "../../apps/web/src/server/auth-handler";
import { Jar, TEST_PASSWORD, authCall, createBuyer, createUser, db, json, makeRequest, signIn, uniqueEmail } from "./_helpers";

afterAll(async () => db.$disconnect());

/** Better Auth endpoints outside the contract (core, emailOTP and twoFactor plugins) and path variants. */
const NOT_SERVED: { path: string; method: "GET" | "POST"; body?: Record<string, unknown> }[] = [
  { path: "/update-user", method: "POST", body: { accountType: "supplier", phone: "<script>", name: "X" } },
  { path: "/change-email", method: "POST", body: { newEmail: "x@example.test" } },
  { path: "/delete-user", method: "POST", body: { password: TEST_PASSWORD } },
  { path: "/revoke-sessions", method: "POST", body: {} },
  { path: "/revoke-other-sessions", method: "POST", body: {} },
  { path: "/list-accounts", method: "GET" },
  { path: "/unlink-account", method: "POST", body: { providerId: "credential" } },
  { path: "/send-verification-email", method: "POST", body: { email: "x@example.test" } },
  { path: "/verify-email", method: "GET" },
  { path: "/forget-password", method: "POST", body: { email: "x@example.test" } },
  { path: "/sign-in/social", method: "POST", body: { provider: "google" } },
  { path: "/sign-in/email-otp", method: "POST", body: { email: "x@example.test", otp: "000000" } },
  { path: "/email-otp/request-password-reset", method: "POST", body: { email: "x@example.test" } },
  { path: "/forget-password/email-otp", method: "POST", body: { email: "x@example.test" } },
  { path: "/email-otp/reset-password", method: "POST", body: { email: "x@example.test", otp: "000000", password: "Attacker-Pass-99!" } },
  { path: "/email-otp/check-verification-otp", method: "POST", body: { email: "x@example.test", otp: "000000", type: "email-verification" } },
  { path: "/email-otp/request-email-change", method: "POST", body: { newEmail: "x@example.test" } },
  { path: "/email-otp/change-email", method: "POST", body: { newEmail: "x@example.test", otp: "000000" } },
  { path: "/two-factor/send-otp", method: "POST", body: {} },
  { path: "/two-factor/verify-otp", method: "POST", body: { code: "000000" } },
  { path: "/two-factor/generate-backup-codes", method: "POST", body: { password: TEST_PASSWORD } },
  { path: "/two-factor/get-totp-uri", method: "POST", body: { password: TEST_PASSWORD } },
  { path: "/ok", method: "GET" },
  { path: "/error", method: "GET" },
  { path: "/sign-in/email/", method: "POST", body: { email: "x@example.test", password: "wrong" } },
  { path: "//sign-in/email", method: "POST", body: { email: "x@example.test", password: "wrong" } },
  { path: "/SIGN-IN/email", method: "POST", body: { email: "x@example.test", password: "wrong" } },
  { path: "/reset-password/a/b", method: "GET" },
];

describe("deny-by-default /api/auth allowlist (H-2, B1, M-4)", () => {
  it("answers 404 for every Better Auth endpoint outside AUTH-01..15, with a signed-in caller", async () => {
    const b = await createBuyer("allowlist");
    for (const p of NOT_SERVED) {
      const res = await authCall(p.path, { jar: b.jar, method: p.method, ...(p.body ? { body: p.body } : {}) });
      expect(res.status, `${p.method} ${p.path}`).toBe(404);
      expect((await json(res)).code, p.path).toBe("NOT_FOUND");
    }
    // None of them had an effect: same password, same account type, session still valid.
    const row = await db.user.findUniqueOrThrow({ where: { id: b.id } });
    expect(row.signupAccountType).toBeNull();
    expect(row.phone).toBeNull();
    expect((await signIn(b.email, TEST_PASSWORD)).res.status).toBe(200);
    expect((await signIn(b.email, "Another-Pass-77!")).res.status).toBe(401);
    const session = await authCall("/get-session", { method: "GET", jar: b.jar });
    expect(session.status).toBe(200);
    expect((await json(session))?.user?.id).toBe(b.id);
  });

  it("serves AUTH-12..15 (M2) only in their wrapped form: revoke-session takes an id, never a raw token", async () => {
    const b = await createBuyer("allowlist-m2");
    const other = await db.session.create({ data: { token: `allowlist-${b.id}`, userId: b.id, expiresAt: new Date(Date.now() + 3_600_000) } });
    // Better Auth's own body ({ token }) is refused by the wrapper schema, so a token never travels from the browser.
    const byToken = await authCall("/revoke-session", { jar: b.jar, body: { token: other.token } });
    expect(byToken.status).toBe(400);
    expect((await json(byToken)).code).toBe("VALIDATION_ERROR");
    expect(await db.session.count({ where: { id: other.id } })).toBe(1);
    // Listing strips tokens.
    const list = await authCall("/list-sessions", { method: "GET", jar: b.jar });
    expect(list.status).toBe(200);
    expect(JSON.stringify(await list.json())).not.toContain(other.token);
  });

  it("does not store an email-OTP password-reset code (no brute-forceable OTP, PoC P2)", async () => {
    const u = await createUser({ email: uniqueEmail("otpreset") });
    const r = await authCall("/email-otp/request-password-reset", { jar: new Jar(), body: { email: u.email } });
    expect(r.status).toBe(404);
    expect(await db.verification.count({ where: { identifier: { contains: u.email } } })).toBe(0);
    const g = await authCall("/email-otp/reset-password", {
      jar: new Jar(),
      body: { email: u.email, otp: "424242", password: "Attacker-Pass-99!" },
    });
    expect(g.status).toBe(404);
    expect((await signIn(u.email, "Attacker-Pass-99!")).res.status).toBe(401);
  });

  it("answers 405 for a documented path with the wrong method", async () => {
    const cases: [string, string][] = [
      ["/sign-in/email", "GET"],
      ["/sign-up/email", "GET"],
      ["/get-session", "POST"],
      ["/two-factor/enable", "GET"],
      ["/reset-password/sometoken", "POST"],
      ["/list-sessions", "POST"],
      ["/change-password", "GET"],
      ["/revoke-session", "GET"],
      ["/two-factor/disable", "GET"],
    ];
    for (const [path, method] of cases) {
      const res = await authCall(path, { method, jar: new Jar(), ...(method === "POST" ? { body: {} } : {}) });
      expect(res.status, `${method} ${path}`).toBe(405);
      expect(res.headers.get("allow"), path).toMatch(/^(GET|POST)$/);
    }
  });

  it("keeps the documented operations working (AUTH-01..11 smoke)", async () => {
    const u = await createUser({ email: uniqueEmail("allowok") });
    const { jar, res } = await signIn(u.email);
    expect(res.status).toBe(200);
    expect((await authCall("/get-session", { method: "GET", jar })).status).toBe(200);
    expect((await authCall("/request-password-reset", { jar: new Jar(), body: { email: u.email, redirectTo: "/auth/reset" } })).status).toBe(200);
    expect((await authCall("/sign-out", { jar, body: {} })).status).toBe(200);
  });
});

describe("sign-up-only fields (M-4)", () => {
  it("stores accountType / country from the validated sign-up body", async () => {
    const email = uniqueEmail("signupfields");
    const res = await authCall("/sign-up/email", {
      jar: new Jar(),
      body: { email, password: "Sign-up-Pass-2026", name: "Field Test", accountType: "supplier", country: "BD", acceptTerms: true },
    });
    expect(res.status).toBe(200);
    const row = await db.user.findUniqueOrThrow({ where: { email } });
    expect(row.signupAccountType).toBe("supplier");
    expect(row.signupCountry).toBe("BD");
  });
});

describe("cross-origin requests to /api/auth are refused (L-3)", () => {
  it("rejects a foreign Origin on a cookie-bearing POST and accepts the trusted origin", async () => {
    const u = await createUser({ email: uniqueEmail("csrf") });
    const { jar } = await signIn(u.email);
    const evil = await authCall("/sign-out", { jar, body: {}, origin: "https://evil.example" });
    expect(evil.status).toBe(403);
    // Still signed in.
    expect((await json(await authCall("/get-session", { method: "GET", jar })))?.user?.id).toBe(u.id);
    const ok = await authCall("/sign-out", { jar, body: {} });
    expect(ok.status).toBe(200);
  });

  it("rejects a foreign Origin on a cookieless sign-in (login CSRF) and on enrolment", async () => {
    const u = await createUser({ email: uniqueEmail("csrf2") });
    const res = await handleAuthRequest(
      makeRequest("/api/auth/sign-in/email", {
        method: "POST",
        body: { email: u.email, password: u.password },
        origin: "https://evil.example",
      }),
    );
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toEqual([]);

    const s = await createUser({ email: uniqueEmail("csrf3"), staffRoles: ["support"] });
    const { jar } = await signIn(s.email);
    const enable = await authCall("/two-factor/enable", { jar, body: { password: s.password }, origin: "https://evil.example" });
    expect(enable.status).toBe(403);
    expect(await db.twoFactor.count({ where: { userId: s.id } })).toBe(0);
  });

  it("Better Auth's own origin check is on in tests too (cookie-bearing POST without Origin)", async () => {
    const u = await createUser({ email: uniqueEmail("csrf4") });
    const { jar } = await signIn(u.email);
    const res = await authCall("/sign-out", { jar, body: {}, origin: null });
    expect(res.status).toBe(403);
  });
});

