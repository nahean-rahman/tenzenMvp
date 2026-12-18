// SUP-01..05: supplier company profile, bank account and dashboard (WF-032, WF-035, WF-036).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as getCompany, PATCH as patchCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { GET as getBank, PUT as putBank } from "../../apps/web/src/app/api/v1/supplier/company/bank-account/route";
import { GET as getDashboard } from "../../apps/web/src/app/api/v1/supplier/dashboard/route";
import { TEST_PASSWORD, call, createBuyer, db, json } from "./_helpers";
import { makeSupplierCompany, makeUpload, memberOf } from "./_supplier";
import { withFlag } from "./_verification";

afterAll(async () => db.$disconnect());

const C = "/api/v1/supplier/company";
const BANK = "/api/v1/supplier/company/bank-account";
const DASH = "/api/v1/supplier/dashboard";
const bank = {
  accountName: "Test Supplier Ltd",
  accountNumber: "9876543210987",
  bankName: "Fictional Bank PLC",
  branchName: "Gulshan",
  routingNumber: "123456789",
  // SUP-04 step-up re-authentication (security S-04): the caller's current password.
  currentPassword: TEST_PASSWORD,
};

describe("SUP-01 my supplier company", () => {
  it("every supplier role reads its own company; bank details only for Owner and Finance", async () => {
    const { company } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    expect((await call(putBank, BANK, { method: "PUT", jar: owner.jar, body: bank })).status).toBe(200);
    for (const role of ["manager", "sales", "logistics", "viewer"] as const) {
      const m = await memberOf(company.id, role);
      const res = await call(getCompany, C, { jar: m.jar });
      expect(res.status, role).toBe(200);
      const body = await json(res);
      expect(body).toMatchObject({ id: company.publicId, version: 1, bankAccount: null });
    }
    const finance = await memberOf(company.id, "finance");
    const fin = await json(await call(getCompany, C, { jar: finance.jar }));
    expect(fin.bankAccount).toMatchObject({ last4: "0987", bankName: "Fictional Bank PLC" });
  });

  it("401 without a session; 403 for a user without a supplier membership; other tenants are invisible", async () => {
    expect((await call(getCompany, C)).status).toBe(401);
    const buyer = await createBuyer("supbuyer");
    expect((await call(getCompany, C, { jar: buyer.jar })).status).toBe(403);
    const a = await makeSupplierCompany();
    const b = await makeSupplierCompany();
    const memberA = await memberOf(a.company.id, "viewer");
    const body = await json(await call(getCompany, C, { jar: memberA.jar }));
    expect(body.id).toBe(a.company.publicId);
    expect(body.id).not.toBe(b.company.publicId);
  });
});

