// M1 review round 3 (docs/reviews/M1/reviewer.md NF-8). Real handlers, real Better Auth sessions and a real
// PostgreSQL database; fictional @example.test data only. Covers the allowed caller, a denied role and a cross-tenant
// (IDOR) negative.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as saveStep, POST as startOnboarding } from "../../apps/web/src/app/api/v1/onboarding/supplier/route";
import { POST as completeOnboarding } from "../../apps/web/src/app/api/v1/onboarding/supplier/complete/route";
import { PUT as setLevel } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/verification-level/route";
import { call, createUser, db, json, signIn, uniqueEmail, type Json } from "./_helpers";
import { makeCategory, memberOf } from "./_supplier";
import { approveVerifiedSet, factoryPhotos } from "./_verification";
import { staff } from "./_products";

afterAll(async () => db.$disconnect());

let sa: Awaited<ReturnType<typeof staff>>;
let mainCategoryId: string;

beforeAll(async () => {
  sa = await staff("super_admin");
  mainCategoryId = (await makeCategory()).id;
});

const ONB = "/api/v1/onboarding/supplier";
const latestCase = (supplierId: string) =>
  db.verificationCase.findFirstOrThrow({ where: { supplierId }, orderBy: { createdAt: "desc" } });

const basics = (legalName: string) => ({
  companyType: "manufacturer",
  legalName,
  address: { division: "Khulna", district: "Khulna", postcode: "9100" },
  contactPerson: { name: "Karim Test", phone: "+8801712345678", email: "karim.round3@example.test" },
  mainCategoryIds: [mainCategoryId],
  mainProducts: ["jute bags"],
  exportMarkets: ["EU"],
});

const bankAccount = {
  accountName: "Round Three Jute Ltd",
  accountNumber: "9876543210456",
  bankName: "Fictional Bank PLC",
  branchName: "Khulna",
  swiftCode: "FICTBDDH",
};

/** A supplier verified by ASUP-05 after SONB-01, before finishing registration. */
async function verifiedMidRegistration(tag: string) {
  const u = await createUser({ email: uniqueEmail(tag) });
  const { jar } = await signIn(u.email);
  const legalName = `Round Three Jute ${randomUUID().slice(0, 6)} Ltd (fictional)`;
  const started = await call(startOnboarding, ONB, { jar, body: basics(legalName) });
  expect(started.status).toBe(201);
  const body = await json(started);
  const company = await db.supplierCompany.findUniqueOrThrow({ where: { publicId: body.company.id } });
  await approveVerifiedSet(company.id);
  const lvl = await call(setLevel, `/api/v1/admin/suppliers/${company.publicId}/verification-level`, {
    method: "PUT",
    jar: sa.jar,
    params: { supplierId: company.publicId },
    body: { level: "verified", reason: "Documents checked offline (fictional)" },
  });
  expect(lvl.status).toBe(200);
  return { owner: { ...u, jar }, company: await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } }), legalName };
}

describe("NF-8: SONB-03 while a re-review opened by the company step is in review", () => {
  it("company step holds the legal name (heldForReview); legal_bank refuses only real legal changes, saves bank + progress; registration completes", async () => {
    const { owner, company, legalName } = await verifiedMidRegistration("nf8-owner");

    // Company step with a new legal name: held for re-review, reported in heldForReview, live value kept.
    const renamed = await call(saveStep, ONB, {
      method: "PATCH",
      jar: owner.jar,
      body: { step: "company", version: company.version, data: basics(`${legalName} Renamed`) },
    });
    expect(renamed.status, JSON.stringify(await renamed.clone().json())).toBe(200);
    const afterCompany = await json(renamed);
    expect(afterCompany.heldForReview).toEqual(["legalName"]);
    expect(afterCompany.company.legalName).toBe(legalName);
    expect((await latestCase(company.id)).status).toBe("in_review");
    let version = afterCompany.company.version as number;

    // An actual legal change while the case is in review: 409 locked, naming the changed fields; nothing saved.
    const changed = await call(saveStep, ONB, {
      method: "PATCH",
      jar: owner.jar,
      body: { step: "legal_bank", version, data: { legal: { registrationNumber: "C-888001" }, bankAccount } },
    });
    expect(changed.status).toBe(409);
    expect((await json(changed)).error.details).toMatchObject({ reason: "locked", fields: ["legal.registrationNumber"] });
    expect(await db.supplierBankAccount.count({ where: { supplierId: company.id } })).toBe(0);

    // A Manager can't save the step (supplier.company.legal.manage).
    const manager = await memberOf(company.id, "manager", "nf8-mgr");
    expect(
      (await call(saveStep, ONB, { method: "PATCH", jar: manager.jar, body: { step: "legal_bank", version, data: { legal: {}, bankAccount } } }))
        .status,
    ).toBe(403);

    // Unchanged legal values with bank details: 200, the bank and the step's progress save, nothing held.
    const saved = await call(saveStep, ONB, {
      method: "PATCH",
      jar: owner.jar,
      body: { step: "legal_bank", version, data: { legal: {}, bankAccount } },
    });
    expect(saved.status, JSON.stringify(await saved.clone().json())).toBe(200);
    const afterLegal = await json(saved);
    expect(afterLegal.heldForReview).toEqual([]);
    expect(afterLegal.completedSteps).toEqual(["company", "legal_bank"]);
    expect(afterLegal.bankAccount).toMatchObject({ last4: "0456" });
    version = afterLegal.company.version as number;
    // The re-review stays open with only the legal name pending.
    const vcase = await latestCase(company.id);
    expect(vcase.status).toBe("in_review");
    expect(Object.keys(vcase.pendingChanges as Json)).toEqual(["legalName"]);
    expect(
      await db.auditLog.count({ where: { entityPublicId: company.publicId, action: "supplier_bank_account.updated" } }),
    ).toBe(1);

    // FF_PRODUCT_LIFECYCLE_EXT on (approved B-39, D-31): registration needs 4 factory photos (WF-033).
    await factoryPhotos(company.id, owner.id);
    const done = await call(completeOnboarding, `${ONB}/complete`, {
      method: "POST",
      jar: owner.jar,
      body: { acceptSupplierAgreement: true, acceptProhibitedItemsPolicy: true, acceptDataProcessing: true },
    });
    expect(done.status, JSON.stringify(await done.clone().json())).toBe(200);
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).onboardingCompletedAt).not.toBeNull();
    expect(version).toBeGreaterThan(company.version);
  });

  it("IDOR: another supplier's owner saving legal_bank changes only their own company", async () => {
    const a = await verifiedMidRegistration("nf8-a");
    const b = await verifiedMidRegistration("nf8-b");
    const before = await db.supplierCompany.findUniqueOrThrow({ where: { id: a.company.id } });
    const res = await call(saveStep, ONB, {
      method: "PATCH",
      jar: b.owner.jar,
      body: { step: "legal_bank", version: b.company.version, data: { legal: {}, bankAccount } },
    });
    expect(res.status).toBe(200);
    expect((await json(res)).company.id).toBe(b.company.publicId);
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: a.company.id } })).version).toBe(before.version);
    expect(await db.supplierBankAccount.count({ where: { supplierId: a.company.id } })).toBe(0);
  });
});
