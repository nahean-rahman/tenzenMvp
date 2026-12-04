// TSUP-01..05 (T1-01): the NON-PRODUCTION test-support API. 404 unless APP_ENV is test or staging AND the
// X-Test-Support-Secret header equals TEST_SUPPORT_SECRET (constant-time). Never in production, never with a missing,
// short or wrong secret; only @example.test addresses; fixtures are namespaced and resettable; access is audited.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { POST as createFixture } from "../../apps/web/src/app/api/test-support/fixtures/route";
import { POST as resetFixtures } from "../../apps/web/src/app/api/test-support/fixtures/reset/route";
import { GET as latestEmail } from "../../apps/web/src/app/api/test-support/outbox/latest/route";
import { GET as latestOtp } from "../../apps/web/src/app/api/test-support/otp/latest/route";
import { POST as staffTotp } from "../../apps/web/src/app/api/test-support/staff-totp/route";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { parseEnv, resetEnvCache } from "../../apps/web/src/env";
import { resetNamespace, testSupportAllowed } from "../../apps/web/src/server/services/test-support";
import { driverByName } from "../../apps/web/src/server/storage";
import { Jar, authCall, call, db, json, signIn, totpFromUri, uniqueEmail } from "./_helpers";

const SECRET = "test-support-secret-for-api-tests-only-0123456789";
const H = (secret: string | null = SECRET): Record<string, string> => (secret === null ? {} : { "x-test-support-secret": secret });
const ns = () => `ns-${crypto.randomUUID().slice(0, 8)}`;
const PASSWORD = "Fixture-Horse-42!";

let previous: string | undefined;
beforeAll(() => {
  previous = process.env.TEST_SUPPORT_SECRET;
  process.env.TEST_SUPPORT_SECRET = SECRET;
  resetEnvCache();
});
afterEach(() => resetEnvCache());
afterAll(async () => {
  if (previous === undefined) delete process.env.TEST_SUPPORT_SECRET;
  else process.env.TEST_SUPPORT_SECRET = previous;
  resetEnvCache();
  await db.$disconnect();
});

describe("guard: 404 everywhere except test/staging with the right secret", () => {
  it("every endpoint answers 404 (never 401/403) without, or with a wrong, secret", async () => {
    const calls = (headers: Record<string, string>) => [
      call(latestEmail, "/api/test-support/outbox/latest?email=a@example.test", { headers }),
      call(latestOtp, "/api/test-support/otp/latest?email=a@example.test", { headers }),
      call(createFixture, "/api/test-support/fixtures", { headers, body: { fixture: "buyer", namespace: ns(), password: PASSWORD } }),
      call(resetFixtures, "/api/test-support/fixtures/reset", { headers, body: { namespace: ns() } }),
      call(staffTotp, "/api/test-support/staff-totp", { headers, body: { email: "a@example.test" } }),
    ];
    for (const headers of [H(null), H("wrong"), H(`${SECRET}x`), H(SECRET.slice(0, -1)), H("")]) {
      for (const r of await Promise.all(calls(headers))) {
        expect(r.status).toBe(404);
        expect((await json(r)).error.code).toBe("NOT_FOUND");
      }
    }
  });

  it("the guard itself: production, development, a Vercel production deployment and short secrets are refused", () => {
    const h = new Headers({ "x-test-support-secret": SECRET });
    expect(testSupportAllowed(h, { APP_ENV: "test", TEST_SUPPORT_SECRET: SECRET }, undefined)).toBe(true);
    expect(testSupportAllowed(h, { APP_ENV: "staging", TEST_SUPPORT_SECRET: SECRET }, "preview")).toBe(true);
    expect(testSupportAllowed(h, { APP_ENV: "production", TEST_SUPPORT_SECRET: SECRET }, undefined)).toBe(false);
    expect(testSupportAllowed(h, { APP_ENV: "development", TEST_SUPPORT_SECRET: SECRET }, undefined)).toBe(false);
    expect(testSupportAllowed(h, { APP_ENV: "staging", TEST_SUPPORT_SECRET: SECRET }, "production")).toBe(false);
    expect(testSupportAllowed(h, { APP_ENV: "test", TEST_SUPPORT_SECRET: undefined }, undefined)).toBe(false);
    const short = "short-secret";
    expect(testSupportAllowed(new Headers({ "x-test-support-secret": short }), { APP_ENV: "test", TEST_SUPPORT_SECRET: short }, undefined)).toBe(false);
    // The environment refuses to start production with the variable set at all.
    expect(() => parseEnv({ APP_ENV: "production", VERCEL_ENV: "production", TEST_SUPPORT_SECRET: SECRET })).toThrow(/TEST_SUPPORT_SECRET/);
  });
});