describe("SUP-02 update company profile", () => {
  it("a Manager edits non-legal fields; rich text is sanitised; version bumps; audit row written", async () => {
    const { company } = await makeSupplierCompany();
    const manager = await memberOf(company.id, "manager");
    const res = await call(patchCompany, C, {
      method: "PATCH",
      jar: manager.jar,
      body: {
        version: 1,
        about: '<p>We make <strong>jute</strong> bags.</p><script>alert(1)</script><a href="javascript:x()">bad</a>',
        factory: { productionLines: 12, monthlyCapacity: { quantity: 50000, unit: "pcs" } },
        contactVisibility: "public",
      },
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.version).toBe(2);
    expect(body.about).toBe("<p>We make <strong>jute</strong> bags.</p>bad");
    expect(body.factory).toMatchObject({ productionLines: 12, monthlyCapacity: { quantity: 50000, unit: "pcs" } });
    expect(body.contactVisibility).toBe("public");
    const row = await db.auditLog.findFirstOrThrow({ where: { actorId: manager.id, action: "supplier_company.updated" } });
    expect(row.actorRole).toBe("supplier:manager");
  });

  it("legal fields need the Owner (403 missing_permission, nothing saved); Viewer may not edit at all", async () => {
    const { company } = await makeSupplierCompany();
    const manager = await memberOf(company.id, "manager");
    const res = await call(patchCompany, C, { method: "PATCH", jar: manager.jar, body: { version: 1, legalName: "New Legal Name Ltd", about: "x" } });
    expect(res.status).toBe(403);
    expect((await json(res)).error.details).toMatchObject({ reason: "missing_permission", fields: ["legalName"] });
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).version).toBe(1);
    const viewer = await memberOf(company.id, "viewer");
    expect((await call(patchCompany, C, { method: "PATCH", jar: viewer.jar, body: { version: 1, about: "x" } })).status).toBe(403);
    expect((await call(patchCompany, C, { method: "PATCH", body: { version: 1, about: "x" } })).status).toBe(401);
  });

  it("409 stale_version with currentVersion; 422 without a change or with bad fields", async () => {
    const { company } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    expect((await call(patchCompany, C, { method: "PATCH", jar: owner.jar, body: { version: 1, brandName: "One" } })).status).toBe(200);
    const stale = await call(patchCompany, C, { method: "PATCH", jar: owner.jar, body: { version: 1, brandName: "Two" } });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 2 });
    expect((await call(patchCompany, C, { method: "PATCH", jar: owner.jar, body: { version: 2 } })).status).toBe(422);
    expect((await call(patchCompany, C, { method: "PATCH", jar: owner.jar, body: { version: 2, website: "not a url" } })).status).toBe(422);
    expect((await call(patchCompany, C, { method: "PATCH", jar: owner.jar, body: { version: 2, unknownField: 1 } })).status).toBe(422);
  });

  it("legal fields lock while the case is in review (409 locked, BR-VER-08)", async () => {
    const { company } = await makeSupplierCompany({ caseStatus: "submitted" });
    const owner = await memberOf(company.id, "owner");
    expect((await json(await call(getCompany, C, { jar: owner.jar }))).lockedFields).toEqual(["legalName", "legal"]);
    const res = await call(patchCompany, C, { method: "PATCH", jar: owner.jar, body: { version: 1, legal: { tinBin: "999" } } });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details).toMatchObject({ reason: "locked", fields: ["legal.tinBin"] });
    // Non-legal fields stay editable.
    expect((await call(patchCompany, C, { method: "PATCH", jar: owner.jar, body: { version: 1, about: "ok" } })).status).toBe(200);
  });

  it("after approval a legal change is held and reopens review for the affected fields only", async () => {
    const { company, vcase } = await makeSupplierCompany({ caseStatus: "approved", verificationLevel: "verified" });
    const owner = await memberOf(company.id, "owner");
    const res = await call(patchCompany, C, {
      method: "PATCH",
      jar: owner.jar,
      body: { version: 1, legalName: "Renamed Supplier Ltd (fictional)" },
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.legalName).toBe(company.legalName); // live value kept until re-approval
    expect(body.verificationLevel).toBe("verified"); // BR-VER-09 default: level kept
    expect(body.lockedFields).toEqual(["legalName", "legal"]);
    const c = await db.verificationCase.findUniqueOrThrow({ where: { id: vcase.id } });
    expect(c.status).toBe("in_review");
    expect(c.pendingChanges).toEqual({ legalName: { from: company.legalName, to: "Renamed Supplier Ltd (fictional)" } });
    const actions = (await db.auditLog.findMany({ where: { actorId: owner.id } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["supplier_company.legal_updated", "verification_case.reopened"]));
  });

  it("attaches the caller's own uploads; another user's upload is 422 (no cross-tenant files)", async () => {
    const a = await makeSupplierCompany();
    const b = await makeSupplierCompany();
    const ownerA = await memberOf(a.company.id, "owner");
    const ownerB = await memberOf(b.company.id, "owner");
    const logo = await makeUpload(ownerA.id, "company_logo", a.company.id);
    const res = await call(patchCompany, C, { method: "PATCH", jar: ownerA.jar, body: { version: 1, logoUploadId: logo.id } });
    expect(res.status).toBe(200);
    const logoUrl = async () => (await json(await call(getCompany, C, { jar: ownerA.jar }))).logoUrl;
    // B-61 (b) approved (D-31), FF_UNVERIFIED_PROFILE_MEDIA on by default: the logo of a reachable but not listable
    // (pending) profile is served on the profile, so the cacheable UPL-09 URL is returned.
    expect((await json(res)).logoUrl).toBe(`/api/v1/files/${logo.id}`);
    // Off branch (production keeps the flag off), review M1 R2: a pending (not public) company's logo is shown through
    // the authorised UPL-05 path.
    await withFlag("FF_UNVERIFIED_PROFILE_MEDIA", false, async () => {
      expect(await logoUrl()).toBe(`/api/v1/uploads/${logo.id}/content`);
    });
    // M2 (BR-DISC-05, CTO decision D11a): "public" now also needs a verification level above Unverified (BR-VER-15),
    // so with the flag off an active but Unverified company keeps the authorised path; a verified active one gets the
    // UPL-09 URL either way.
    await db.supplierCompany.update({ where: { id: a.company.id }, data: { status: "active" } });
    expect(await logoUrl()).toBe(`/api/v1/files/${logo.id}`);
    await withFlag("FF_UNVERIFIED_PROFILE_MEDIA", false, async () => {
      expect(await logoUrl()).toBe(`/api/v1/uploads/${logo.id}/content`);
    });
    await db.supplierCompany.update({ where: { id: a.company.id }, data: { verificationLevel: "verified" } });
    expect((await json(await call(getCompany, C, { jar: ownerA.jar }))).logoUrl).toBe(`/api/v1/files/${logo.id}`); // T6-10: root-relative
    await db.supplierCompany.update({ where: { id: a.company.id }, data: { status: "pending", verificationLevel: "unverified" } });
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: logo.id } })).toMatchObject({
      status: "attached",
      attachedType: "SupplierCompany",
      attachedId: a.company.id,
    });
    const foreign = await makeUpload(ownerB.id, "company_logo", b.company.id);
    const bad = await call(patchCompany, C, { method: "PATCH", jar: ownerA.jar, body: { version: 2, logoUploadId: foreign.id } });
    expect(bad.status).toBe(422);
    const wrongPurpose = await makeUpload(ownerA.id, "company_cover", a.company.id);
    expect((await call(patchCompany, C, { method: "PATCH", jar: ownerA.jar, body: { version: 2, logoUploadId: wrongPurpose.id } })).status).toBe(422);
    expect((await call(patchCompany, C, { method: "PATCH", jar: ownerA.jar, body: { version: 2, logoUploadId: randomUUID() } })).status).toBe(422);
  });
});

