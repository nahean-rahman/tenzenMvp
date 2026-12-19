// Fills blank pictures on staging with Pexels photos (founder, 20 Dec 2026: "use pexels api for the pictures, cause
// lot of pictures are empty now; blank looks odd"):
// - every active category without an image (the homepage "Browse by category" tiles), like ACAT-03 would, with a
//   `category.updated` audit row;
// - every listable supplier without a cover photo, with a `supplier_company.updated` audit row.
// Supplier logos are left alone (D-29: no invented logos). Idempotent: only empty slots are filled; nothing is
// replaced or deleted.
//   PEXELS_API_KEY=… pnpm exec tsx src/server/migration/fill-images-cli.ts [--dry-run]
import { writeAudit } from "@tenzen/db";
import { getEnv } from "@/env";
import { db } from "../db";
import { selectStorage } from "../storage";
import { COVER_QUERY, createImageSource, stableId, storeImage } from "./wordpress-import";

const dryRun = process.argv.includes("--dry-run");
if (getEnv().APP_ENV === "production") {
  console.error("fill-images: refusing to run against production.");
  process.exit(2);
}
const key = process.env.PEXELS_API_KEY;
if (!key) {
  console.error("fill-images: PEXELS_API_KEY is required.");
  process.exit(2);
}
// Better Pexels queries than the bare category name where the name is ambiguous.
const CATEGORY_QUERY: Record<string, string> = {
  "garments-textiles": "clothing rack garments",
  "home-textiles": "folded towels bed linen",
  "jute-products": "jute bags",
  "leather-goods": "leather bag wallet",
  footwear: "leather shoes",
  handicrafts: "handmade baskets",
  "agro-products": "rice spices market",
  "light-engineering": "metal parts machining",
  ceramics: "ceramic plates bowls",
  packaging: "cardboard boxes",
  furniture: "wooden furniture",
  "seafood-processed-food": "shrimp seafood",
  knitwear: "knitted sweater",
  "kids-wear": "kids clothes",
  "traditional-wear": "saree fabric",
  "dried-fish": "dried fish",
  "hoodies-sweatshirts": "hoodie",
  "t-shirts": "t-shirts folded",
  "polo-shirts": "polo shirt",
};
const ACTOR = { id: null, role: "system" } as const;
const meta = { source: "fill-images", provider: "pexels" };
const images = createImageSource(key);
const driver = selectStorage();
try {
  const cats = await db().category.findMany({
    where: { imageUploadId: null, status: "active" },
    select: { id: true, name: true, slug: true, version: true },
    orderBy: [{ parentId: { sort: "asc", nulls: "first" } }, { position: "asc" }],
  });
  let catDone = 0;
  for (const c of cats) {
    const ph = await images.pexels(CATEGORY_QUERY[c.slug] ?? c.name, "landscape");
    if (!ph) {
      console.log(`category ${c.slug}: no Pexels result`);
      continue;
    }
    const fileId = stableId(`category-image:${c.slug}`);
    const img = await storeImage(driver, ph.bytes, { fileId, purpose: "category_image", box: [800, 600], crop: true, ownerId: null, companyId: null, attachedType: "Category", attachedId: c.id, name: `pexels-${c.slug}.jpg` }, dryRun);
    if (!img || dryRun) continue;
    const r = await db().category.updateMany({ where: { id: c.id, version: c.version, imageUploadId: null }, data: { imageUploadId: fileId, version: { increment: 1 } } });
    if (r.count === 1) {
      await writeAudit(db(), { actor: ACTOR, action: "category.updated", entityType: "Category", entityId: c.id, before: { imageUploadId: null }, after: { imageUploadId: fileId }, metadata: { ...meta, photographer: ph.credit } });
      catDone += 1;
    }
  }
  const sups = await db().supplierCompany.findMany({
    where: { coverUrl: null, status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
    select: { id: true, legalName: true, mainCategories: true, memberships: { where: { role: "owner" }, select: { userId: true }, take: 1 } },
  });
  const catSlug = new Map((await db().category.findMany({ select: { id: true, slug: true } })).map((c) => [c.id, c.slug]));
  let supDone = 0;
  for (const s of sups) {
    const slug = catSlug.get(s.mainCategories[0] ?? "") ?? "garments-textiles";
    const ph = await images.pexels(COVER_QUERY[slug] ?? `${slug.replace(/-/g, " ")} workshop`, "landscape");
    if (!ph) continue;
    const fileId = stableId(`fill-cover:${s.id}`);
    const img = await storeImage(driver, ph.bytes, { fileId, purpose: "company_cover", box: [1600, 400], crop: true, ownerId: s.memberships[0]?.userId ?? null, companyId: s.id, attachedType: "SupplierCompany", attachedId: s.id, name: `pexels-cover.jpg` }, dryRun);
    if (!img || dryRun) continue;
    const r = await db().supplierCompany.updateMany({ where: { id: s.id, coverUrl: null }, data: { coverUrl: img.url } });
    if (r.count === 1) {
      await writeAudit(db(), { actor: ACTOR, action: "supplier_company.updated", entityType: "SupplierCompany", entityId: s.id, before: { coverUrl: null }, after: { coverUrl: img.url }, metadata: { ...meta, photographer: ph.credit } });
      supDone += 1;
    }
  }
  console.log(`${dryRun ? "dry run: " : ""}categories ${catDone}/${cats.length}, supplier covers ${supDone}/${sups.length}`);
} finally {
  await db().$disconnect();
}
