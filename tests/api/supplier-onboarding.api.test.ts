// SONB-01..04: supplier registration (WF-031..033). Real handlers, real Better Auth, real PostgreSQL.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GET as getOnboarding,
  PATCH as saveStep,
  POST as startOnboarding,
} from "../../apps/web/src/app/api/v1/onboarding/supplier/route";
import { POST as completeOnboarding } from "../../apps/web/src/app/api/v1/onboarding/supplier/complete/route";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { call, createBuyer, createUser, db, json, signIn, uniqueEmail } from "./_helpers";
import { makeCategory, makeSupplierCompany, memberOf } from "./_supplier";
import { makeDoc, withFlag } from "./_verification";

afterAll(async () => db.$disconnect());

const PATH = "/api/v1/onboarding/supplier";
let categoryId: string;
beforeAll(async () => {
  categoryId = (await makeCategory()).id;
});

const basics = (over: Record<string, unknown> = {}) => ({
  companyType: "manufacturer",
  legalName: `Rupsha Test Jute ${randomUUID().slice(0, 6)} Ltd (fictional)`,
  brandName: "Rupsha Test",
  address: { division: "Khulna", district: "Khulna", postcode: "9100" },
  contactPerson: { name: "Karim Test", phone: "+8801712345678", email: "Karim.Test@example.test" },
  mainCategoryIds: [categoryId],
  mainProducts: ["jute bags"],
  exportMarkets: ["EU"],
  ...over,
});

async function freshOwner(tag = "onb") {
  const u = await createUser({ email: uniqueEmail(tag) });
  const { jar } = await signIn(u.email);
  return { ...u, jar };
}

async function started(tag = "onb") {
  const o = await freshOwner(tag);
  const res = await call(startOnboarding, PATH, { jar: o.jar, body: basics() });
  expect(res.status).toBe(201);
  return { ...o, body: await json(res) };
}

const legalBank = (version: number) => ({
  step: "legal_bank",
  version,
  data: {
    legal: {
      registrationNumber: "C-123456",
      tradeLicense: { number: "TRAD/DNCC/1234/2026", issuingAuthority: "DNCC", expiresAt: "2027-06-30" },
      tinBin: "123456789012",
    },
    bankAccount: {
      accountName: "Rupsha Test Jute Ltd",
      accountNumber: "1234567890123",
      bankName: "Fictional Bank PLC",
      branchName: "Khulna",
      swiftCode: "FICTBDDH",
    },
  },
});