describe("SUP-03 / SUP-04 bank account (D-25 J4: Owner + Finance)", () => {
  it("Finance sets it (encrypted, last4 only) and reads it with an access audit row", async () => {
    const { company } = await makeSupplierCompany();
    const finance = await memberOf(company.id, "finance");
    expect(await json(await call(getBank, BANK, { jar: finance.jar }))).toBeNull();
    const res = await call(putBank, BANK, { method: "PUT", jar: finance.jar, body: bank });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ last4: "0987", accountName: "Test Supplier Ltd", branchName: "Gulshan", swiftCode: null });
    const replaced = await json(await call(putBank, BANK, { method: "PUT", jar: finance.jar, body: { ...bank, accountNumber: "1111222233" } }));
    expect(replaced.last4).toBe("2233");
    const rows = await db.supplierBankAccount.findMany({ where: { supplierId: company.id } });
    expect(rows.filter((r) => r.deletedAt === null && r.isPrimary)).toHaveLength(1);
    for (const r of rows) expect(Buffer.from(r.accountNumberEnc).toString("latin1")).not.toMatch(/9876543210987|1111222233/);
    const got = await json(await call(getBank, BANK, { jar: finance.jar }));
    expect(got.last4).toBe("2233");
    expect(await db.auditLog.count({ where: { actorId: finance.id, action: "supplier_bank_account.accessed" } })).toBe(2);
    expect(await db.auditLog.count({ where: { actorId: finance.id, action: "supplier_bank_account.updated" } })).toBe(2);
  });

  it("403 for Manager/Sales, 401 without a session, 422 for an invalid account number", async () => {
    const { company } = await makeSupplierCompany();
    for (const role of ["manager", "sales"] as const) {
      const m = await memberOf(company.id, role);
      expect((await call(getBank, BANK, { jar: m.jar })).status, role).toBe(403);
      expect((await call(putBank, BANK, { method: "PUT", jar: m.jar, body: bank })).status, role).toBe(403);
    }
    expect((await call(getBank, BANK)).status).toBe(401);
    const owner = await memberOf(company.id, "owner");
    expect((await call(putBank, BANK, { method: "PUT", jar: owner.jar, body: { ...bank, accountNumber: "12" } })).status).toBe(422);
  });

  it("S-04 step-up: a wrong or missing current password changes nothing (403 reauthentication_failed / 422), is audited without the password, and uses the auth rate class", async () => {
    const { company } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    expect((await call(putBank, BANK, { method: "PUT", jar: owner.jar, body: bank })).status).toBe(200);
    const wrong = "Not-The-Password-99";
    const res = await call(putBank, BANK, { method: "PUT", jar: owner.jar, body: { ...bank, accountNumber: "5555666677", currentPassword: wrong } });
    expect(res.status).toBe(403);
    const err = await json(res);
    expect(err.error).toMatchObject({ code: "FORBIDDEN", details: { reason: "reauthentication_failed" } });
    // Nothing was replaced: the primary account still ends 0987 and only one account row exists.
    const rows = await db.supplierBankAccount.findMany({ where: { supplierId: company.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.last4).toBe("0987");
    expect(await db.auditLog.count({ where: { actorId: owner.id, action: "supplier_bank_account.updated" } })).toBe(1);
    const failed = await db.auditLog.findMany({ where: { actorId: owner.id, action: "supplier_bank_account.reauth_failed" } });
    expect(failed).toHaveLength(1);
    expect(JSON.stringify(failed)).not.toContain(wrong);
    expect(JSON.stringify(failed)).not.toContain("5555666677");
    // No password at all is a validation error, not a write.
    const noPassword: Partial<typeof bank> = { ...bank };
    delete noPassword.currentPassword;
    expect((await call(putBank, BANK, { method: "PUT", jar: owner.jar, body: noPassword })).status).toBe(422);
    // Rate class `auth` (10 per minute per user): 3 calls so far, the 11th in the window is refused.
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      statuses.push((await call(putBank, BANK, { method: "PUT", jar: owner.jar, body: { ...bank, currentPassword: wrong } })).status);
    }
    expect(statuses.slice(0, 7)).toEqual(Array(7).fill(403));
    expect(statuses[7]).toBe(429);
    expect((await db.supplierBankAccount.findFirstOrThrow({ where: { supplierId: company.id, isPrimary: true, deletedAt: null } })).last4).toBe("0987");
  });

  it("a member without a password (no credential account) cannot change the bank account", async () => {
    const { company } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    await db.account.updateMany({ where: { userId: owner.id, providerId: "credential" }, data: { password: null } });
    const res = await call(putBank, BANK, { method: "PUT", jar: owner.jar, body: bank });
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("reauthentication_failed");
    expect(await db.supplierBankAccount.count({ where: { supplierId: company.id } })).toBe(0);
  });

  it("each company sees only its own bank account", async () => {
    const a = await makeSupplierCompany();
    const b = await makeSupplierCompany();
    const ownerA = await memberOf(a.company.id, "owner");
    const ownerB = await memberOf(b.company.id, "owner");
    await call(putBank, BANK, { method: "PUT", jar: ownerA.jar, body: bank });
    expect(await json(await call(getBank, BANK, { jar: ownerB.jar }))).toBeNull();
  });
});