describe("TSUP-03 / TSUP-04 fixtures", () => {
  it("creates every fixture kind under a namespace, 409 on repeat, 422 on bad input; reset deletes only the namespace", async () => {
    const n = ns();
    const mk = (body: Record<string, unknown>) => call(createFixture, "/x", { headers: H(), body: { namespace: n, password: PASSWORD, ...body } });
    const buyer = await mk({ fixture: "buyer" });
    expect(buyer.status).toBe(201);
    const b = await json(buyer);
    // M6 (T6-03 contract): every user also carries its display name and company public id.
    expect(b.users).toEqual([{ id: expect.any(String), email: `buyer-owner.${n}@example.test`, role: "owner", name: expect.any(String), companyId: b.companies[0].id }]);
    expect(b.companies[0]).toMatchObject({ kind: "buyer", id: expect.stringMatching(/^BUY-/) });
    expect(JSON.stringify(b)).not.toContain(PASSWORD);

    const team = await json(await mk({ fixture: "supplier_team" }));
    expect(team.users.map((u: { role: string }) => u.role)).toEqual(["owner", "manager", "sales", "logistics", "finance", "viewer"]);
    expect(team.companies[0]).toMatchObject({ kind: "supplier", verificationLevel: "verified" });
    const owner = await json(await mk({ fixture: "supplier_owner" }));
    expect(owner.companies[0].verificationLevel).toBe("unverified");
    const verified = await json(await mk({ fixture: "supplier_verified" }));
    expect(verified.companies[0].verificationLevel).toBe("verified");
    const staff = await json(await mk({ fixture: "staff", staffRoles: ["super_admin", "verification"] }));
    expect(staff.users.map((u: { role: string }) => u.role)).toEqual(["super_admin", "verification"]);

    const again = await mk({ fixture: "buyer" });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("already_exists");
    expect((await mk({ fixture: "staff" })).status).toBe(422);
    expect((await mk({ fixture: "pirate" })).status).toBe(422);
    expect((await call(createFixture, "/x", { headers: H(), body: { fixture: "buyer", namespace: "BAD NS", password: PASSWORD } })).status).toBe(422);

    // The fixture users sign in with the chosen password.
    expect((await signIn(b.users[0].email, PASSWORD)).res.status).toBe(200);
    const outside = await db.user.create({ data: { id: crypto.randomUUID(), email: uniqueEmail("outside"), name: "Outside" } });

    const reset = await call(resetFixtures, "/x", { headers: H(), body: { namespace: n } });
    expect(reset.status).toBe(200);
    const r = await json(reset);
    expect(r.namespace).toBe(n);
    // Contract (T6-03): `deleted` counts per table, snake_case table names.
    expect(r.deleted.users).toBe(1 + 6 + 1 + 1 + 2);
    expect(r.deleted.supplier_companies).toBe(3);
    expect(r.deleted.buyer_companies).toBe(1);
    expect(await db.user.count({ where: { email: { endsWith: `.${n}@example.test` } } })).toBe(0);
    expect(await db.user.count({ where: { id: outside.id } })).toBe(1);
    // Audit rows are append-only and kept.
    expect(await db.auditLog.count({ where: { action: "test_support.fixture_created", metadata: { path: ["namespace"], equals: n } } })).toBe(5);
    expect(await db.auditLog.count({ where: { action: "test_support.fixtures_reset" } })).toBeGreaterThan(0);
    const empty = await json(await call(resetFixtures, "/x", { headers: H(), body: { namespace: n } }));
    expect(empty.deleted.users).toBe(0);
  });

  it("security M-4: namespace 'admin' is refused (422) and, called directly, matches no seed account", async () => {
    const plain = await db.user.create({ data: { id: crypto.randomUUID(), email: uniqueEmail("seed-like"), name: "Seed-like" } });
    expect((await call(resetFixtures, "/x", { headers: H(), body: { namespace: "admin" } })).status).toBe(422);
    const direct = await resetNamespace("admin", { ip: null, userAgent: null });
    expect(direct.deleted).toEqual({});
    // A user whose address merely ends with ".admin@example.test" is not a fixture and is never touched.
    const lookalike = await db.user.create({ data: { id: crypto.randomUUID(), email: `${crypto.randomUUID().slice(0, 6)}.admin@example.test`, name: "Look-alike" } });
    await resetNamespace("admin", { ip: null, userAgent: null });
    expect(await db.user.count({ where: { id: lookalike.id } })).toBe(1);
    expect(await db.user.count({ where: { id: plain.id } })).toBe(1);
  });

  it("security L-6b: reset removes the stored objects of the namespace's uploads after the commit", async () => {
    const n = ns();
    const fx = await json(await call(createFixture, "/x", { headers: H(), body: { fixture: "supplier_owner", namespace: n, password: PASSWORD } }));
    const id = crypto.randomUUID();
    const ref = { id, storageKey: `private/verification_document/${id}.pdf`, access: "private" as const };
    await db.fileObject.create({
      data: { id, storageKey: ref.storageKey, driver: "local", visibility: "private", mime: "application/pdf", sizeBytes: 4, sha256: "0".repeat(64), purpose: "verification_document", status: "ready", ownerId: fx.users[0].id },
    });
    const local = driverByName("local");
    await local.overwrite(ref, new Uint8Array([37, 80, 68, 70]), "application/pdf");
    expect(await local.read(ref)).not.toBeNull();
    const r = await json(await call(resetFixtures, "/x", { headers: H(), body: { namespace: n } }));
    expect(r.deleted.file_objects).toBe(1);
    expect(await local.read(ref)).toBeNull();
  });
});

