// UPL-09 M2 extension (T2-12; scope §5 C6; BR-FILE-07, BR-FILE-09 / FF_PUBLIC_CERTIFICATE_DOWNLOAD, BR-DISC-14 /
// FF_UNVERIFIED_PROFILE_MEDIA, BR-DISC-05 through the visibility module, D11a). Public Document kinds of public owners
// stream; private kinds never; revision-only images stay 404 (BR-PRD-03, security M1 M-1). The same decision feeds
// the URLs in catalog DTOs (`servingUrls`).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { servingUrls } from "../../apps/web/src/server/services/uploads";
import { call, db } from "./_helpers";
import { withFlag } from "./_products";
import { attachedFile, category, guest, product, supplier } from "./_catalog";

afterAll(async () => db.$disconnect());

const PDF = new TextEncoder().encode("%PDF-1.4\n% fixture\n");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const fetchFile = (id: string) => call(publicFile, `/api/v1/files/${id}`, { params: { uploadId: id }, jar: guest() });
const status = async (id: string) => (await fetchFile(id)).status;

type Sup = Awaited<ReturnType<typeof supplier>>;
let active: Sup;
let pending: Sup;
let suspended: Sup;
let unverifiedActive: Sup;
let live: Awaited<ReturnType<typeof product>>;
let draft: Awaited<ReturnType<typeof product>>;

async function doc(
  ownerType: "product" | "supplier_company",
  ownerId: string,
  kind: "spec_sheet" | "test_report" | "certification" | "catalog" | "brochure" | "trade_license" | "erc" | "bank_certificate" | "other",
  over: { visibility?: "public" | "buyers" | "private"; fileVisibility?: "public" | "private"; deletedAt?: Date; attachTo?: { type: string; id: string } } = {},
) {
  const f = await attachedFile({
    attachedType: over.attachTo?.type ?? (ownerType === "product" ? "Product" : "SupplierCompany"),
    attachedId: over.attachTo?.id ?? ownerId,
    purpose: ownerType === "product" ? "product_document" : kind === "certification" ? "certification" : "company_catalog",
    visibility: over.fileVisibility ?? (kind === "certification" ? "private" : "public"),
    mime: "application/pdf",
    bytes: PDF,
  });
  await db.document.create({
    data: { ownerType, ownerId, kind, fileObjectId: f.id, fileName: `${kind} (fictional)`, visibility: over.visibility ?? "public", status: "approved", deletedAt: over.deletedAt ?? null },
  });
  return f;
}

beforeAll(async () => {
  const cat = await category();
  active = await supplier({ level: "verified" });
  pending = await supplier({ status: "pending", level: "unverified" });
  suspended = await supplier({ status: "suspended", level: "verified" });
  unverifiedActive = await supplier({ status: "active", level: "unverified" });
  live = await product(active.id, cat.id);
  draft = await product(active.id, cat.id, { status: "pending_review" });
});

