// BR-PRD-04 product image limits beyond the 3-image submit minimum (PRD-02, PRD-04, PRD-01, PRD-03, MOD-01;
// WF-040, WF-041, WF-038, WF-063). Real route handlers, real Postgres, no mocks.
// Covered here: at most 10 images (create and edit), the order is kept and the first image is the cover (detail,
// supplier list thumbnail, moderation queue thumbnail), reordering moves the cover, each upload is used once and only
// product_image uploads count as images. The 10 MB / JPG-PNG-WebP limit is in uploads.api.test.ts (J5).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GET as listProducts,
  POST as createProduct,
} from "../../apps/web/src/app/api/v1/supplier/products/route";
import {
  GET as getProduct,
  PATCH as patchProduct,
} from "../../apps/web/src/app/api/v1/supplier/products/[productId]/route";
import { POST as submitProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/submit/route";
import { GET as queue } from "../../apps/web/src/app/api/v1/admin/moderation/queue/route";
import { call, db, json, type Json } from "./_helpers";
import {
  categoryWithAttributes,
  completeProductBody,
  productUpload,
  staff,
  verifiedSupplier,
} from "./_products";

afterAll(async () => db.$disconnect());

let A: Awaited<ReturnType<typeof verifiedSupplier>>;
let category: Awaited<ReturnType<typeof categoryWithAttributes>>;
let moderator: Awaited<ReturnType<typeof staff>>;

const P = "/api/v1/supplier/products";
const at = (id: string, suffix = "") => `${P}/${id}${suffix}`;

beforeAll(async () => {
  A = await verifiedSupplier();
  category = await categoryWithAttributes();
  moderator = await staff("moderator");
});

async function images(n: number) {
  const rows = await Promise.all(
    Array.from({ length: n }, () => productUpload(A.owner.id, A.company.id)),
  );
  return rows.map((r, i) => ({ uploadId: r.id, alt: `Photo ${i + 1}` }));
}

describe("BR-PRD-04 product images: 3 to 10, the first is the cover", () => {
  it("accepts 10 images and keeps their order; position 0 is the cover on the detail and the list thumbnail", async () => {
    const ten = await images(10);
    const res = await call(createProduct, P, {
      jar: A.owner.jar,
      body: { name: "Ten Photo Tote", categoryId: category.id, images: ten },
    });
    expect(res.status).toBe(201);
    const p = await json(res);
    expect(p.images).toHaveLength(10);
    expect(p.images.map((i: Json) => i.uploadId)).toEqual(ten.map((i) => i.uploadId));
    expect(p.images.map((i: Json) => i.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const detail = await json(
      await call(getProduct, at(p.id), { jar: A.owner.jar, params: { productId: p.id } }),
    );
    expect(detail.images[0].uploadId).toBe(ten[0]!.uploadId);
    const list = await json(await call(listProducts, `${P}?limit=100`, { jar: A.owner.jar }));
    const row = list.items.find((x: Json) => x.id === p.id);
    expect(row.thumbnailUrl).toBe(detail.images[0].url);
  });

  it("rejects an 11th image with 422 on create and on edit, and stores nothing", async () => {
    const eleven = await images(11);
    const before = await db.product.count({ where: { supplierId: A.company.id } });
    const r1 = await call(createProduct, P, {
      jar: A.owner.jar,
      body: { name: "Eleven Photo Tote", categoryId: category.id, images: eleven },
    });
    expect(r1.status).toBe(422);
    expect((await json(r1)).error.details.issues.map((i: Json) => i.path)).toContain("images");
    expect(await db.product.count({ where: { supplierId: A.company.id } })).toBe(before);

    const p = await json(
      await call(createProduct, P, {
        jar: A.owner.jar,
        body: { name: "Edit Photo Tote", categoryId: category.id, images: eleven.slice(0, 10) },
      }),
    );
    const r2 = await call(patchProduct, at(p.id), {
      method: "PATCH",
      jar: A.owner.jar,
      params: { productId: p.id },
      body: { version: p.version, images: eleven },
    });
    expect(r2.status).toBe(422);
    expect((await json(r2)).error.details.issues.map((i: Json) => i.path)).toContain("images");
    const row = await db.product.findFirstOrThrow({
      where: { publicId: p.id },
      include: { images: true },
    });
    expect(row.images).toHaveLength(10);
    expect(row.version).toBe(p.version);
  });

  it("each upload is used once, and only product_image uploads count as images (422)", async () => {
    const [one] = await images(1);
    const dup = await call(createProduct, P, {
      jar: A.owner.jar,
      body: { name: "Twin Photo Tote", categoryId: category.id, images: [one, one] },
    });
    expect(dup.status).toBe(422);
    expect((await json(dup)).error.details.issues[0]).toMatchObject({
      path: "images",
      code: "duplicate_upload",
    });
    const doc = await productUpload(A.owner.id, A.company.id, "product_document");
    const wrong = await call(createProduct, P, {
      jar: A.owner.jar,
      body: { name: "Pdf Photo Tote", categoryId: category.id, images: [{ uploadId: doc.id }] },
    });
    expect(wrong.status).toBe(422);
    expect((await json(wrong)).error.details.issues[0]).toMatchObject({ code: "invalid_upload" });
  });

  it("reordering moves the cover; the moderation queue shows the new cover as the thumbnail", async () => {
    const body = await completeProductBody(A.owner.id, A.company.id, category.id);
    const p = await json(await call(createProduct, P, { jar: A.owner.jar, body }));
    const [a, b, c] = body.images as { uploadId: string; alt: string }[];
    const moved = await call(patchProduct, at(p.id), {
      method: "PATCH",
      jar: A.owner.jar,
      params: { productId: p.id },
      body: { version: p.version, images: [c, a, b] },
    });
    expect(moved.status).toBe(200);
    const after = await json(moved);
    expect(after.images.map((i: Json) => i.uploadId)).toEqual([
      c!.uploadId,
      a!.uploadId,
      b!.uploadId,
    ]);
    expect(after.images[0]).toMatchObject({ position: 0, alt: c!.alt });
    const stored = await db.productImage.findMany({
      where: { product: { publicId: p.id } },
      orderBy: { position: "asc" },
    });
    expect(stored.map((s) => s.fileObjectId)).toEqual([c!.uploadId, a!.uploadId, b!.uploadId]);

    expect(
      (
        await call(submitProduct, at(p.id, "/submit"), {
          jar: A.owner.jar,
          params: { productId: p.id },
        })
      ).status,
    ).toBe(200);
    const q = await json(
      await call(queue, `/api/v1/admin/moderation/queue?q=${p.id}&limit=100`, {
        jar: moderator.jar,
      }),
    );
    const item = q.items.find((x: Json) => x.productId === p.id);
    expect(item.thumbnailUrl).toBe(after.images[0].url);
  });
});