describe("SONB-01 start supplier registration", () => {
  it("creates company (pending, v1), owner membership and a not_started case with audit rows; second call 409", async () => {
    const o = await freshOwner();
    const res = await call(startOnboarding, PATH, { jar: o.jar, body: basics() });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.company).toMatchObject({
      status: "pending",
      version: 1,
      verificationLevel: "unverified",
      companyType: "manufacturer",
      address: { division: "Khulna", district: "Khulna", postcode: "9100" },
      contactPerson: { name: "Karim Test", email: "karim.test@example.test" },
      mainCategoryIds: [categoryId],
      lockedFields: [],
      onboarding: { completedSteps: ["company"], completedAt: null },
    });
    expect(body.company.id).toMatch(/^SUP-\d{4,}$/);
    expect(body).toMatchObject({ completedSteps: ["company"], nextStep: "legal_bank", bankAccount: null, warnings: [] });

    const company = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: body.company.id } });
    expect(await db.membership.findFirstOrThrow({ where: { userId: o.id, companyKind: "supplier" } })).toMatchObject({
      role: "owner",
      supplierCompanyId: company.id,
    });
    expect(await db.verificationCase.findFirstOrThrow({ where: { supplierId: company.id } })).toMatchObject({ status: "not_started" });
    const actions = (await db.auditLog.findMany({ where: { actorId: o.id } })).map((a) => a.action).sort();
    expect(actions).toEqual(expect.arrayContaining(["membership.created", "supplier_company.created", "verification_case.created"]));
    expect((await json(await call(getMe, "/api/v1/me", { jar: o.jar }))).activeWorkspace).toBe(`supplier:${body.company.id}`);

    const again = await call(startOnboarding, PATH, { jar: o.jar, body: basics() });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("already_exists");
  });

  it("allows a duplicate legal name with a warning (BR-ACC-08)", async () => {
    const name = `Duplicate Name ${randomUUID().slice(0, 6)} Ltd`;
    const a = await freshOwner("dup1");
    expect((await call(startOnboarding, PATH, { jar: a.jar, body: basics({ legalName: name }) })).status).toBe(201);
    const b = await freshOwner("dup2");
    const res = await call(startOnboarding, PATH, { jar: b.jar, body: basics({ legalName: name }) });
    expect(res.status).toBe(201);
    expect((await json(res)).warnings[0].code).toBe("duplicate_legal_name");
  });

  it("concurrent registrations with the same brand name all succeed with distinct slugs (no false 409)", async () => {
    // Regression (verify M1 at 3e95b88): two owners registering the same brand at once both picked the free slug; the
    // loser hit the unique index and was told "You already belong to a supplier company".
    const brand = `Race Brand ${randomUUID().slice(0, 6)}`;
    const owners = await Promise.all(["race1", "race2", "race3", "race4"].map((t) => freshOwner(t)));
    const results = await Promise.all(
      owners.map((o) => call(startOnboarding, PATH, { jar: o.jar, body: basics({ brandName: brand }) })),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    const ids = await Promise.all(results.map(async (r) => (await json(r)).company.id as string));
    const slugs = (await db.supplierCompany.findMany({ where: { publicId: { in: ids } }, select: { slug: true } })).map(
      (c) => c.slug,
    );
    expect(new Set(slugs).size).toBe(4);
  });

  it("401 without a session, 403 with an unverified email, 422 on invalid input or unknown category", async () => {
    expect((await call(startOnboarding, PATH, { body: basics() })).status).toBe(401);
    const o = await freshOwner("unv");
    await db.user.update({ where: { id: o.id }, data: { emailVerified: false } });
    const unverified = await call(startOnboarding, PATH, { jar: o.jar, body: basics() });
    expect(unverified.status).toBe(403);
    expect((await json(unverified)).error.details.reason).toBe("email_not_verified");

    const v = await freshOwner("bad");
    const bad = await call(startOnboarding, PATH, { jar: v.jar, body: basics({ mainCategoryIds: [], legalName: "x" }) });
    expect(bad.status).toBe(422);
    const paths = (await json(bad)).error.details.issues.map((i: { path: string }) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["mainCategoryIds", "legalName"]));
    const unknown = await call(startOnboarding, PATH, { jar: v.jar, body: basics({ mainCategoryIds: [randomUUID()] }) });
    expect(unknown.status).toBe(422);
    const tooMany = await call(startOnboarding, PATH, {
      jar: v.jar,
      body: basics({ mainCategoryIds: Array.from({ length: 6 }, () => randomUUID()) }),
    });
    expect(tooMany.status).toBe(422); // BR-ACC-08: main categories ≤ 5
    expect(await db.membership.count({ where: { userId: v.id } })).toBe(0);
  });
});