describe("UPL-09 public documents", () => {
  it("spec sheet and test report of a public product stream as attachments with the public cache headers", async () => {
    const spec = await doc("product", live.id, "spec_sheet");
    const report = await doc("product", live.id, "test_report");
    const res = await fetchFile(spec.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=3600");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await status(report.id)).toBe(200);
    const urls = await servingUrls(db, [spec.id]);
    expect(urls.get(spec.id)).toMatch(new RegExp(`/api/v1/files/${spec.id}$`));
  });

  it("documents of a non-public product (pending review), a hidden / private row, a deleted row or an `other` kind are 404", async () => {
    expect(await status((await doc("product", draft.id, "spec_sheet")).id)).toBe(404);
    expect(await status((await doc("product", live.id, "spec_sheet", { visibility: "buyers" })).id)).toBe(404);
    expect(await status((await doc("product", live.id, "test_report", { deletedAt: new Date() })).id)).toBe(404);
    expect(await status((await doc("product", live.id, "other")).id)).toBe(404);
    const mismatch = await doc("product", live.id, "spec_sheet", { attachTo: { type: "ProductRevision", id: live.id } });
    expect(await status(mismatch.id)).toBe(404);
    // UPL-05 path (authorised) for the non-public one in DTOs.
    const urls = await servingUrls(db, [mismatch.id]);
    expect(urls.get(mismatch.id)).toBe(`/api/v1/uploads/${mismatch.id}/content`);
  });

  it("catalog and brochure of a listable supplier stream; of a pending, unverified-active or suspended supplier 404", async () => {
    expect(await status((await doc("supplier_company", active.id, "catalog")).id)).toBe(200);
    expect(await status((await doc("supplier_company", active.id, "brochure")).id)).toBe(200);
    for (const s of [pending, unverifiedActive, suspended]) {
      expect(await status((await doc("supplier_company", s.id, "catalog")).id)).toBe(404);
    }
    await withFlag("FF_UNVERIFIED_PROFILE_MEDIA", true, async () => {
      // BR-DISC-14 covers media only; documents of an unverified profile stay 404.
      expect(await status((await doc("supplier_company", pending.id, "brochure")).id)).toBe(404);
    });
  });

  it("certificates: 404 while FF_PUBLIC_CERTIFICATE_DOWNLOAD is off; with it on only a public row of a public owner streams", async () => {
    const supplierCert = await doc("supplier_company", active.id, "certification");
    const buyersCert = await doc("supplier_company", active.id, "certification", { visibility: "buyers" });
    const productCert = await doc("product", live.id, "certification");
    const pendingCert = await doc("supplier_company", pending.id, "certification");
    // Off (production keeps approved flags off, D-31): certificates are badges only (B-61 (c)).
    await withFlag("FF_PUBLIC_CERTIFICATE_DOWNLOAD", false, async () => {
      for (const f of [supplierCert, buyersCert, productCert, pendingCert]) expect(await status(f.id)).toBe(404);
    });
    await withFlag("FF_PUBLIC_CERTIFICATE_DOWNLOAD", true, async () => {
      expect(await status(supplierCert.id)).toBe(200);
      expect(await status(productCert.id)).toBe(200);
      expect(await status(buyersCert.id)).toBe(404);
      expect(await status(pendingCert.id)).toBe(404);
    });
  });

  it("private kinds are never served, whatever their visibility value or the flags", async () => {
    const kinds = ["trade_license", "erc", "bank_certificate"] as const;
    const files: { id: string }[] = [];
    for (const k of kinds) files.push(await doc("supplier_company", active.id, k, { visibility: "public", fileVisibility: "public" }));
    await withFlag("FF_PUBLIC_CERTIFICATE_DOWNLOAD", true, async () => {
      await withFlag("FF_UNVERIFIED_PROFILE_MEDIA", true, async () => {
        for (const f of files) expect(await status(f.id)).toBe(404);
      });
    });
  });
});

describe("UPL-09 supplier media (BR-DISC-14)", () => {
  it("logo / cover / photos of a pending or unverified profile: 404 while FF_UNVERIFIED_PROFILE_MEDIA is off, 200 with it on; suspended always 404", async () => {
    const logo = await attachedFile({ attachedType: "SupplierCompany", attachedId: pending.id, purpose: "company_logo", bytes: PNG, mime: "image/png" });
    const photo = await attachedFile({ attachedType: "SupplierCompany", attachedId: unverifiedActive.id, purpose: "company_photo", bytes: PNG, mime: "image/png" });
    const suspendedLogo = await attachedFile({ attachedType: "SupplierCompany", attachedId: suspended.id, purpose: "company_logo", bytes: PNG, mime: "image/png" });
    const activeLogo = await attachedFile({ attachedType: "SupplierCompany", attachedId: active.id, purpose: "company_logo", bytes: PNG, mime: "image/png" });
    expect(await status(activeLogo.id)).toBe(200);
    // Off (production keeps approved flags off, D-31): placeholder logo / cover, no photos (B-61 (b)).
    await withFlag("FF_UNVERIFIED_PROFILE_MEDIA", false, async () => {
      for (const f of [logo, photo, suspendedLogo]) expect(await status(f.id)).toBe(404);
    });
    await withFlag("FF_UNVERIFIED_PROFILE_MEDIA", true, async () => {
      expect(await status(logo.id)).toBe(200);
      expect(await status(photo.id)).toBe(200);
      expect(await status(suspendedLogo.id)).toBe(404);
      expect((await fetchFile(logo.id)).headers.get("content-disposition")).toMatch(/^inline;/);
    });
  });

  it("regression (BR-PRD-03, security M1 M-1): an image attached only to an open revision stays 404", async () => {
    const rev = await db.productRevision.create({ data: { productId: live.id, revisionNo: 7, status: "pending_review", snapshot: {} } });
    const img = await attachedFile({ attachedType: "ProductRevision", attachedId: rev.id, purpose: "product_image", bytes: PNG, mime: "image/png" });
    expect(await status(img.id)).toBe(404);
    const liveImg = await attachedFile({ attachedType: "Product", attachedId: live.id, purpose: "product_image", bytes: PNG, mime: "image/png" });
    expect(await status(liveImg.id)).toBe(200);
  });
});