describe("TSUP-01 / TSUP-02 outbox and codes", () => {
  it("returns the newest email and the sign-up code for an example.test address only", async () => {
    // Security M-4: only fixture-shaped addresses (`<role>.ns-…@example.test`) are served.
    const email = `buyer-owner.${ns()}@example.test`;
    const jar = new Jar();
    const up = await authCall("/sign-up/email", {
      jar,
      body: { name: "Fictional Buyer", email, password: "Correct-Horse-42!", accountType: "buyer", country: "DE", acceptTerms: true },
    });
    expect(up.status).toBe(200);

    const mail = await call(latestEmail, `/x?email=${encodeURIComponent(email)}&template=email-otp`, { headers: H() });
    expect(mail.status).toBe(200);
    const m = await json(mail);
    expect(m).toMatchObject({ to: email, template: "verification_otp", status: "queued" });
    const code = await call(latestOtp, `/x?email=${encodeURIComponent(email)}`, { headers: H() });
    expect(code.status).toBe(200);
    const c = await json(code);
    expect(c).toMatchObject({ email, purpose: "email-verification", otp: expect.stringMatching(/^\d{6}$/) });
    expect(m.text).toContain(c.otp);
    const verify = await authCall("/email-otp/verify-email", { jar, body: { email, otp: c.otp } });
    expect(verify.status).toBe(200);

    expect((await call(latestOtp, `/x?email=${encodeURIComponent(email)}&purpose=sign-in`, { headers: H() })).status).toBe(404);
    expect((await call(latestEmail, "/x?email=someone@tenzen.shop", { headers: H() })).status).toBe(422);
    expect((await call(latestEmail, `/x?email=${encodeURIComponent(`nobody.${ns()}@example.test`)}`, { headers: H() })).status).toBe(404);
    // A real outbox row of a non-fixture (seed-shaped) address is never served.
    const seedShaped = uniqueEmail("tsup-seed");
    expect((await authCall("/sign-up/email", { jar: new Jar(), body: { name: "Fictional Buyer", email: seedShaped, password: "Correct-Horse-42!", accountType: "buyer", country: "DE", acceptTerms: true } })).status).toBe(200);
    expect((await call(latestEmail, `/x?email=${encodeURIComponent(seedShaped)}`, { headers: H() })).status).toBe(404);
    expect((await call(latestOtp, `/x?email=${encodeURIComponent(seedShaped)}`, { headers: H() })).status).toBe(404);
    expect((await call(latestEmail, `/x?email=${encodeURIComponent(email)}&since=2999-01-01T00:00:00.000Z`, { headers: H() })).status).toBe(404);
    expect(await db.auditLog.count({ where: { action: "test_support.otp_read", metadata: { path: ["email"], equals: email } } })).toBe(1);
  });
});

describe("TSUP-05 staff TOTP", () => {
  it("enrols a fixture staff user so a remote run can complete AUTH-10; non-staff and non-fixture addresses are 404", async () => {
    const n = ns();
    const fx = await json(await call(createFixture, "/x", { headers: H(), body: { fixture: "staff", namespace: n, password: PASSWORD, staffRoles: ["moderator"] } }));
    const email = fx.users[0].email as string;
    const r = await call(staffTotp, "/x", { headers: H(), body: { email } });
    expect(r.status).toBe(200);
    const t = await json(r);
    expect(t.userId).toBe(fx.users[0].id);
    expect(t.secret).toMatch(/^[A-Z2-7]+=*$/);
    expect(t.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    expect(t.backupCodes).toHaveLength(10);

    const si = await signIn(email, PASSWORD);
    expect(si.body.twoFactorRedirect).toBe(true);
    const v = await authCall("/two-factor/verify-totp", { jar: si.jar, body: { code: totpFromUri(t.otpauthUri) } });
    expect(v.status).toBe(200);
    const me = await json(await call(getMe, "/api/v1/me", { jar: si.jar }));
    expect(me.staff).toMatchObject({ roles: ["moderator"], twoFactorVerifiedThisSession: true });

    const buyer = await json(await call(createFixture, "/x", { headers: H(), body: { fixture: "buyer", namespace: n, password: PASSWORD } }));
    expect((await call(staffTotp, "/x", { headers: H(), body: { email: buyer.users[0].email } })).status).toBe(404);
    expect((await call(staffTotp, "/x", { headers: H(), body: { email: "admin@tenzen.shop" } })).status).toBe(422);
    // Security M-4: a seeded staff account (example.test, not fixture-shaped) is never re-enrolled.
    const plainStaff = await db.user.create({ data: { id: crypto.randomUUID(), email: uniqueEmail("plain-staff"), name: "Plain staff", staffRoles: { create: { id: crypto.randomUUID(), role: "super_admin" } } } });
    expect((await call(staffTotp, "/x", { headers: H(), body: { email: plainStaff.email } })).status).toBe(404);
    expect(await db.auditLog.count({ where: { action: "test_support.totp_enrolled", entityId: t.userId } })).toBe(1);
    await call(resetFixtures, "/x", { headers: H(), body: { namespace: n } });
  });
});