describe("SONB-02 / SONB-03 save registration progress", () => {
  it("returns saved progress for the owner; other roles 403; no session 401", async () => {
    const o = await started("get");
    const res = await call(getOnboarding, PATH, { jar: o.jar });
    expect(res.status).toBe(200);
    expect((await json(res)).company.id).toBe(o.body.company.id);
    expect((await call(getOnboarding, PATH)).status).toBe(401);
    const company = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: o.body.company.id } });
    const manager = await memberOf(company.id, "manager");
    expect((await call(getOnboarding, PATH, { jar: manager.jar })).status).toBe(403);
    const buyer = await createBuyer("onbbuyer");
    expect((await call(getOnboarding, PATH, { jar: buyer.jar })).status).toBe(403);
  });

  it("saves legal + bank (encrypted, last4 only), audits both, and bumps the version", async () => {
    const o = await started("legal");
    const res = await call(saveStep, PATH, { method: "PATCH", jar: o.jar, body: legalBank(1) });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.company.version).toBe(2);
    expect(body.completedSteps).toEqual(["company", "legal_bank"]);
    expect(body.nextStep).toBe("factory_team");
    expect(body.company.legal).toMatchObject({
      registrationNumber: "C-123456",
      tradeLicense: { number: "TRAD/DNCC/1234/2026", issuingAuthority: "DNCC", expiresAt: "2027-06-30" },
      tinBin: "123456789012",
    });
    expect(body.bankAccount).toMatchObject({ last4: "0123", bankName: "Fictional Bank PLC", accountName: "Rupsha Test Jute Ltd", swiftCode: "FICTBDDH" });
    expect(JSON.stringify(body)).not.toContain("1234567890123");
    const company = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: body.company.id } });
    const bank = await db.supplierBankAccount.findFirstOrThrow({ where: { supplierId: company.id, deletedAt: null } });
    expect(Buffer.from(bank.accountNumberEnc).toString("utf8")).not.toContain("1234567890123");
    const docs = await db.document.findMany({ where: { ownerId: company.id, kind: { in: ["trade_license", "tin_bin"] } } });
    expect(docs.map((d) => d.status)).toEqual(["not_uploaded", "not_uploaded"]);
    const actions = (await db.auditLog.findMany({ where: { actorId: o.id } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["supplier_company.onboarding_step_saved", "supplier_bank_account.updated"]));
    const bankAudit = await db.auditLog.findFirstOrThrow({ where: { actorId: o.id, action: "supplier_bank_account.updated" } });
    expect(JSON.stringify(bankAudit)).not.toContain("1234567890123");
  });

  it("409 stale_version with currentVersion (ADR-005); 422 out-of-order step and invalid body", async () => {
    const o = await started("stale");
    expect((await call(saveStep, PATH, { method: "PATCH", jar: o.jar, body: legalBank(1) })).status).toBe(200);
    const stale = await call(saveStep, PATH, { method: "PATCH", jar: o.jar, body: legalBank(1) });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 2 });

    const fresh = await started("order");
    const skip = await call(saveStep, PATH, {
      method: "PATCH",
      jar: fresh.jar,
      body: { step: "factory_team", version: 1, data: { factory: { productionLines: 4 } } },
    });
    // Only "company" is saved, so factory_team (step 3) is out of order.
    expect(skip.status).toBe(422);
    expect((await json(skip)).error.details.issues[0].code).toBe("step_out_of_order");
  });

  it("422 on an invalid body (unknown step, missing version)", async () => {
    const o = await started("ooo");
    const bad = await call(saveStep, PATH, { method: "PATCH", jar: o.jar, body: { step: "nope", version: 1, data: {} } });
    expect(bad.status).toBe(422);
    const noVersion = await call(saveStep, PATH, { method: "PATCH", jar: o.jar, body: { step: "factory_team", data: { factory: {} } } });
    expect(noVersion.status).toBe(422);
  });

  it("is refused after registration completed (409 invalid_state_transition) and for non-owners (403)", async () => {
    const { company } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    const done = await call(saveStep, PATH, { method: "PATCH", jar: owner.jar, body: legalBank(1) });
    expect(done.status).toBe(409);
    expect((await json(done)).error.details.reason).toBe("invalid_state_transition");
    const sales = await memberOf(company.id, "sales");
    expect((await call(saveStep, PATH, { method: "PATCH", jar: sales.jar, body: legalBank(1) })).status).toBe(403);
  });

  it("never touches another tenant's company (the caller's membership is the only target)", async () => {
    const a = await started("tenanta");
    const b = await started("tenantb");
    const res = await call(saveStep, PATH, { method: "PATCH", jar: b.jar, body: legalBank(1) });
    expect(res.status).toBe(200);
    expect((await json(res)).company.id).toBe(b.body.company.id);
    const aRow = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: a.body.company.id } });
    expect(aRow.version).toBe(1);
    expect(aRow.registrationNo).toBeNull();
  });
});

/** One factory_evidence document whose file is an image (`photo`) or a PDF (lease). */
async function factoryDoc(companyId: string, ownerUserId: string, photo: boolean, status = "pending_review") {
  const d = await makeDoc(companyId, "factory_evidence", { status, ownerUserId });
  if (photo) await db.fileObject.update({ where: { id: d.fileObjectId! }, data: { mime: "image/jpeg" } });
  return d;
}

