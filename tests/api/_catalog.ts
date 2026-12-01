// Fixtures for the M2 catalog, search, public-file and inquiry API tests (T2-10, T2-12, T2-13). Fictional data only;
// every name carries a per-file random token so assertions never depend on rows other test files created.
import { randomUUID } from "node:crypto";
import { localDriver } from "../../apps/web/src/server/storage";
import { Jar, db, freshIp } from "./_helpers";

export const token = () => `zq${randomUUID().replace(/-/g, "").slice(0, 10)}`;

/** A guest with its own client IP (public-read is rate limited per IP). */
export const guest = () => new Jar(freshIp());

export async function category(over: { parentId?: string; name?: string; status?: "active" | "archived"; visibility?: "public" | "hidden"; position?: number } = {}) {
  const slug = `cat-${randomUUID().slice(0, 12)}`;
  return db.category.create({
    data: {
      id: randomUUID(),
      name: over.name ?? `Category ${slug}`,
      slug,
      parentId: over.parentId ?? null,
      status: over.status ?? "active",
      visibility: over.visibility ?? "public",
      archivedAt: over.status === "archived" ? new Date() : null,
      position: over.position ?? 900,
    },
  });
}

export interface SupplierOver {
  status?: "pending" | "active" | "suspended";
  level?: "unverified" | "verified" | "verified_exporter" | "audited";
  companyType?: "manufacturer" | "trader" | "manufacturer_exporter" | "buying_house";
  legalName?: string;
  brandName?: string | null;
  division?: string;
  district?: string;
  area?: string | null;
  establishedYear?: number | null;
  employeeRange?: string | null;
  exportMarkets?: string[];
  certifications?: string[];
  mainCategories?: string[];
  about?: string | null;
  mainProducts?: string[];
  contactVisibility?: "public" | "buyers_only" | "hidden";
  deletedAt?: Date | null;
}

export async function supplier(over: SupplierOver = {}) {
  const tag = randomUUID().slice(0, 8);
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: over.legalName ?? `Fixture Supplier ${tag} Ltd (fictional)`,
      brandName: over.brandName ?? null,
      slug: `fixture-supplier-${tag}`,
      companyType: over.companyType ?? "manufacturer",
      status: over.status ?? "active",
      verificationLevel: over.level ?? "verified",
      division: over.division ?? "Dhaka",
      district: over.district ?? "Gazipur",
      area: over.area ?? null,
      establishedYear: over.establishedYear === undefined ? 2015 : over.establishedYear,
      employeeRange: over.employeeRange ?? "51-200",
      exportMarkets: over.exportMarkets ?? ["EU"],
      certifications: over.certifications ?? [],
      mainCategories: over.mainCategories ?? [],
      about: over.about ?? null,
      mainProducts: over.mainProducts ?? [],
      contactVisibility: over.contactVisibility ?? "buyers_only",
      contactName: "Rahim Fictional",
      contactDesignation: "Export manager",
      contactPhone: "+8801700000000",
      contactWhatsapp: "+8801700000001",
      contactEmail: `contact.${tag}@example.test`,
      website: `https://supplier-${tag}.example.test`,
      deletedAt: over.deletedAt ?? null,
      onboardingCompletedAt: new Date(),
    },
  });
}

export interface ProductOver {
  name?: string;
  status?: "draft" | "pending_review" | "approved" | "rejected" | "changes_requested" | "archived";
  keywords?: string[];
  description?: string | null;
  currency?: "USD" | "BDT";
  priceMin?: bigint | null;
  priceMax?: bigint | null;
  priceType?: "fixed" | "range" | "tiered";
  moq?: number;
  stockType?: "in_stock" | "made_to_order";
  leadTimeDays?: number | null;
  certifications?: string[];
  exportMarkets?: string[];
  incoterms?: string[];
  featured?: boolean;
  publishedAt?: Date | null;
  deletedAt?: Date | null;
  attributes?: Record<string, unknown>;
}

export async function product(supplierId: string, categoryId: string, over: ProductOver = {}) {
  const tag = randomUUID().slice(0, 8);
  const status = over.status ?? "approved";
  return db.product.create({
    data: {
      id: randomUUID(),
      supplierId,
      categoryId,
      name: over.name ?? `Fixture product ${tag}`,
      slug: `fixture-product-${tag}`,
      keywords: over.keywords ?? [],
      description: over.description ?? null,
      currency: over.currency ?? "USD",
      priceType: over.priceType ?? "range",
      priceMinMinor: over.priceMin === undefined ? 250n : over.priceMin,
      priceMaxMinor: over.priceMax === undefined ? 400n : over.priceMax,
      moq: over.moq ?? 500,
      unit: "pieces",
      stockType: over.stockType ?? "made_to_order",
      leadTimeDays: over.leadTimeDays === undefined ? 30 : over.leadTimeDays,
      certifications: over.certifications ?? [],
      exportMarkets: over.exportMarkets ?? ["EU"],
      incoterms: over.incoterms ?? ["FOB"],
      featured: over.featured ?? false,
      status,
      archivedAt: status === "archived" ? new Date() : null,
      archivedFromStatus: status === "archived" ? "approved" : null,
      publishedAt: over.publishedAt === undefined ? (status === "approved" ? new Date() : null) : over.publishedAt,
      deletedAt: over.deletedAt ?? null,
      attributes: (over.attributes ?? {}) as object,
    },
  });
}

/** An attached file row (as the product / company services leave it) for UPL-09 tests. */
export async function attachedFile(opts: {
  ownerUserId?: string | null;
  attachedType: string;
  attachedId: string;
  purpose: string;
  visibility?: "public" | "private";
  mime?: string;
  /** Write these bytes to the local storage driver so UPL-09 can stream the file. */
  bytes?: Uint8Array;
}) {
  const id = randomUUID();
  const mime = opts.mime ?? (opts.purpose.includes("image") || (opts.purpose.startsWith("company_") && opts.purpose !== "company_catalog") ? "image/png" : "application/pdf");
  const storageKey = `${opts.visibility ?? "public"}/${opts.purpose}/${id}`;
  if (opts.bytes) await localDriver.write({ id, storageKey, access: opts.visibility ?? "public" }, opts.bytes);
  return db.fileObject.create({
    data: {
      id,
      storageKey,
      driver: "local",
      visibility: opts.visibility ?? "public",
      mime,
      sizeBytes: opts.bytes?.byteLength ?? 10,
      sha256: "0".repeat(64),
      originalName: "fixture.bin",
      purpose: opts.purpose,
      status: "attached",
      ownerId: opts.ownerUserId ?? null,
      attachedType: opts.attachedType,
      attachedId: opts.attachedId,
    },
  });
}
