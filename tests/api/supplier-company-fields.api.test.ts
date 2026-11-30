// SUP-02 carry-over (T1-09 → T1-10): factory.qcProcess and photo caption/kind are persisted
// (migration 20261130000000_m1_supply_fields) and returned by SUP-01.
import { afterAll, describe, expect, it } from "vitest";
import { GET as getCompany, PATCH as patchCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { call, db, json } from "./_helpers";
import { makeSupplierCompany, makeUpload, memberOf } from "./_supplier";

afterAll(async () => db.$disconnect());

const C = "/api/v1/supplier/company";

describe("SUP-02 qcProcess and photo details", () => {
  it("stores and returns factory.qcProcess and each photo's caption and kind, in order", async () => {
    const { company } = await makeSupplierCompany();
    const manager = await memberOf(company.id, "manager");
    const p1 = await makeUpload(manager.id, "company_photo", company.id);
    const p2 = await makeUpload(manager.id, "company_photo", company.id);
    const res = await call(patchCompany, C, {
      method: "PATCH",
      jar: manager.jar,
      body: {
        version: 1,
        factory: { qcProcess: "AQL 2.5 final inspection; inline checks every 2 hours." },
        photos: [
          { uploadId: p2.id, caption: "Sewing floor", kind: "production" },
          { uploadId: p1.id, kind: "office" },
        ],
      },
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.factory.qcProcess).toBe("AQL 2.5 final inspection; inline checks every 2 hours.");
    expect(body.photos.map((p: Record<string, unknown>) => ({ uploadId: p.uploadId, caption: p.caption, kind: p.kind }))).toEqual([
      { uploadId: p2.id, caption: "Sewing floor", kind: "production" },
      { uploadId: p1.id, caption: undefined, kind: "office" },
    ]);
    const again = await json(await call(getCompany, C, { jar: manager.jar }));
    expect(again.photos[0]).toMatchObject({ caption: "Sewing floor", kind: "production" });
    const row = await db.supplierCompany.findUniqueOrThrow({ where: { id: company.id } });
    expect(row.qcProcess).toBe("AQL 2.5 final inspection; inline checks every 2 hours.");
    expect(row.photoDetails).toEqual([
      { uploadId: p2.id, caption: "Sewing floor", kind: "production" },
      { uploadId: p1.id, kind: "office" },
    ]);
  });

  it("422 for an unknown photo kind or an over-long QC text", async () => {
    const { company } = await makeSupplierCompany();
    const owner = await memberOf(company.id, "owner");
    const p = await makeUpload(owner.id, "company_photo", company.id);
    expect((await call(patchCompany, C, { method: "PATCH", jar: owner.jar, body: { version: 1, photos: [{ uploadId: p.id, kind: "warehouse" }] } })).status).toBe(422);
    expect((await call(patchCompany, C, { method: "PATCH", jar: owner.jar, body: { version: 1, factory: { qcProcess: "x".repeat(2001) } } })).status).toBe(422);
  });
});