describe("SONB-04 complete registration", () => {
  const terms = { acceptSupplierAgreement: true, acceptProhibitedItemsPolicy: true, acceptDataProcessing: true };

  it("needs company + legal_bank (422), all three consents (422); then records consents; again 409", async () => {
    const o = await freshOwner("cmp");
    expect((await call(startOnboarding, PATH, { jar: o.jar, body: basics() })).status).toBe(201);
    const early = await call(completeOnboarding, `${PATH}/complete`, { jar: o.jar, body: terms });
    expect(early.status).toBe(422);
    expect((await call(saveStep, PATH, { method: "PATCH", jar: o.jar, body: legalBank(1) })).status).toBe(200);
    const noTerms = await call(completeOnboarding, `${PATH}/complete`, { jar: o.jar, body: { ...terms, acceptDataProcessing: false } });
    expect(noTerms.status).toBe(422);
    // FF_PRODUCT_LIFECYCLE_EXT on (approved B-39, D-31): registration needs 4 factory photos (covered in detail below).
    const own = await db.supplierCompany.findFirstOrThrow({ where: { memberships: { some: { userId: o.id } } } });
    for (let i = 0; i < 4; i++) await factoryDoc(own.id, o.id, true);

    const res = await call(completeOnboarding, `${PATH}/complete`, { jar: o.jar, body: terms });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.nextStep).toBeNull();
    expect(body.company.onboarding.completedAt).not.toBeNull();
    const company = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: body.company.id } });
    const consents = await db.supplierConsent.findMany({ where: { supplierId: company.id } });
    expect(consents.map((c) => c.kind).sort()).toEqual(["data_processing", "prohibited_items", "supplier_agreement"]);
    expect(consents.every((c) => c.acceptedById === o.id && c.policyVersion.length > 0)).toBe(true);
    expect(await db.auditLog.count({ where: { actorId: o.id, action: "supplier_company.onboarding_completed" } })).toBe(1);

    const again = await call(completeOnboarding, `${PATH}/complete`, { jar: o.jar, body: terms });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("invalid_state_transition");
  });

  it("401 without a session; 403 for a non-owner member", async () => {
    expect((await call(completeOnboarding, `${PATH}/complete`, { body: terms })).status).toBe(401);
    const { company } = await makeSupplierCompany({ onboardingCompletedAt: null });
    const viewer = await memberOf(company.id, "viewer");
    expect((await call(completeOnboarding, `${PATH}/complete`, { jar: viewer.jar, body: terms })).status).toBe(403);
  });
});

describe("SONB-04 factory photo minimum (FF_PRODUCT_LIFECYCLE_EXT, B-39, WF-033)", () => {
  const terms = { acceptSupplierAgreement: true, acceptProhibitedItemsPolicy: true, acceptDataProcessing: true };

  it("needs 4 photos (a lease PDF or a rejected photo does not count); SONB-01 reports minimum and count", async () => {
    await withFlag("FF_PRODUCT_LIFECYCLE_EXT", true, async () => {
      const o = await freshOwner("photos");
      const started = await call(startOnboarding, PATH, { jar: o.jar, body: basics() });
      expect(started.status).toBe(201);
      expect((await json(started)).factoryPhotos).toEqual({ minimum: 4, uploaded: 0 });
      expect((await call(saveStep, PATH, { method: "PATCH", jar: o.jar, body: legalBank(1) })).status).toBe(200);
      const company = await db.supplierCompany.findFirstOrThrow({ where: { memberships: { some: { userId: o.id } } } });
      for (let i = 0; i < 3; i++) await factoryDoc(company.id, o.id, true);
      await factoryDoc(company.id, o.id, false); // lease PDF
      await factoryDoc(company.id, o.id, true, "rejected");

      const short = await call(completeOnboarding, `${PATH}/complete`, { jar: o.jar, body: terms });
      expect(short.status).toBe(422);
      const err = (await json(short)).error;
      expect(err.details.issues ?? err.details.fields).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: "documents.factory_evidence", code: "factory_photos_minimum" })]),
      );
      expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).onboardingCompletedAt).toBeNull();
      expect(await db.supplierConsent.count({ where: { supplierId: company.id } })).toBe(0);
      expect((await json(await call(getOnboarding, PATH, { jar: o.jar }))).factoryPhotos).toEqual({ minimum: 4, uploaded: 3 });

      await factoryDoc(company.id, o.id, true);
      const ok = await call(completeOnboarding, `${PATH}/complete`, { jar: o.jar, body: terms });
      expect(ok.status).toBe(200);
      expect((await json(ok)).factoryPhotos).toEqual({ minimum: 4, uploaded: 4 });
    });
  });

  it("off: no minimum (factoryPhotos.minimum 0) and registration completes without photos", async () => {
    await withFlag("FF_PRODUCT_LIFECYCLE_EXT", false, async () => {
      const o = await freshOwner("nophotos");
      expect((await call(startOnboarding, PATH, { jar: o.jar, body: basics() })).status).toBe(201);
      expect((await call(saveStep, PATH, { method: "PATCH", jar: o.jar, body: legalBank(1) })).status).toBe(200);
      const res = await call(completeOnboarding, `${PATH}/complete`, { jar: o.jar, body: terms });
      expect(res.status).toBe(200);
      expect((await json(res)).factoryPhotos).toEqual({ minimum: 0, uploaded: 0 });
    });
  });
});
