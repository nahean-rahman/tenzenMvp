// ASUP-01..09: admin supplier management (WF-061). Staff with TOTP; Moderator holds admin.suppliers.view (B-27).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as list } from "../../apps/web/src/app/api/v1/admin/suppliers/route";
import { GET as exportCsv } from "../../apps/web/src/app/api/v1/admin/suppliers/export/route";
import { GET as detail } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/route";
import { POST as suspend } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/suspend/route";
import { POST as reactivate } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/reactivate/route";
import { PUT as setLevel } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/verification-level/route";
import { GET as listNotes, POST as addNote } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/notes/route";
import { GET as activity } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/activity/route";
import { PUT as putBank } from "../../apps/web/src/app/api/v1/supplier/company/bank-account/route";
import { TEST_PASSWORD, call, createSupplier, db, json, type Jar } from "./_helpers";
import { makeSupplierCompany, memberOf } from "./_supplier";
import { approveVerifiedSet, makeDoc, staff, staffWithout2fa, withFlag } from "./_verification";

afterAll(async () => db.$disconnect());

const S = "/api/v1/admin/suppliers";
const P = (id: string, tail = "") => ({ path: `${S}/${id}${tail}`, params: { supplierId: id } });
let sa: Awaited<ReturnType<typeof staff>>;
let ver: Awaited<ReturnType<typeof staff>>;
let moderator: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;
let support: Awaited<ReturnType<typeof staff>>;

beforeAll(async () => {
  [sa, ver, moderator, finance, support] = await Promise.all([
    staff("super_admin"),
    staff("verification", "Vera Verification"),
    staff("moderator"),
    staff("finance"),
    staff("support"),
  ]);
});

const write = (h: typeof suspend, id: string, tail: string, jar: Jar, body: unknown, method = "POST") =>
  call(h, P(id, tail).path, { method, jar, params: P(id).params, body });

describe("ASUP-01 supplier directory", () => {
  it("every staff role with admin.suppliers.view lists; filters by status, level and search; 401/403/2FA", async () => {
    const a = await makeSupplierCompany({ verificationLevel: "verified" });
    const b = await makeSupplierCompany();
    for (const s of [sa, ver, moderator, finance, support]) {
      expect((await call(list, `${S}?q=${a.company.publicId}`, { jar: s.jar })).status).toBe(200);
    }
    const body = await json(await call(list, `${S}?q=${a.company.publicId}`, { jar: moderator.jar }));
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ id: a.company.publicId, verificationLevel: "verified", status: "active", caseStatus: "not_started", products: { approved: 0, total: 0 }, riskFlags: [] });
    const pending = await json(await call(list, `${S}?status=pending&limit=100`, { jar: ver.jar }));
    expect(pending.items.map((i: { id: string }) => i.id)).toContain(b.company.publicId);
    expect(pending.items.map((i: { id: string }) => i.id)).not.toContain(a.company.publicId);
    const p1 = await json(await call(list, `${S}?limit=1&sort=name_asc`, { jar: ver.jar }));
    expect(p1.nextCursor).toBeTruthy();
    expect((await call(list, `${S}?status=bogus`, { jar: ver.jar })).status).toBe(422);
    expect((await call(list, S)).status).toBe(401);
    const sup = await createSupplier("asup-sup");
    expect((await call(list, S, { jar: sup.jar })).status).toBe(403);
    const no2fa = await staffWithout2fa("super_admin");
    expect((await call(list, S, { jar: no2fa.jar })).status).toBe(403);
  });

  it("flagged=true lists suppliers with open risk flags", async () => {
    const a = await makeSupplierCompany();
    await db.supplierFlag.create({ data: { supplierId: a.company.id, reason: "Duplicate phone number", severity: "high" } });
    const body = await json(await call(list, `${S}?flagged=true&limit=100`, { jar: ver.jar }));
    const item = body.items.find((i: { id: string }) => i.id === a.company.publicId);
    expect(item.riskFlags[0]).toMatchObject({ label: "Duplicate phone number", severity: "high", status: "open", targetType: "supplier", targetId: a.company.publicId });
  });
});

