// Fixtures for the saved / recent / D-10 hub / CRON-09 API tests (T2-11, T2-14): public and non-public products and
// suppliers written straight to the database. Fictional data only.
import { randomUUID } from "node:crypto";
import { db } from "./_helpers";
import { makeCategory } from "./_supplier";

export type SupplierState = "listable" | "suspended" | "unverified" | "deleted";

/** A supplier company in the given visibility state (listable = active + verified). */
export async function supplierCo(state: SupplierState = "listable", over: { featured?: boolean; featuredPosition?: number; featuredAt?: Date } = {}) {
  const tag = randomUUID().slice(0, 8);
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Disc ${tag} Ltd (fictional)`,
      slug: `disc-${tag}`,
      companyType: "manufacturer",
      status: state === "suspended" ? "suspended" : state === "unverified" ? "pending" : "active",
      verificationLevel: state === "unverified" ? "unverified" : "verified",
      deletedAt: state === "deleted" ? new Date() : null,
      division: "Dhaka",
      district: "Gazipur",
      exportMarkets: ["EU"],
      featured: over.featured ?? false,
      featuredAt: over.featured ? (over.featuredAt ?? new Date()) : null,
      featuredPosition: over.featured ? (over.featuredPosition ?? null) : null,
    },
  });
}

export type ProductState = "public" | "pending" | "archived" | "deleted";

/** An approved (public) product unless `state` says otherwise; creates a listable supplier and category if not given. */
export async function product(over: {
  state?: ProductState;
  supplierId?: string;
  categoryId?: string;
  name?: string;
  keywords?: string[];
  publishedAt?: Date;
  moq?: number;
  priceMinMinor?: bigint;
  currency?: string;
} = {}) {
  const supplierId = over.supplierId ?? (await supplierCo()).id;
  const categoryId = over.categoryId ?? (await makeCategory()).id;
  const tag = randomUUID().slice(0, 8);
  const state = over.state ?? "public";
  return db.product.create({
    data: {
      id: randomUUID(),
      supplierId,
      categoryId,
      name: over.name ?? `Disc product ${tag}`,
      slug: `disc-product-${tag}`,
      keywords: over.keywords ?? [],
      status: state === "pending" ? "pending_review" : state === "archived" ? "archived" : "approved",
      archivedAt: state === "archived" ? new Date() : null,
      deletedAt: state === "deleted" ? new Date() : null,
      moq: over.moq ?? 100,
      unit: "pieces",
      priceType: "range",
      priceMinMinor: over.priceMinMinor ?? 250n,
      priceMaxMinor: (over.priceMinMinor ?? 250n) + 100n,
      currency: over.currency ?? "USD",
      leadTimeDays: 30,
      certifications: [],
      exportMarkets: ["EU"],
      incoterms: ["FOB"],
      publishedAt: over.publishedAt ?? new Date(),
    },
  });
}
