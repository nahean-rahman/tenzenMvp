// M2 Discovery seed (docs/reviews/M2/scope.md §6, CTO decision D8). FICTIONAL data only (D-20).
// - 24 approved products from spec 11 "Main products" (39 live products in total), with an approved revision and two
//   sample image rows each; seedProductImageFiles() then stores 3 BR-PRD-04 images per product.
// - search synonyms (S5), featured supplier slots (S3), contact-visibility coverage, buyer addresses (S1),
//   saved items / saved searches and filter sets (S4) / recently viewed for several buyers,
//   public product documents, a brochure and certificates in valid / expiring / expired states.
// Safe on the shared staging database: inserts use deterministic ids with ON CONFLICT DO NOTHING; the few updates of
// existing rows are guarded so they only touch rows still holding the seed's original values (repair.ts conventions):
// a supplier edited through the app (version > 1) is never changed.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Prisma } from "../src/generated/client";
import { SAMPLE_DOC_ID } from "./catalog";
import { SUPPLIERS } from "./data/parties";
import {
  ADDRESSES,
  CONTACT_VISIBILITY,
  DISCOVERY_DOCUMENTS,
  FEATURED_SUPPLIERS,
  M2_PRODUCTS,
  RECENT_VIEWS,
  SAVED,
  SAVED_SEARCHES,
  SEARCH_SYNONYMS,
} from "./data/discovery";
import { KB_ARTICLES } from "./data/help";
import { putSeedFile, seedStorageDriver } from "./files";
import { addDays, insertMany, log, NOW, raiseCounterAbove, slugify, uid, type Db } from "./helpers";
import { userId } from "./identity";
import { labelledPlaceholder, seedPhotoOr } from "./product-images";
import { assertPublicIdsFree } from "./supply";
import { supplierUser } from "./trade";

const user = (name: string) => userId(`${name}@example.test`);
const slugOf = (name: string): string => slugify(name).slice(0, 80);

export async function seedDiscovery(db: Db): Promise<void> {
  await seedProducts(db);
  await seedSynonyms(db);
  await seedSupplierDiscovery(db);
  await seedBuyerDiscovery(db);
  await seedDiscoveryDocuments(db);
  await seedSupplierMedia(db);
  await seedKnowledgeBase(db);
}

// ---- products -------------------------------------------------------------------------------------------------------

