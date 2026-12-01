// CTO decision D10 (M2): export markets are the spec 04 §2 region codes (US, EU, UK, CA, JP, AU, ME) in the supplier
// profile (SUP-02), product editor (PRD-02/03) and CSV import (PRD-12/14); ISO country codes are 422 / row errors,
// and stored arrays are de-duplicated in spec order.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as patchCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { POST as createProduct } from "../../apps/web/src/app/api/v1/supplier/products/route";
import { POST as createImport } from "../../apps/web/src/app/api/v1/supplier/product-imports/route";
import { POST as commitImport } from "../../apps/web/src/app/api/v1/supplier/product-imports/[importId]/commit/route";
import { localDriver } from "../../apps/web/src/server/storage";
import { refOf } from "../../apps/web/src/server/services/uploads";
import { call, db, json, type Json } from "./_helpers";
import { sha256 } from "./_supplier";
import { categoryWithAttributes, productUpload, verifiedSupplier } from "./_products";

afterAll(async () => db.$disconnect());

type Sup = Awaited<ReturnType<typeof verifiedSupplier>>;
let A: Sup;
let B: Sup;
let category: Awaited<ReturnType<typeof categoryWithAttributes>>;

beforeAll(async () => {
  [A, B] = await Promise.all([verifiedSupplier(), verifiedSupplier()]);
  category = await categoryWithAttributes();
});

describe("SUP-02 export markets (D10)", () => {
  const C = "/api/v1/supplier/company";
  it("stores region codes in spec order; ISO country codes are 422", async () => {
    const res = await call(patchCompany, C, {
      method: "PATCH",
      jar: A.owner.jar,
      body: { version: 1, exportMarkets: ["ME", "US", "ME", "EU"] },
    });
    expect(res.status).toBe(200);
    expect((await json(res)).exportMarkets).toEqual(["US", "EU", "ME"]);
    expect(
      (await db.supplierCompany.findUniqueOrThrow({ where: { id: A.company.id } })).exportMarkets,
    ).toEqual(["US", "EU", "ME"]);
    for (const bad of [["DE"], ["GB"], ["USA"]]) {
      const r = await call(patchCompany, C, {
        method: "PATCH",
        jar: A.owner.jar,
        body: { version: 2, exportMarkets: bad },
      });
      expect(r.status, bad[0]).toBe(422);
      expect((await json(r)).error.details.issues[0].path).toMatch(/^exportMarkets/);
    }
    // The other tenant is unaffected (each caller edits only their own company).
    expect(
      (await db.supplierCompany.findUniqueOrThrow({ where: { id: B.company.id } })).exportMarkets,
    ).toEqual([]);
  });
});

describe("PRD-02 export markets (D10)", () => {
  it("accepts region codes, rejects ISO country codes", async () => {
    const P = "/api/v1/supplier/products";
    const ok = await call(createProduct, P, {
      jar: A.owner.jar,
      body: { name: "Fictional jute tote", categoryId: category.id, exportMarkets: ["UK", "CA"] },
    });
    expect(ok.status).toBe(201);
    expect((await json(ok)).exportMarkets).toEqual(["UK", "CA"]);
    const bad = await call(createProduct, P, {
      jar: A.owner.jar,
      body: { name: "Fictional jute tote", categoryId: category.id, exportMarkets: ["GB"] },
    });
    expect(bad.status).toBe(422);
  });
});

describe("PRD-12/14 CSV import export_markets (D10)", () => {
  it("accepts codes and spec labels, reports ISO countries per row, and commits codes in spec order", async () => {
    const ups = await Promise.all([1, 2, 3].map(() => productUpload(A.owner.id, A.company.id)));
    const img = ups.map((u) => u.id).join(";");
    const text = [
      "name,sku,description,images,moq,unit,lead_time_days,price_min,price_max,currency,price_type,attr:fabric,export_markets",
      `Basic Tee,SKU-1,Soft cotton tee,"${img}",100,pieces,30,2.50,4.00,USD,range,cotton,"Middle East;usa;eu;ME"`,
      "Polo,SKU-2,Polo,,100,pieces,30,2.50,,USD,fixed,cotton,DE;India",
    ].join("\r\n");
    const id = randomUUID();
    const f = await db.fileObject.create({
      data: {
        id,
        storageKey: `private/product_import_csv/${id}.csv`,
        driver: "local",
        visibility: "private",
        mime: "text/csv",
        sizeBytes: Buffer.byteLength(text),
        sha256: sha256(text),
        originalName: "products.csv",
        purpose: "product_import_csv",
        status: "ready",
        ownerId: A.owner.id,
        companyKind: "supplier",
        companyId: A.company.id,
      },
    });
    await localDriver.write(refOf(f), new TextEncoder().encode(text));
    const I = "/api/v1/supplier/product-imports";
    const res = await call(createImport, I, {
      jar: A.owner.jar,
      body: { uploadId: f.id, categoryId: category.id },
    });
    expect(res.status).toBe(202);
    const imp = await json(res);
    const rowErrors = (row: number) => imp.errors.filter((e: Json) => e.row === row);
    expect(rowErrors(1)).toEqual([]);
    const em = rowErrors(2).find((e: Json) => e.field === "export_markets");
    expect(em?.message).toBe("Unknown export markets: DE, India. Use US, EU, UK, CA, JP, AU, ME.");
    const done = await json(
      await call(commitImport, `${I}/${imp.id}/commit`, {
        jar: A.owner.jar,
        params: { importId: imp.id },
      }),
    );
    const p = await db.product.findFirstOrThrow({ where: { publicId: done.createdProductIds[0] } });
    expect(p.exportMarkets).toEqual(["US", "EU", "ME"]);
  });
});