describe("ASUP-02 supplier detail", () => {
  it("company, owner, team, case, counts, allowedActions; bank last4 only for Super Admin / Finance (audited); 404 unknown", async () => {
    const { company, vcase } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    await memberOf(company.id, "sales");
    expect((await call(putBank, "/api/v1/supplier/company/bank-account", { method: "PUT", jar: owner.jar, body: { accountName: "Test Ltd", accountNumber: "1234567890", bankName: "Fictional Bank", branchName: "Motijheel", currentPassword: TEST_PASSWORD } })).status).toBe(200);
    const m = await json(await call(detail, P(company.publicId).path, { jar: moderator.jar, params: P(company.publicId).params }));
    expect(m).toMatchObject({ company: { id: company.publicId, bankAccount: null }, owner: { id: owner.id, roles: ["owner"] }, verificationCase: { id: vcase.id, status: "not_started" }, allowedActions: [] });
    expect(m.team).toHaveLength(2);
    const v = await json(await call(detail, P(company.publicId).path, { jar: ver.jar, params: P(company.publicId).params }));
    expect(v.company.bankAccount).toBeNull();
    expect(v.allowedActions).toEqual(["suspend", "change_level", "note"]);
    const f = await json(await call(detail, P(company.publicId).path, { jar: finance.jar, params: P(company.publicId).params }));
    expect(f.company.bankAccount).toMatchObject({ last4: "7890", bankName: "Fictional Bank" });
    expect(JSON.stringify(f)).not.toContain("1234567890");
    expect(await db.auditLog.count({ where: { actorId: finance.id, action: "supplier_bank_account.accessed" } })).toBe(1);
    expect((await call(detail, P("SUP-99999999").path, { jar: ver.jar, params: P("SUP-99999999").params })).status).toBe(404);
    expect((await call(detail, P("nope").path, { jar: ver.jar, params: P("nope").params })).status).toBe(404);
  });
});

describe("ASUP-03 / ASUP-04 suspend and reactivate", () => {
  it("suspend (reason, audited, every member notified) → 409 again → reactivate → 409 when not suspended", async () => {
    const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
    const owner = await memberOf(company.id, "owner");
    const viewer = await memberOf(company.id, "viewer");
    const id = company.publicId;
    expect((await write(suspend, id, "/suspend", ver.jar, {})).status).toBe(422);
    const res = await write(suspend, id, "/suspend", ver.jar, { reason: "Fake export certificates reported." });
    expect(res.status).toBe(200);
    expect((await json(res)).status).toBe("suspended");
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: company.id, action: "supplier_company.suspended" } });
    expect(a.before).toMatchObject({ status: "active" });
    expect(a.after).toMatchObject({ status: "suspended", reason: "Fake export certificates reported." });
    for (const u of [owner, viewer]) expect(await db.notification.count({ where: { userId: u.id, type: "account.supplier_suspended" } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { toEmail: viewer.email, subject: "Your supplier account was suspended" } })).toBe(1);
    const again = await write(suspend, id, "/suspend", ver.jar, { reason: "Again" + "!!" });
    expect(again.status).toBe(409);
    const back = await write(reactivate, id, "/reactivate", sa.jar, { reason: "Investigation closed." });
    expect(back.status).toBe(200);
    expect((await json(back)).status).toBe("active");
    expect((await write(reactivate, id, "/reactivate", sa.jar, { reason: "Again!!" })).status).toBe(409);
  });

  it("403 for Moderator / Support / Finance (no admin.suppliers.decide); 404 unknown supplier", async () => {
    const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
    for (const s of [moderator, support, finance]) {
      expect((await write(suspend, company.publicId, "/suspend", s.jar, { reason: "No access" })).status).toBe(403);
    }
    expect((await write(suspend, "SUP-99999998", "/suspend", ver.jar, { reason: "Unknown one" })).status).toBe(404);
    expect((await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } })).status).toBe("active");
  });
});