async function seedProducts(db: Db): Promise<void> {
  await assertPublicIdsFree(
    db,
    "products",
    M2_PRODUCTS.map((p) => ({ id: uid(p.id), publicId: p.id })),
  );
  // (supplier_id, slug) is unique: a product the app created with the same name would make the insert skip silently.
  const slugClash = await db.product.findMany({
    where: {
      OR: M2_PRODUCTS.map((p) => ({ supplierId: uid(p.supplier), slug: slugOf(p.name), NOT: { id: uid(p.id) } })),
    },
    select: { publicId: true },
  });
  if (slugClash.length)
    throw new Error(`seed: M2 product slugs already used by ${slugClash.map((p) => p.publicId).join(", ")}`);

  const supplierById = new Map(SUPPLIERS.map((s) => [s.id, s]));
  for (const p of M2_PRODUCTS) {
    if (p.tiers) {
      const prices = p.tiers.map((t) => t.unitPrice);
      if (Math.min(...prices) !== p.min || Math.max(...prices) !== p.max)
        throw new Error(`seed: ${p.id} tier prices do not match its price range`);
    }
    if (p.min > p.max) throw new Error(`seed: ${p.id} price range inverted`);
  }
  const rows: Prisma.ProductCreateManyInput[] = M2_PRODUCTS.map((p, i) => {
    const currency = p.currency ?? "USD";
    const published = addDays(NOW, -p.publishedDaysAgo);
    return {
      id: uid(p.id),
      publicId: p.id,
      supplierId: uid(p.supplier),
      categoryId: uid(`cat:${p.sub}`),
      name: p.name,
      slug: slugOf(p.name),
      keywords: p.keywords,
      description: p.description,
      attributes: p.attrs,
      materials: p.materials,
      priceType: p.tiers ? "tiered" : "range",
      priceMinMinor: BigInt(p.min),
      priceMaxMinor: BigInt(p.max),
      // Same JSON shape the product service writes (ProductState.priceTiers, MoneyJ).
      priceTiers: p.tiers
        ? p.tiers.map((t) => ({ minQty: t.minQty, unitPrice: { amountMinor: t.unitPrice, currency } }))
        : undefined,
      currency,
      moq: p.moq,
      unit: p.unit,
      stockType: p.stock,
      availableQty: p.availableQty ?? null,
      leadTimeMinDays: p.leadMin,
      leadTimeDays: p.lead,
      packaging: p.packaging,
      certifications: p.certs,
      exportMarkets: supplierById.get(p.supplier)!.markets,
      portOfLoading: p.port,
      incoterms: p.incoterms,
      samplePolicy: "Paid samples, cost refunded against the first order.",
      status: "approved",
      featured: p.featured ?? false,
      views: 40 + ((i * 53) % 400),
      publishedAt: published,
      createdAt: addDays(published, -6),
      updatedAt: published,
    };
  });
  await insertMany("products (M2)", rows, (batch) => db.product.createMany({ skipDuplicates: true, data: batch }));

  const tanvir = user("tanvir.hasan"); // moderator
  await insertMany("product revisions (M2)", M2_PRODUCTS, (batch) =>
    db.productRevision.createMany({
      skipDuplicates: true,
      data: batch.map((p) => ({
        id: uid(`rev:${p.id}:1`),
        productId: uid(p.id),
        revisionNo: 1,
        snapshot: { name: p.name, priceMinMinor: p.min, priceMaxMinor: p.max, moq: p.moq },
        status: "approved" as const,
        submittedById: supplierUser(p.supplier),
        submittedAt: addDays(NOW, -p.publishedDaysAgo - 2),
        reviewedById: tanvir,
        reviewedAt: addDays(NOW, -p.publishedDaysAgo),
        createdAt: addDays(NOW, -p.publishedDaysAgo - 2),
        updatedAt: addDays(NOW, -p.publishedDaysAgo),
      })),
    }),
  );
  // Labelled sample rows, replaced by stored files in seedProductImageFiles (3 per product, BR-PRD-04).
  const t0 = addDays(NOW, -70);
  await insertMany("product images (M2 sample rows)", M2_PRODUCTS.flatMap((p) => [0, 1].map((n) => ({ p, n }))), (batch) =>
    db.productImage.createMany({
      skipDuplicates: true,
      data: batch.map(({ p, n }) => ({
        id: uid(`img:${p.id}:${n}`),
        productId: uid(p.id),
        url: `/sample/${p.top}.svg`,
        position: n,
        alt: `Sample image for ${p.name}`,
        isSample: true,
        createdAt: t0,
        updatedAt: t0,
      })),
    }),
  );
}

// ---- search synonyms (S5) -------------------------------------------------------------------------------------------

async function seedSynonyms(db: Db): Promise<void> {
  const at = addDays(NOW, -5);
  await insertMany("search synonyms", SEARCH_SYNONYMS, (batch) =>
    db.searchSynonym.createMany({
      skipDuplicates: true,
      data: batch.map((s) => ({
        id: uid(`syn:${s.term}`),
        term: s.term,
        synonyms: s.synonyms,
        note: s.note,
        createdAt: at,
        updatedAt: at,
      })),
    }),
  );
}

// ---- suppliers: featured slots (S3) and contact visibility (BR-ACC-10) -----------------------------------------------

async function seedSupplierDiscovery(db: Db): Promise<void> {
  let changed = 0;
  // Only while the supplier was never edited through the app (version 1) and has never been featured (all three
  // featured columns still at their migration defaults). Slots are seed-managed until the M5 settings screen.
  for (const [i, id] of FEATURED_SUPPLIERS.entries()) {
    changed += (
      await db.supplierCompany.updateMany({
        where: { id: uid(id), version: 1, featured: false, featuredAt: null, featuredPosition: null },
        data: { featured: true, featuredAt: addDays(NOW, -10 + i), featuredPosition: i + 1 },
      })
    ).count;
  }
  for (const [id, visibility] of Object.entries(CONTACT_VISIBILITY)) {
    changed += (
      await db.supplierCompany.updateMany({
        where: { id: uid(id), version: 1, contactVisibility: "buyers_only" },
        data: { contactVisibility: visibility },
      })
    ).count;
  }
  log("suppliers featured / contact visibility", changed);
}