describe("SUP-05 dashboard", () => {
  it("shows verification progress and missing documents; finance tiles masked except for Finance/Owner", async () => {
    const { company, vcase } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    const file = await makeUpload(owner.id, "verification_document", company.id);
    await db.document.create({
      data: {
        id: randomUUID(),
        ownerType: "supplier_company",
        ownerId: company.id,
        verificationCaseId: vcase.id,
        kind: "trade_license",
        status: "pending_review",
        fileObjectId: file.id,
      },
    });
    const viewer = await memberOf(company.id, "viewer");
    const res = await call(getDashboard, DASH, { jar: viewer.jar });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.verification).toMatchObject({
      level: "unverified",
      caseStatus: "not_started",
      progressPercent: 25,
      missingItems: ["tin_bin", "ownership", "factory_evidence"],
    });
    expect(body.kpis).toMatchObject({ productsApproved: 0, productsTotal: 0, pendingApprovals: 0, pendingClearance: { masked: true, currency: "USD" } });
    expect(body.todos.map((t: { type: string }) => t.type)).toEqual(expect.arrayContaining(["verification_documents", "first_product"]));
    const ownerView = await json(await call(getDashboard, DASH, { jar: owner.jar }));
    expect(ownerView.kpis.pendingClearance).toEqual({ amountMinor: 0, currency: "USD" });
  });

  it("401 without a session; 403 without a supplier membership", async () => {
    expect((await call(getDashboard, DASH)).status).toBe(401);
    const buyer = await createBuyer("dashbuyer");
    expect((await call(getDashboard, DASH, { jar: buyer.jar })).status).toBe(403);
  });
});
