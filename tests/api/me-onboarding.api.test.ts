// ME-01, ME-02 (D-13 role-aware workspaces) and ONB-01 (WF-132).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { PUT as putWorkspace } from "../../apps/web/src/app/api/v1/me/active-workspace/route";
import { POST as onboard } from "../../apps/web/src/app/api/v1/onboarding/buyer/route";
import { call, createBuyer, createSupplier, createUser, db, json, signIn, uniqueEmail } from "./_helpers";

afterAll(async () => db.$disconnect());

const onboardingBody = (over: Record<string, unknown> = {}) => ({
  company: { name: "Nordlicht Test Home (fictional)", businessType: "importer", size: "11-50" },
  location: { country: "DE", city: "Hamburg" },
  contact: { contactName: "Emma Test", jobTitle: "Buyer", phone: "+4940123456", email: "Emma.Test@example.test" },
  sourcing: { annualVolumeRange: "50k-250k", targetMarkets: ["DE", "AT"] },
  ...over,
});

describe("ME-01 workspaces match the caller's roles (D-13)", () => {
  it("returns no workspaces before onboarding and 401 without a session", async () => {
    const u = await createUser({ email: uniqueEmail("fresh") });
    const { jar } = await signIn(u.email);
    const me = await json(await call(getMe, "/api/v1/me", { jar }));
    expect(me).toMatchObject({ memberships: [], staff: null, workspaces: [], activeWorkspace: null, impersonation: null });
    expect(me.user).toMatchObject({ id: u.id, email: u.email, locale: "en", currency: "USD", status: "active" });
    expect(me.features.FF_COLLECTIONS).toBe(true); // D-10 flag on outside production
    expect(me.features.FF_AUTH_POLICY).toBe(true); // approved (B-24, D-31): on outside production
    expect(me.features.FF_SAVED_LISTS).toBe(false); // proposed: off
    const anon = await call(getMe, "/api/v1/me");
    expect(anon.status).toBe(401);
  });

  it("lists buyer and supplier workspaces and switches only between them (ME-02)", async () => {
    const s = await createSupplier("dual", "sales");
    const buyerCo = await db.buyerCompany.create({
      data: { id: randomUUID(), name: "Dual Buyer (fictional)", businessType: "brand", country: "US", city: "Austin" },
    });
    await db.membership.create({
      data: { id: randomUUID(), userId: s.id, companyKind: "buyer", buyerCompanyId: buyerCo.id, role: "viewer" },
    });
    const me = await json(await call(getMe, "/api/v1/me", { jar: s.jar }));
    expect(me.workspaces.map((w: { key: string }) => w.key)).toEqual([
      `buyer:${buyerCo.publicId}`,
      `supplier:${s.company.publicId}`,
    ]);
    expect(me.activeWorkspace).toBe(`buyer:${buyerCo.publicId}`);
    expect(me.memberships.find((m: { companyKind: string }) => m.companyKind === "supplier")).toMatchObject({
      companyId: s.company.publicId,
      role: "sales",
      verificationLevel: "verified",
    });

    const sw = await call(putWorkspace, "/api/v1/me/active-workspace", {
      method: "PUT",
      jar: s.jar,
      body: { workspace: `supplier:${s.company.publicId}` },
    });
    expect(sw.status).toBe(200);
    expect((await json(sw)).activeWorkspace).toBe(`supplier:${s.company.publicId}`);
    expect((await json(await call(getMe, "/api/v1/me", { jar: s.jar }))).activeWorkspace).toBe(`supplier:${s.company.publicId}`);
    expect(await db.auditLog.count({ where: { actorId: s.id, action: "session.workspace_switched" } })).toBe(1);

    // Someone else's company or a console the user has no role in: 403.
    const other = await createSupplier("othersup");
    for (const workspace of [`supplier:${other.company.publicId}`, "admin", "support", "nonsense"]) {
      const r = await call(putWorkspace, "/api/v1/me/active-workspace", { method: "PUT", jar: s.jar, body: { workspace } });
      expect(r.status, workspace).toBe(403);
    }
    const invalid = await call(putWorkspace, "/api/v1/me/active-workspace", { method: "PUT", jar: s.jar, body: { workspace: "admin", extra: 1 } });
    expect(invalid.status).toBe(422);
  });
});