// ---- buyers: addresses (S1), saved items, saved searches (S4), recently viewed ---------------------------------------

async function seedBuyerDiscovery(db: Db): Promise<void> {
  const t = addDays(NOW, -30);
  // addresses_default_uq allows one live default per company and type. If the app already set a default for a company
  // before a seed row was inserted, the seed row goes in as a non-default address instead of failing.
  const seedIds = ADDRESSES.map((a) => uid(`addr:${a.key}`));
  const liveDefaults = await db.address.findMany({
    where: { isDefault: true, deletedAt: null, id: { notIn: seedIds }, buyerCompanyId: { in: ADDRESSES.map((a) => uid(a.buyer)) } },
    select: { buyerCompanyId: true, type: true },
  });
  const hasDefault = new Set(liveDefaults.map((a) => `${a.buyerCompanyId}:${a.type}`));
  await insertMany("buyer addresses", ADDRESSES, (batch) =>
    db.address.createMany({
      skipDuplicates: true,
      data: batch.map((a) => ({
        id: uid(`addr:${a.key}`),
        buyerCompanyId: uid(a.buyer),
        type: a.type,
        label: a.label,
        contactName: a.contactName,
        line1: a.line1,
        line2: a.line2 ?? null,
        city: a.city,
        region: a.region ?? null,
        postcode: a.postcode,
        country: a.country,
        isDefault: a.isDefault && !hasDefault.has(`${uid(a.buyer)}:${a.type}`),
        createdAt: t,
        updatedAt: t,
      })),
    }),
  );
  await insertMany("saved items (M2)", SAVED, (batch) =>
    db.savedItem.createMany({
      skipDuplicates: true,
      data: batch.map((s, i) => ({
        id: uid(`saved:${s.user}:${s.item}`),
        userId: user(s.user),
        itemType: s.type,
        itemId: uid(s.item),
        createdAt: addDays(NOW, -20 + i),
        updatedAt: addDays(NOW, -20 + i),
      })),
    }),
  );
  await insertMany("saved searches (M2)", SAVED_SEARCHES, (batch) =>
    db.savedSearch.createMany({
      skipDuplicates: true,
      data: batch.map((s, i) => ({
        id: uid(`ss:${s.key}`),
        userId: user(s.user),
        name: s.name,
        kind: s.kind,
        query: s.query as Prisma.InputJsonValue,
        alertsEnabled: s.alerts,
        lastRunAt: s.alerts ? addDays(NOW, -1) : null,
        lastSeenAt: s.seenDaysAgo === null ? null : addDays(NOW, -s.seenDaysAgo),
        newMatchCount: s.newMatches,
        createdAt: addDays(NOW, -25 + i),
        updatedAt: addDays(NOW, -1),
      })),
    }),
  );
  const views = RECENT_VIEWS.flatMap((r) => r.products.map((p, i) => ({ user: r.user, p, i })));
  await insertMany("recent views (M2)", views, (batch) =>
    db.recentView.createMany({
      skipDuplicates: true,
      data: batch.map(({ user: u, p, i }) => ({
        id: uid(`rv:${u}:${p}`),
        userId: user(u),
        productId: uid(p),
        viewedAt: new Date(NOW.getTime() - (i + 1) * 3_600_000),
        createdAt: new Date(NOW.getTime() - (i + 1) * 3_600_000),
      })),
    }),
  );
}

// ---- documents: public product documents, brochure, certificates -----------------------------------------------------

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "database", "seed", "assets");

const PURPOSE = {
  spec_sheet: { purpose: "product_document", visibility: "public" },
  test_report: { purpose: "product_document", visibility: "public" },
  brochure: { purpose: "company_catalog", visibility: "public" },
  catalog: { purpose: "company_catalog", visibility: "public" },
  certification: { purpose: "certification", visibility: "private" },
} as const;

