// BUY-01..06: the caller's buyer company profile and its ship-to / bill-to addresses (WF-029 Company, Contact info and
// Addresses tabs).
// - Ownership: always the caller's own buyer company (one buyer membership per user, BR-ACC-05); another company's
//   address is 404.
// - BR-ACC-14 (approved): only the Owner writes (`buyer.company.manage`, checked by the route); Manager and Viewer read.
// - BR-ACC-15 (approved): at most one default per address type. The partial unique index `addresses_default_uq` backs
//   it; a write that sets a default clears the previous one in the same transaction (audit `address.default_changed`).
//   Address writes lock the company row first, so concurrent "make default" calls serialise instead of failing on the
//   index.
// - ADR-005 / BR-GEN-12 (approved): BuyerCompany and Address carry `version`; a stale version is 409 `stale_version`.
import type { DbOrTx, Prisma } from "@tenzen/db";
import { can, type AddressCreateInput, type AddressUpdateInput, type BuyerCompanyUpdateInput } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { now } from "../clock";
import { bumpVersion, staleVersion, versionedUpdate } from "../concurrency";
import { db } from "../db";
import { notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { offsetCursor, readOffset } from "./paging";
import { buyerMembership } from "./team";

type CompanyRow = Prisma.BuyerCompanyGetPayload<object>;
type AddressRow = Prisma.AddressGetPayload<object>;

// ---- BUY-01 / BUY-02 ------------------------------------------------------------------------------------------------

function companyDto(c: CompanyRow, canEdit: boolean) {
  return {
    id: c.publicId,
    name: c.name,
    businessType: c.businessType,
    industry: c.industry,
    website: c.website,
    size: c.size,
    country: c.country,
    region: c.region,
    // Onboarding (ONB-01) always sets these; companies created before M0 onboarding may lack them.
    city: c.city ?? "",
    address: c.address,
    contactName: c.contactName ?? "",
    contactJobTitle: c.contactJobTitle,
    contactPhone: c.contactPhone ?? "",
    contactEmail: c.contactEmail ?? "",
    annualVolumeRange: c.annualVolumeRange,
    sourcingCategoryIds: c.sourcingCategories,
    targetMarkets: c.targetMarkets,
    version: c.version,
    canEdit,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

const canEditCompany = (ctx: SessionContext, companyId: string) =>
  can(ctx.principal, "buyer.company.manage", { buyerCompanyId: companyId });

async function loadCompany(tx: DbOrTx, id: string): Promise<CompanyRow> {
  const c = await tx.buyerCompany.findFirst({ where: { id, deletedAt: null } });
  if (!c) throw notFound("Buyer company");
  return c;
}

export async function getBuyerCompany(ctx: SessionContext) {
  const m = buyerMembership(ctx);
  return companyDto(await loadCompany(db(), m.companyId), canEditCompany(ctx, m.companyId));
}

/** Body field → column. `sourcingCategoryIds` is stored as `sourcing_categories`. */
const COMPANY_FIELDS = {
  name: "name",
  businessType: "businessType",
  industry: "industry",
  website: "website",
  size: "size",
  country: "country",
  region: "region",
  city: "city",
  address: "address",
  contactName: "contactName",
  contactJobTitle: "contactJobTitle",
  contactPhone: "contactPhone",
  contactEmail: "contactEmail",
  annualVolumeRange: "annualVolumeRange",
  sourcingCategoryIds: "sourcingCategories",
  targetMarkets: "targetMarkets",
} as const satisfies Record<Exclude<keyof BuyerCompanyUpdateInput, "version">, keyof CompanyRow>;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export async function updateBuyerCompany(ctx: SessionContext, input: BuyerCompanyUpdateInput, meta: RequestMeta) {
  const m = buyerMembership(ctx);
  if (input.sourcingCategoryIds?.length) {
    const ids = [...new Set(input.sourcingCategoryIds)];
    const found = await db().category.count({ where: { id: { in: ids }, status: "active", visibility: "public" } });
    if (found !== ids.length || ids.length !== input.sourcingCategoryIds.length) {
      throw validationFailed([
        { path: "sourcingCategoryIds", code: "unknown_category", message: "Choose active categories from the list, each once." },
      ]);
    }
  }
  return db().$transaction(async (tx) => {
    const before = await loadCompany(tx, m.companyId);
    if (before.version !== input.version) throw staleVersion(before.version, "company profile");
    const data: Record<string, unknown> = {};
    const changedBefore: Record<string, unknown> = {};
    const changedAfter: Record<string, unknown> = {};
    for (const [field, column] of Object.entries(COMPANY_FIELDS) as [keyof typeof COMPANY_FIELDS, keyof CompanyRow][]) {
      const value = input[field];
      if (value === undefined) continue;
      if (same(before[column], value)) continue;
      data[column] = value;
      changedBefore[field] = before[column];
      changedAfter[field] = value;
    }
    if (Object.keys(data).length === 0) return companyDto(before, true);
    await versionedUpdate({
      what: "company profile",
      expected: input.version,
      update: () =>
        tx.buyerCompany.updateMany({
          where: { id: before.id, version: input.version, deletedAt: null },
          data: { ...(data as Prisma.BuyerCompanyUpdateManyMutationInput), ...bumpVersion },
        }),
      current: async () => (await tx.buyerCompany.findUnique({ where: { id: before.id }, select: { version: true } }))?.version ?? null,
    });
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "buyer_company.updated",
      entityType: "BuyerCompany",
      entityId: before.id,
      entityPublicId: before.publicId,
      before: { ...changedBefore, version: before.version },
      after: { ...changedAfter, version: before.version + 1 },
      meta,
    });
    return companyDto(await loadCompany(tx, before.id), true);
  });
}

// ---- BUY-03..06 addresses --------------------------------------------------------------------------------------------

export function addressDto(a: AddressRow) {
  return {
    id: a.id,
    version: a.version,
    type: a.type,
    label: a.label,
    contactName: a.contactName,
    contactPhone: a.contactPhone,
    line1: a.line1,
    line2: a.line2,
    city: a.city,
    region: a.region,
    postcode: a.postcode,
    country: a.country,
    isDefault: a.isDefault,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

/** Snapshot for audit rows (no ids or timestamps). */
function addressSnapshot(a: AddressRow) {
  return {
    type: a.type,
    label: a.label,
    contactName: a.contactName,
    contactPhone: a.contactPhone,
    line1: a.line1,
    line2: a.line2,
    city: a.city,
    region: a.region,
    postcode: a.postcode,
    country: a.country,
    isDefault: a.isDefault,
    version: a.version,
  };
}

export async function listBuyerAddresses(
  ctx: SessionContext,
  q: { type?: "ship_to" | "bill_to"; cursor?: string; limit: number },
) {
  const m = buyerMembership(ctx);
  const offset = readOffset(q.cursor);
  const rows = await db().address.findMany({
    where: { buyerCompanyId: m.companyId, deletedAt: null, ...(q.type ? { type: q.type } : {}) },
    orderBy: [{ isDefault: "desc" }, { label: "asc" }, { id: "asc" }],
    skip: offset,
    take: q.limit + 1,
  });
  return {
    items: rows.slice(0, q.limit).map(addressDto),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

/** Serialises address writes of one company (BR-ACC-15 default switch). */
async function lockCompany(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM buyer_companies WHERE id = ${companyId}::uuid AND deleted_at IS NULL FOR UPDATE`;
  if (rows.length === 0) throw notFound("Buyer company");
}

/**
 * BR-ACC-15: clears the current default of `type` (other than `exceptId`) and writes `address.default_changed` for it.
 * The cleared row's version moves too, so a client holding it sees the change.
 */
async function clearDefault(
  tx: Prisma.TransactionClient,
  ctx: SessionContext,
  company: { id: string; publicId: string },
  type: "ship_to" | "bill_to",
  exceptId: string | null,
  newDefaultId: string,
  meta: RequestMeta,
): Promise<void> {
  const prev = await tx.address.findFirst({
    where: { buyerCompanyId: company.id, type, isDefault: true, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
  });
  if (!prev) return;
  await tx.address.update({ where: { id: prev.id }, data: { isDefault: false, ...bumpVersion } });
  await audit(tx, {
    actor: actorOf(ctx, "buyer"),
    action: "address.default_changed",
    entityType: "Address",
    entityId: prev.id,
    entityPublicId: company.publicId,
    before: { type, isDefault: true, version: prev.version },
    after: { type, isDefault: false, version: prev.version + 1, newDefaultId },
    meta,
  });
}

export async function createBuyerAddress(ctx: SessionContext, input: AddressCreateInput, meta: RequestMeta) {
  const m = buyerMembership(ctx);
  const company = { id: m.companyId, publicId: m.companyPublicId };
  return db().$transaction(async (tx) => {
    await lockCompany(tx, company.id);
    const isDefault = input.isDefault === true;
    const created = await tx.address.create({
      data: {
        buyerCompanyId: company.id,
        type: input.type,
        label: input.label,
        contactName: input.contactName ?? null,
        contactPhone: input.contactPhone ?? null,
        line1: input.line1,
        line2: input.line2 ?? null,
        city: input.city,
        region: input.region ?? null,
        postcode: input.postcode ?? null,
        country: input.country,
        // Set after the previous default is cleared (the partial unique index allows one per type).
        isDefault: false,
      },
    });
    let row = created;
    if (isDefault) {
      await clearDefault(tx, ctx, company, input.type, created.id, created.id, meta);
      row = await tx.address.update({ where: { id: created.id }, data: { isDefault: true } });
    }
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "address.created",
      entityType: "Address",
      entityId: row.id,
      entityPublicId: company.publicId,
      after: addressSnapshot(row),
      meta,
    });
    return addressDto(row);
  });
}

async function loadAddress(tx: DbOrTx, companyId: string, id: string): Promise<AddressRow> {
  const a = await tx.address.findFirst({ where: { id, buyerCompanyId: companyId, deletedAt: null } });
  if (!a) throw notFound("Address");
  return a;
}

const ADDRESS_FIELDS = [
  "type",
  "label",
  "contactName",
  "contactPhone",
  "line1",
  "line2",
  "city",
  "region",
  "postcode",
  "country",
  "isDefault",
] as const satisfies readonly Exclude<keyof AddressUpdateInput, "version">[];

export async function updateBuyerAddress(ctx: SessionContext, id: string, input: AddressUpdateInput, meta: RequestMeta) {
  const m = buyerMembership(ctx);
  const company = { id: m.companyId, publicId: m.companyPublicId };
  return db().$transaction(async (tx) => {
    await lockCompany(tx, company.id);
    const before = await loadAddress(tx, company.id, id);
    if (before.version !== input.version) throw staleVersion(before.version, "address");
    const data: Record<string, unknown> = {};
    for (const f of ADDRESS_FIELDS) {
      const v = input[f];
      if (v === undefined || same(before[f], v)) continue;
      data[f] = v;
    }
    if (Object.keys(data).length === 0) return addressDto(before);
    const type = (data.type as AddressRow["type"] | undefined) ?? before.type;
    // A default stays the default of its (new) type unless the body says otherwise; making it the default clears the
    // other default of that type first (BR-ACC-15).
    const willBeDefault = (data.isDefault as boolean | undefined) ?? before.isDefault;
    if (willBeDefault) await clearDefault(tx, ctx, company, type, before.id, before.id, meta);
    await versionedUpdate({
      what: "address",
      expected: input.version,
      update: () =>
        tx.address.updateMany({
          where: { id: before.id, version: input.version, deletedAt: null },
          data: { ...(data as Prisma.AddressUpdateManyMutationInput), isDefault: willBeDefault, ...bumpVersion },
        }),
      current: async () => (await tx.address.findUnique({ where: { id: before.id }, select: { version: true } }))?.version ?? null,
    });
    const row = await loadAddress(tx, company.id, before.id);
    const changed = Object.keys(data);
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "address.updated",
      entityType: "Address",
      entityId: row.id,
      entityPublicId: company.publicId,
      before: { ...Object.fromEntries(changed.map((k) => [k, before[k as keyof AddressRow]])), version: before.version },
      after: { ...Object.fromEntries(changed.map((k) => [k, row[k as keyof AddressRow]])), version: row.version },
      meta,
    });
    return addressDto(row);
  });
}

/** BUY-06: soft delete; a deleted default leaves its type without a default (no automatic promotion). */
export async function deleteBuyerAddress(ctx: SessionContext, id: string, version: number, meta: RequestMeta) {
  const m = buyerMembership(ctx);
  await db().$transaction(async (tx) => {
    await lockCompany(tx, m.companyId);
    const before = await loadAddress(tx, m.companyId, id);
    await versionedUpdate({
      what: "address",
      expected: version,
      update: () =>
        tx.address.updateMany({
          where: { id: before.id, version, deletedAt: null },
          // addresses_default_deleted_ck: a deleted row is never the default.
          data: { deletedAt: now(), isDefault: false, ...bumpVersion },
        }),
      current: async () => {
        const r = await tx.address.findFirst({ where: { id: before.id, deletedAt: null }, select: { version: true } });
        return r?.version ?? null;
      },
    });
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "address.deleted",
      entityType: "Address",
      entityId: before.id,
      entityPublicId: m.companyPublicId,
      before: addressSnapshot(before),
      after: { deleted: true, version: before.version + 1 },
      meta,
    });
  });
}