describe("ONB-01 buyer onboarding", () => {
  it("creates the company, the Owner membership and audit rows in one go; a second call is 409", async () => {
    const u = await createUser({ email: uniqueEmail("onb") });
    const { jar } = await signIn(u.email);
    const res = await call(onboard, "/api/v1/onboarding/buyer", { jar, body: onboardingBody() });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.company).toMatchObject({
      name: "Nordlicht Test Home (fictional)",
      businessType: "importer",
      country: "DE",
      city: "Hamburg",
      contactName: "Emma Test",
      contactPhone: "+4940123456",
      contactEmail: "emma.test@example.test",
      targetMarkets: ["DE", "AT"],
      sourcingCategoryIds: [],
    });
    expect(body.company.id).toMatch(/^BUY-\d{4,8}$/);
    expect(body.membership).toMatchObject({ companyKind: "buyer", companyId: body.company.id, role: "owner" });
    expect(body.workspace).toMatchObject({ key: `buyer:${body.company.id}`, kind: "buyer", homePath: "/buyer" });

    const company = await db.buyerCompany.findUniqueOrThrow({ where: { publicId: body.company.id } });
    const membership = await db.membership.findFirstOrThrow({ where: { userId: u.id, companyKind: "buyer" } });
    expect(membership).toMatchObject({ role: "owner", buyerCompanyId: company.id });
    const audits = await db.auditLog.findMany({ where: { actorId: u.id, entityType: { in: ["BuyerCompany", "Membership"] } } });
    expect(audits.map((a) => a.action).sort()).toEqual(["buyer_company.created", "membership.created"]);

    const me = await json(await call(getMe, "/api/v1/me", { jar }));
    expect(me.activeWorkspace).toBe(`buyer:${body.company.id}`);

    const again = await call(onboard, "/api/v1/onboarding/buyer", { jar, body: onboardingBody() });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("already_exists");
  });

  it("replays the first response for a repeated Idempotency-Key and rejects reuse with another body", async () => {
    const u = await createUser({ email: uniqueEmail("idem") });
    const { jar } = await signIn(u.email);
    const headers = { "idempotency-key": `onb-${randomUUID()}` };
    const first = await call(onboard, "/api/v1/onboarding/buyer", { jar, headers, body: onboardingBody() });
    expect(first.status).toBe(201);
    const replay = await call(onboard, "/api/v1/onboarding/buyer", { jar, headers, body: onboardingBody() });
    expect(replay.status).toBe(201);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    expect((await json(replay)).company.id).toBe((await json(first)).company.id);
    const reused = await call(onboard, "/api/v1/onboarding/buyer", {
      jar,
      headers,
      body: onboardingBody({ location: { country: "FR", city: "Lyon" } }),
    });
    expect(reused.status).toBe(409);
    expect((await json(reused)).error.details.reason).toBe("idempotency_key_reused");
  });

  it("validates input (422 with field paths) and refuses a staff session that has not passed 2FA", async () => {
    const u = await createUser({ email: uniqueEmail("onbbad") });
    const { jar } = await signIn(u.email);
    const bad = await call(onboard, "/api/v1/onboarding/buyer", {
      jar,
      body: onboardingBody({ contact: { contactName: "", phone: "017", email: "nope" } }),
    });
    expect(bad.status).toBe(422);
    const issues = (await json(bad)).error.details.issues.map((i: { path: string }) => i.path);
    expect(issues).toEqual(expect.arrayContaining(["contact.contactName", "contact.phone", "contact.email"]));
    const unknownCat = await call(onboard, "/api/v1/onboarding/buyer", {
      jar,
      body: onboardingBody({ sourcing: { categoryIds: [randomUUID()] } }),
    });
    expect(unknownCat.status).toBe(422);
    expect(await db.membership.count({ where: { userId: u.id } })).toBe(0);

    // BR-AUTH-01 refuses this session before any onboarding rule; BR-ACC-05 itself (FF_STAFF_NO_COMPANY off / on) is
    // covered in permission-boundaries.api.test.ts.
    const staff = await createUser({ email: uniqueEmail("onbstaff"), staffRoles: ["support"] });
    const s = await signIn(staff.email);
    const refused = await call(onboard, "/api/v1/onboarding/buyer", { jar: s.jar, body: onboardingBody() });
    expect(refused.status).toBe(403);
    expect(await db.membership.count({ where: { userId: staff.id } })).toBe(0);
  });

  it("a buyer cannot onboard a second buyer company", async () => {
    const b = await createBuyer("onbtwice");
    const r = await call(onboard, "/api/v1/onboarding/buyer", { jar: b.jar, body: onboardingBody() });
    expect(r.status).toBe(409);
  });
});