async function seedDiscoveryDocuments(db: Db): Promise<void> {
  const created = addDays(NOW, -35);
  await insertMany("documents (M2)", DISCOVERY_DOCUMENTS, (batch) =>
    db.document.createMany({
      skipDuplicates: true,
      data: batch.map((d) => ({
        id: uid(`doc:${d.key}`),
        ownerType: d.ownerType,
        ownerId: uid(d.owner),
        kind: d.kind,
        fileObjectId: SAMPLE_DOC_ID,
        fileName: d.fileName,
        sizeBytes: 640,
        number: d.number ?? null,
        issuer: d.issuer ?? null,
        issuedAt: d.issuedAt ? new Date(`${d.issuedAt}T00:00:00Z`) : null,
        expiresAt: d.expiresAt ? new Date(`${d.expiresAt}T00:00:00Z`) : null,
        status: d.status,
        visibility: d.visibility,
        // Company documents written by the profile form carry this marker (supplier-company service).
        reviewData: d.ownerType === "supplier_company" ? { source: "company_profile" } : undefined,
        uploadedById: supplierUser(d.supplier),
        createdAt: created,
        updatedAt: created,
      })),
    }),
  );

  // Give each of these documents (and the M1 SUP-1001 catalog) its own stored file, attached the way the app attaches
  // them: product documents to the Product, catalogs/brochures/certificates to the SupplierCompany. Only documents
  // still on the shared sample row are repointed, so a document replaced through the app is left alone.
  const driver = seedStorageDriver();
  if (!driver) {
    console.log("seed: M2 document files skipped (no storage driver)");
    return;
  }
  const pdf = readFileSync(join(ASSETS, "sample-document.pdf"));
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const targets = [
    ...DISCOVERY_DOCUMENTS.map((d) => ({ docKey: d.key, kind: d.kind, owner: d.owner, ownerType: d.ownerType, supplier: d.supplier })),
    { docKey: "SUP-1001:catalog", kind: "catalog" as const, owner: "SUP-1001", ownerType: "supplier_company" as const, supplier: "SUP-1001" },
  ];
  let repointed = 0;
  for (const t of targets) {
    const docId = uid(`doc:${t.docKey}`);
    const doc = await db.document.findUnique({ where: { id: docId }, select: { fileObjectId: true, fileName: true, createdAt: true } });
    const fileId = uid(`file:${docId}`);
    if (!doc || (doc.fileObjectId !== SAMPLE_DOC_ID && doc.fileObjectId !== fileId)) continue;
    const { purpose, visibility } = PURPOSE[t.kind];
    const storageKey = `${visibility}/${purpose}/${fileId}.pdf`;
    await putSeedFile(driver, storageKey, pdf, "application/pdf");
    if (doc.fileObjectId === fileId) continue;
    await db.$transaction([
      db.fileObject.createMany({
        skipDuplicates: true,
        data: [
          {
            id: fileId,
            storageKey,
            driver,
            visibility,
            mime: "application/pdf",
            sizeBytes: pdf.length,
            sha256,
            originalName: `${slugify(doc.fileName ?? t.kind)}.pdf`,
            purpose,
            status: "attached",
            ownerId: supplierUser(t.supplier),
            companyKind: "supplier",
            companyId: uid(t.supplier),
            attachedType: t.ownerType === "product" ? "Product" : "SupplierCompany",
            attachedId: uid(t.owner),
            createdAt: doc.createdAt,
            updatedAt: doc.createdAt,
          },
        ],
      }),
      db.document.updateMany({
        where: { id: docId, fileObjectId: SAMPLE_DOC_ID },
        data: { fileObjectId: fileId, sizeBytes: pdf.length },
      }),
    ]);
    repointed += 1;
  }
  log(`M2 document files (${driver})`, targets.length);
  if (repointed) log("M2 documents repointed", repointed);
}

// ---- supplier logo, cover and factory photos (WF-009 / WF-008 / WF-011) ---------------------------------------------

/** Verified spec 11 suppliers (SUP-1014 is unverified: its media would stay unserved under B-61, so it gets none). */
const MEDIA_SUPPLIERS = SUPPLIERS.filter((s) => s.level !== "unverified").map((s) => s.id);

