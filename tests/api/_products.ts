// Fixtures for the product, moderation, flag-rule, import and HS-code API tests (T1-13..T1-15). Fictional data only.
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { FlagKey, StaffRole } from "@tenzen/shared";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { Jar, authCall, createUser, db, freshIp, json, signIn, totpFromUri, uniqueEmail } from "./_helpers";
import { makeCategory, makeSupplierCompany, memberOf, sha256 } from "./_supplier";

/** A staff member with the given role, signed in with TOTP verified in this session. */
export async function staff(role: StaffRole) {
  const u = await createUser({ email: uniqueEmail(`staff-${role}`), staffRoles: [role], name: `Staff ${role}` });
  const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
  const { totpURI } = await json(await authCall("/two-factor/enable", { jar, body: { password: u.password } }));
  expect((await authCall("/two-factor/verify-totp", { jar, body: { code: totpFromUri(totpURI) } })).status).toBe(200);
  return { ...u, jar };
}

/** A staff member signed in with the password only (2FA not passed in this session). */
export async function staffWithout2fa(role: StaffRole) {
  const u = await createUser({ email: uniqueEmail(`staff-no2fa-${role}`), staffRoles: [role] });
  const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
  return { ...u, jar };
}

/** Turns a flag on or off for `fn` (feature_flags row + cache), then restores it. */
export async function withFlag<T>(key: FlagKey, enabled: boolean, fn: () => Promise<T>): Promise<T> {
  const before = await db.featureFlag.findUnique({ where: { key } });
  await db.featureFlag.upsert({ where: { key }, create: { id: randomUUID(), key, enabled }, update: { enabled } });
  resetFlagCache();
  try {
    return await fn();
  } finally {
    if (before) await db.featureFlag.update({ where: { key }, data: { enabled: before.enabled } });
    else await db.featureFlag.delete({ where: { key } });
    resetFlagCache();
  }
}

/** A verified, active supplier company with an owner (and optional extra members). */
export async function verifiedSupplier(opts: { certifications?: string[]; level?: "verified" | "unverified" } = {}) {
  const { company } = await makeSupplierCompany({ verificationLevel: opts.level ?? "verified", caseStatus: "approved" });
  if (opts.certifications) {
    await db.supplierCompany.update({ where: { id: company.id }, data: { certifications: opts.certifications } });
  }
  const owner = await memberOf(company.id, "owner");
  return { company, owner };
}

/** A category with one required select attribute and one optional number attribute. */
export async function categoryWithAttributes() {
  const category = await makeCategory();
  await db.categoryAttribute.createMany({
    data: [
      { categoryId: category.id, key: "fabric", name: "Fabric", type: "select", options: ["cotton", "polyester"], required: true },
      { categoryId: category.id, key: "gsm", name: "GSM", type: "number", options: [], required: false },
    ],
  });
  return category;
}

/** A completed upload owned by the user, usable as a product image / document. */
export async function productUpload(ownerId: string, companyId: string, purpose: "product_image" | "product_document" = "product_image") {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `public/${purpose}/${id}.${purpose === "product_image" ? "png" : "pdf"}`,
      driver: "local",
      visibility: "public",
      mime: purpose === "product_image" ? "image/png" : "application/pdf",
      sizeBytes: 1000,
      sha256: sha256(id),
      originalName: purpose === "product_image" ? "photo.png" : "spec.pdf",
      purpose,
      status: "ready",
      ownerId,
      companyKind: "supplier",
      companyId,
    },
  });
}

/** A product body that passes the PRD-05 submit rules (3 images, description, price, MOQ, unit, lead time). */
export async function completeProductBody(ownerId: string, companyId: string, categoryId: string, over: Record<string, unknown> = {}) {
  const images = await Promise.all([1, 2, 3].map(() => productUpload(ownerId, companyId)));
  return {
    name: "Organic Cotton Crew T-Shirt",
    categoryId,
    description: "<p>Soft <strong>organic</strong> cotton tee.</p>",
    keywords: ["tshirt", "organic"],
    images: images.map((i, n) => ({ uploadId: i.id, alt: `Photo ${n + 1}` })),
    attributes: { fabric: "cotton", gsm: 180 },
    currency: "USD",
    priceType: "range",
    priceMin: { amountMinor: 250, currency: "USD" },
    priceMax: { amountMinor: 400, currency: "USD" },
    moq: 500,
    unit: "pieces",
    leadTimeDays: 30,
    incoterms: ["FOB"],
    exportMarkets: ["US", "EU"],
    ...over,
  };
}

export { db, memberOf };
