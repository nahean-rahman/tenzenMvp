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
import { putSeedFile, seedStorageDriver } from "./files";
import { addDays, insertMany, log, NOW, slugify, uid, type Db } from "./helpers";
import { userId } from "./identity";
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