const MEDIA = [
  { slot: "logo", purpose: "company_logo", width: 400, height: 400, label: "SAMPLE LOGO", shade: 0 },
  { slot: "cover", purpose: "company_cover", width: 1600, height: 400, label: "SAMPLE COVER", shade: 1 },
  { slot: "photo1", purpose: "company_photo", width: 1200, height: 900, label: "SAMPLE PHOTO 1/3", shade: 0, kind: "factory", caption: "Factory exterior (sample image)" },
  { slot: "photo2", purpose: "company_photo", width: 1200, height: 900, label: "SAMPLE PHOTO 2/3", shade: 1, kind: "production", caption: "Production floor (sample image)" },
  { slot: "photo3", purpose: "company_photo", width: 1200, height: 900, label: "SAMPLE PHOTO 3/3", shade: 2, kind: "office", caption: "Office and showroom (sample image)" },
] as const;

export const supplierMediaFileId = (supplier: string, slot: string): string => uid(`file:media:${supplier}:${slot}`);

/**
 * Stored PNG placeholders, put through the environment's storage driver exactly like an upload: public file_objects
 * rows (purposes company_logo / company_cover / company_photo) attached to the SupplierCompany, and the company's
 * logo_url / cover_url / photo_urls / photo_details pointing at /api/v1/files/<id> (the SUP-02 storage shape). UPL-09
 * serves them only while the supplier is publicly visible. A supplier is touched only while it was never edited in
 * the app (version 1) and its media columns are still empty or already exactly the seed's.
 */
async function seedSupplierMedia(db: Db): Promise<void> {
  const driver = seedStorageDriver();
  if (!driver) {
    console.log("seed: supplier media skipped (no storage driver)");
    return;
  }
  const bytes = MEDIA.map((m) => {
    const b = labelledPlaceholder(m.width, m.height, m.label, m.shade);
    return { b, sha256: createHash("sha256").update(b).digest("hex") };
  });
  let stored = 0;
  let linked = 0;
  for (const sup of MEDIA_SUPPLIERS) {
    const id = uid(sup);
    const ids = MEDIA.map((m) => supplierMediaFileId(sup, m.slot));
    const url = (k: number) => `/api/v1/files/${ids[k]}`;
    const photoUrls = [2, 3, 4].map(url);
    const photoDetails = [2, 3, 4].map((k) => {
      const m = MEDIA[k] as Extract<(typeof MEDIA)[number], { kind: string }>;
      return { uploadId: ids[k]!, caption: m.caption, kind: m.kind };
    });
    const row = await db.supplierCompany.findUnique({
      where: { id },
      select: { version: true, logoUrl: true, coverUrl: true, photoUrls: true, photoDetails: true, createdAt: true },
    });
    if (!row || row.version !== 1) continue;
    const empty = row.logoUrl === null && row.coverUrl === null && row.photoUrls.length === 0;
    const seeded = row.logoUrl === url(0) && row.coverUrl === url(1) && row.photoUrls.join() === photoUrls.join();
    if (!empty && !seeded) continue;
    for (const [k, m] of MEDIA.entries()) {
      // Cover and factory photos are Pexels sample photos when committed (D-20 amendment); logos stay placeholders
      // (a stock photo is not a logo, and a real mark would break "no real companies").
      const img = seedPhotoOr(`suppliers/${sup}-${m.slot}.jpg`, () => bytes[k]!.b);
      const storageKey = `public/${m.purpose}/${ids[k]}.${img.ext}`;
      const put = await putSeedFile(driver, storageKey, img.bytes, img.mime);
      await db.fileObject.createMany({
        skipDuplicates: true,
        data: [
          {
            id: ids[k]!,
            storageKey,
            driver,
            visibility: "public",
            mime: img.mime,
            sizeBytes: img.bytes.length,
            sha256: img.sha256,
            originalName: `sample-${m.slot}.${img.ext}`,
            purpose: m.purpose,
            status: "attached",
            ownerId: supplierUser(sup),
            companyKind: "supplier",
            companyId: id,
            attachedType: "SupplierCompany",
            attachedId: id,
            createdAt: row.createdAt,
            updatedAt: row.createdAt,
          },
        ],
      });
      // A placeholder stored by an earlier seed: repoint the seed's own row (same id and URL) at the new file.
      if (put === "written")
        await db.fileObject.updateMany({
          where: { id: ids[k]!, NOT: { sha256: img.sha256 } },
          data: { storageKey, mime: img.mime, sha256: img.sha256, sizeBytes: img.bytes.length, originalName: `sample-${m.slot}.${img.ext}` },
        });
    }
    stored += 1;
    if (empty) {
      linked += (
        await db.supplierCompany.updateMany({
          where: { id, version: 1, logoUrl: null, coverUrl: null, photoUrls: { isEmpty: true } },
          data: { logoUrl: url(0), coverUrl: url(1), photoUrls, photoDetails },
        })
      ).count;
    }
  }
  log(`supplier media (${driver})`, stored);
  if (linked) log("supplier media linked", linked);
}