describe("ASUP-05 change verification level (BR-VER-22)", () => {
  it("upgrade only when BR-VER-04 holds (409 requirements_not_met); downgrade any time; reason required; supplier notified", async () => {
    const { company } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    const id = company.publicId;
    const blocked = await write(setLevel, id, "/verification-level", ver.jar, { level: "verified", reason: "Manual upgrade" }, "PUT");
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error.details.missingKinds).toEqual(["trade_license", "tin_bin", "ownership", "factory_evidence"]);
    await approveVerifiedSet(company.id);
    const up = await write(setLevel, id, "/verification-level", ver.jar, { level: "verified", reason: "Documents checked offline" }, "PUT");
    expect(up.status).toBe(200);
    expect(await json(up)).toMatchObject({ verificationLevel: "verified", status: "active" });
    expect(await db.notification.count({ where: { userId: owner.id, type: "verification.level_changed" } })).toBe(1);
    const down = await write(setLevel, id, "/verification-level", ver.jar, { level: "unverified", reason: "Licence revoked by authority" }, "PUT");
    expect((await json(down)).verificationLevel).toBe("unverified");
    expect(await db.auditLog.count({ where: { entityId: company.id, action: "supplier_company.level_changed" } })).toBe(2);
    expect((await write(setLevel, id, "/verification-level", ver.jar, { level: "unverified", reason: "Same level" }, "PUT")).status).toBe(422);
    expect((await write(setLevel, id, "/verification-level", ver.jar, { level: "verified" }, "PUT")).status).toBe(422);
    expect((await write(setLevel, id, "/verification-level", moderator.jar, { level: "verified", reason: "No access" }, "PUT")).status).toBe(403);
  });

  it("expired documents do not satisfy an upgrade", async () => {
    const { company } = await makeSupplierCompany();
    await approveVerifiedSet(company.id);
    await makeDoc(company.id, "erc", { expiresAt: new Date(Date.now() - 86_400_000) });
    const r = await write(setLevel, company.publicId, "/verification-level", sa.jar, { level: "verified_exporter", reason: "Exporter" }, "PUT");
    expect(r.status).toBe(409);
    expect((await json(r)).error.details.missingKinds).toEqual(["erc"]);
  });
});

describe("ASUP-06 / ASUP-07 internal notes", () => {
  it("Verification adds (201, body not in audit); every viewer role lists; Moderator may not add; 404 unknown", async () => {
    const { company } = await makeSupplierCompany();
    const res = await write(addNote, company.publicId, "/notes", ver.jar, { body: "Owner asked for a call back." });
    expect(res.status).toBe(201);
    const note = await json(res);
    expect(note.author).toMatchObject({ id: ver.id, name: "Vera Verification" });
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: note.id, action: "internal_note.created" } });
    expect(JSON.stringify(a)).not.toContain("call back");
    const listed = await json(await call(listNotes, P(company.publicId, "/notes").path, { jar: support.jar, params: P(company.publicId).params }));
    expect(listed.items.map((n: { id: string }) => n.id)).toEqual([note.id]);
    expect((await write(addNote, company.publicId, "/notes", moderator.jar, { body: "No" })).status).toBe(403);
    expect((await write(addNote, company.publicId, "/notes", ver.jar, { body: "" })).status).toBe(422);
    expect((await call(listNotes, P("SUP-99999997", "/notes").path, { jar: ver.jar, params: P("SUP-99999997").params })).status).toBe(404);
  });
});

describe("ASUP-08 activity", () => {
  it("lists this supplier's audit events newest first, never another supplier's", async () => {
    const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
    const other = await makeSupplierCompany({ verificationLevel: "verified" });
    await write(suspend, company.publicId, "/suspend", ver.jar, { reason: "Investigating complaint" });
    await write(addNote, company.publicId, "/notes", ver.jar, { body: "Note" });
    await write(suspend, other.company.publicId, "/suspend", ver.jar, { reason: "Other supplier" });
    const body = await json(await call(activity, P(company.publicId, "/activity").path, { jar: moderator.jar, params: P(company.publicId).params }));
    expect(body.items.map((i: { action: string }) => i.action)).toEqual(["internal_note.created", "supplier_company.suspended"]);
    expect(body.items[1]).toMatchObject({ entityId: company.publicId, reason: "Investigating complaint", actor: { kind: "staff" } });
  });
});

describe("ASUP-09 export (FF_EXTRA_EXPORTS, approved D-31)", () => {
  it("404 with the flag off (production, even Super Admin); on: Super Admin gets CSV without bank data (audited); Verification 403", async () => {
    // Off branch (production keeps FF_EXTRA_EXPORTS off).
    await withFlag("FF_EXTRA_EXPORTS", false, async () => {
      expect((await call(exportCsv, `${S}/export`, { jar: sa.jar })).status).toBe(404);
    });
    const { company } = await makeSupplierCompany();
    // Approved default (D-31): FF_EXTRA_EXPORTS is on outside production.
    expect((await call(exportCsv, `${S}/export`, { jar: ver.jar })).status).toBe(403);
    const res = await call(exportCsv, `${S}/export?q=${company.publicId}`, { jar: sa.jar });
    expect(res.status).toBe(200);
    const csv = await res.text();
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("id,legal_name,brand_name,company_type,division,district,verification_level,status,case_status,approved_products,total_products,created_at");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(company.publicId);
    expect(await db.auditLog.count({ where: { actorId: sa.id, action: "supplier_company.exported" } })).toBe(1);
  });
});
