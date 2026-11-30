import type { Prisma } from "../src/generated/client";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATEGORY_HS, HS_CODES, TOP_CATEGORIES } from "./data/catalog";
import { PRODUCTS } from "./data/products";
import { SUPPLIERS } from "./data/parties";
import { addDays, insertMany, NOW, slugify, uid, type Db } from "./helpers";
import { userId } from "./identity";

const here = dirname(fileURLToPath(import.meta.url));
export const SAMPLE_DOC_ID = uid("file:sample-document");

const slugOf = (name: string): string => slugify(name).slice(0, 80);

export async function seedCatalog(db: Db): Promise<void> {
  const t0 = addDays(NOW, -150);

  // --- categories (tree) -------------------------------------------------------------------
  const cats: {
    id: string;
    name: string;
    slug: string;
    parentId: string | null;
    position: number;
    icon: string | null;
    hsHint: string | null;
    createdAt: Date;
    updatedAt: Date;
  }[] = [];
  const attrs: Prisma.CategoryAttributeCreateManyInput[] = [];
  TOP_CATEGORIES.forEach((t, i) => {
    cats.push({
      id: uid(`cat:${t.slug}`),
      name: t.name,
      slug: t.slug,
      parentId: null,
      position: i,
      icon: t.icon,
      hsHint: t.hsHint,
      createdAt: t0,
      updatedAt: t0,
    });
    t.subs.forEach((s, j) =>
      cats.push({
        id: uid(`cat:${s.slug}`),
        name: s.name,
        slug: s.slug,
        parentId: uid(`cat:${t.slug}`),
        position: j,
        icon: null,
        hsHint: null,
        createdAt: t0,
        updatedAt: t0,
      }),
    );
    t.attrs.forEach((a, k) =>
      attrs.push({
        id: uid(`attr:${t.slug}:${a.key}`),
        categoryId: uid(`cat:${t.slug}`),
        name: a.name,
        key: a.key,
        type: a.type,
        options: a.options ?? [],
        unit: a.unit ?? null,
        required: a.required ?? false,
        filterable: a.filterable ?? false,
        showOnCard: a.showOnCard ?? false,
        position: k,
        createdAt: t0,
        updatedAt: t0,
      }),
    );
  });
  // parents before children
  await insertMany(
    "categories",
    cats,
    (rows) => db.category.createMany({ skipDuplicates: true, data: rows }),
    500,
  );
  await insertMany(
    "category attributes",
    attrs,
    (rows) => db.categoryAttribute.createMany({ skipDuplicates: true, data: rows }),
    500,
  );

  // --- HS codes -----------------------------------------------------------------------------
  await insertMany("hs codes", HS_CODES, (rows) =>
    db.hsCode.createMany({
      skipDuplicates: true,
      data: rows.map((h) => ({
        id: uid(`hs:${h.code}`),
        code: h.code,
        level: h.level,
        description: h.description,
        parentId: h.parent ? uid(`hs:${h.parent}`) : null,
        createdAt: t0,
        updatedAt: t0,
      })),
    }),
  );
  const catHs = Object.entries(CATEGORY_HS).flatMap(([slug, codes]) =>
    codes.map((code, i) => ({
      id: uid(`cathts:${slug}:${code}`),
      categoryId: uid(`cat:${slug}`),
      hsCodeId: uid(`hs:${code}`),
      isPrimary: i === 0,
      createdAt: t0,
      updatedAt: t0,
    })),
  );
  await insertMany("category hs mappings", catHs, (rows) =>
    db.categoryHsCode.createMany({ skipDuplicates: true, data: rows }),
  );

  // --- sample file used for every seeded document ---------------------------------------------
  const pdf = readFileSync(
    join(here, "..", "..", "..", "database", "seed", "assets", "sample-document.pdf"),
  );
  await db.fileObject.createMany({
    skipDuplicates: true,
    data: [
      {
        id: SAMPLE_DOC_ID,
        storageKey: "sample/sample-document.pdf",
        driver: "local",
        visibility: "private",
        mime: "application/pdf",
        sizeBytes: pdf.length,
        sha256: createHash("sha256").update(pdf).digest("hex"),
        originalName: "sample-document.pdf",
        purpose: "seed_sample",
        createdAt: t0,
        updatedAt: t0,
      },
    ],
  });

  // --- products -----------------------------------------------------------------------------
  const topOfSub = new Map(
    TOP_CATEGORIES.flatMap((t) => t.subs.map((s) => [s.slug, t.slug] as const)),
  );
  const supplierById = new Map(SUPPLIERS.map((s) => [s.id, s]));
  const hsOfSub = (sub: string) => CATEGORY_HS[sub]?.[0];
  const products = PRODUCTS.map((p, i) => {
    const sup = supplierById.get(p.supplier)!;
    return {
      id: uid(p.id),
      publicId: p.id,
      supplierId: uid(p.supplier),
      categoryId: uid(`cat:${p.sub}`),
      hsCodeId: hsOfSub(p.sub) ? uid(`hs:${hsOfSub(p.sub)}`) : null,
      name: p.name,
      slug: slugOf(p.name),
      description: p.description,
      attributes: p.attrs,
      materials: p.materials,
      priceType: "range" as const,
      priceMinMinor: BigInt(p.min),
      priceMaxMinor: BigInt(p.max),
      currency: "USD",
      moq: p.moq,
      unit: p.unit,
      stockType: p.stock,
      availableQty: p.availableQty ?? null,
      leadTimeMinDays: p.leadMin,
      leadTimeDays: p.lead,
      packaging: p.packaging,
      certifications: p.certs,
      exportMarkets: sup.markets,
      portOfLoading: p.port,
      incoterms: p.incoterms,
      samplePolicy: "Paid samples, cost refunded against the first order.",
      status: "approved" as const,
      featured: i % 4 === 0,
      views: 120 + i * 37,
      publishedAt: addDays(NOW, -90 + i),
      createdAt: addDays(NOW, -100 + i),
      updatedAt: addDays(NOW, -90 + i),
    };
  });
  await insertMany("products", products, (rows) =>
    db.product.createMany({ skipDuplicates: true, data: rows }),
  );

  // approved revision per product, plus one pending edit of a live product (PRD-5201)
  const farhana = userId("tanvir.hasan@example.test"); // moderator
  const revisions: Prisma.ProductRevisionCreateManyInput[] = PRODUCTS.map((p) => ({
    id: uid(`rev:${p.id}:1`),
    productId: uid(p.id),
    revisionNo: 1,
    snapshot: { name: p.name, priceMinMinor: p.min, priceMaxMinor: p.max, moq: p.moq },
    status: "approved",
    submittedAt: addDays(NOW, -95),
    reviewedById: farhana,
    reviewedAt: addDays(NOW, -91),
    createdAt: addDays(NOW, -95),
    updatedAt: addDays(NOW, -91),
  }));
  revisions.push({
    id: uid("rev:PRD-5201:2"),
    productId: uid("PRD-5201"),
    revisionNo: 2,
    snapshot: {
      name: "100% Organic Cotton Crew Neck T-Shirt 180 GSM",
      priceMinMinor: 250,
      priceMaxMinor: 330,
      moq: 3000,
    },
    status: "pending_review",
    submittedAt: addDays(NOW, -1),
    reviewedById: null,
    reviewedAt: null,
    createdAt: addDays(NOW, -1),
    updatedAt: addDays(NOW, -1),
  });
  await insertMany("product revisions", revisions, (rows) =>
    db.productRevision.createMany({ skipDuplicates: true, data: rows }),
  );

  // two labelled placeholder images per product (D-20, G-07)
  const images = PRODUCTS.flatMap((p) =>
    [0, 1].map((n) => ({
      id: uid(`img:${p.id}:${n}`),
      productId: uid(p.id),
      url: `/sample/${topOfSub.get(p.sub) ?? p.top}.svg`,
      position: n,
      alt: `Sample image for ${p.name}`,
      isSample: true,
      createdAt: t0,
      updatedAt: t0,
    })),
  );
  await insertMany("product images", images, (rows) =>
    db.productImage.createMany({ skipDuplicates: true, data: rows }),
  );

  // collections (WF-010, proposed)
  await db.collection.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("col:eco-jute"),
        slug: "eco-jute-essentials",
        title: "Eco Jute Essentials",
        description:
          "Natural fibre products from verified Bangladeshi mills (fictional sample collection).",
        status: "published",
        position: 0,
        bannerUrl: "/sample/jute-products.svg",
        createdAt: t0,
        updatedAt: t0,
      },
      {
        id: uid("col:home"),
        slug: "home-and-living",
        title: "Home & Living",
        description:
          "Textiles, baskets and tableware for retail buyers (fictional sample collection).",
        status: "published",
        position: 1,
        bannerUrl: "/sample/home-textiles.svg",
        createdAt: t0,
        updatedAt: t0,
      },
    ],
  });
  const items = [
    ["eco-jute", "PRD-5101", 0],
    ["eco-jute", "PRD-5102", 1],
    ["eco-jute", "PRD-5701", 2],
    ["home", "PRD-5601", 0],
    ["home", "PRD-5701", 1],
    ["home", "PRD-6001", 2],
  ] as const;
  await insertMany("collection items", [...items], (rows) =>
    db.collectionItem.createMany({
      skipDuplicates: true,
      data: rows.map(([c, p, pos]) => ({
        id: uid(`colitem:${c}:${p}`),
        collectionId: uid(`col:${c === "eco-jute" ? "eco-jute" : "home"}`),
        productId: uid(p),
        position: pos,
        createdAt: t0,
        updatedAt: t0,
      })),
    }),
  );
}