// ---- Help Center articles (WF-030, scope §6.7) -------------------------------------------------------------------------

/**
 * KB-0101..0113 in the WF-030 categories, all labelled DRAFT. M0 articles on an existing database are moved to the new
 * category and DRAFT body only while they still hold the exact old seed category and body (edited articles are left
 * alone). New articles keep their KB- number unless the app already issued it to another row; then the database
 * issues a free number (same approach as the FR- rules).
 */
async function seedKnowledgeBase(db: Db): Promise<void> {
  const mitu = user("mitu.chowdhury");
  const slugTaken = await db.kbArticle.findMany({
    where: { OR: KB_ARTICLES.map((k) => ({ slug: k.slug, NOT: { id: uid(k.id) } })) },
    select: { slug: true },
  });
  if (slugTaken.length)
    throw new Error(`seed: KB slugs already used by other articles: ${slugTaken.map((k) => k.slug).join(", ")}`);
  const idsTaken = new Set(
    (
      await db.kbArticle.findMany({
        where: { publicId: { in: KB_ARTICLES.map((k) => k.id) } },
        select: { id: true, publicId: true },
      })
    )
      .filter((r) => r.id !== uid(r.publicId))
      .map((r) => r.publicId),
  );
  // A renumbered article must not take a KB- number a later seed article still needs.
  await raiseCounterAbove(db, "KB", KB_ARTICLES.map((k) => k.id));
  await insertMany("kb articles", KB_ARTICLES, async (batch) => {
    let count = 0;
    for (const [i, k] of batch.entries()) {
      const exists = await db.kbArticle.findUnique({ where: { id: uid(k.id) }, select: { id: true } });
      if (exists) continue;
      await db.kbArticle.create({
        data: {
          id: uid(k.id),
          ...(idsTaken.has(k.id) ? {} : { publicId: k.id }),
          slug: k.slug,
          title: k.title,
          category: k.category,
          body: k.body,
          tags: k.tags,
          status: "published",
          authorId: mitu,
          publishedAt: addDays(NOW, -40 + i),
          helpfulYes: Math.max(0, 12 - i),
          helpfulNo: i % 4,
          createdAt: addDays(NOW, -45 + i),
          updatedAt: addDays(NOW, -40 + i),
        },
      });
      count += 1;
    }
    return { count };
  });
  let repaired = 0;
  for (const k of KB_ARTICLES) {
    if (!k.legacyCategory || !k.legacyBody) continue;
    repaired += (
      await db.kbArticle.updateMany({
        where: { id: uid(k.id), category: k.legacyCategory, body: k.legacyBody },
        data: { category: k.category, body: k.body },
      })
    ).count;
  }
  if (repaired) log("kb articles moved to WF-030 categories", repaired);
  // WF-030 FAQ block reads articles tagged `faq`; add the tag to seeded rows still holding their earlier tag list.
  let tagged = 0;
  for (const k of KB_ARTICLES) {
    if (!k.tags.includes("faq")) continue;
    tagged += (
      await db.kbArticle.updateMany({
        where: { id: uid(k.id), tags: { equals: k.tags.filter((t) => t !== "faq") } },
        data: { tags: k.tags },
      })
    ).count;
  }
  if (tagged) log("kb articles tagged faq", tagged);
}
