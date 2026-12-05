// HS-01..07 (WF-066 HS code mapping, D-10 FF_HS_CODE_MAPPING; BR-CAT-04 proposed: informational duty notes, not
// tariff advice) and HS-06 suggestions for the product form (WF-040/041). The flag gate lives in the routes.
import { type Prisma, type DbOrTx } from "@tenzen/db";
import { hsCodeImportRowSchema, type categoryHsCodesSchema, type hsCodeCreateSchema, type hsCodeImportSchema, type hsCodeUpdateSchema } from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, type RequestMeta } from "../audit";
import { db } from "../db";
import { conflict, notFound, validationFailed, zodIssues } from "../http/errors";
import type { SessionContext } from "../session";
import { offsetCursor, readOffset } from "./paging";
import { containsText, startsWithText } from "./like";

type HsRow = Prisma.HsCodeGetPayload<{ include: { categories: { select: { categoryId: true } } } }>;
const hsInclude = { categories: { select: { categoryId: true } } } as const;

const digitsOf = (code: string) => code.replace(/\./g, "");
const levelOf = (code: string): "heading" | "subheading" => (digitsOf(code).length <= 4 ? "heading" : "subheading");

export function hsCodeDto(h: HsRow) {
  return {
    id: h.id,
    code: h.code,
    description: h.description,
    notes: h.notes,
    dutyNotes: { eu: h.dutyNotesEu, us: h.dutyNotesUs },
    categoryIds: h.categories.map((c) => c.categoryId),
    createdAt: h.createdAt.toISOString(),
    updatedAt: h.updatedAt.toISOString(),
  };
}

async function findByCode(tx: DbOrTx, code: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM hs_codes WHERE replace(code, '.', '') = ${digitsOf(code)} LIMIT 1`;
  return rows[0]?.id ?? null;
}

async function parentIdFor(tx: DbOrTx, code: string): Promise<string | null> {
  const d = digitsOf(code);
  if (d.length <= 4) return null;
  return findByCode(tx, d.slice(0, 4));
}

async function assertCategories(tx: DbOrTx, ids: string[], path = "categoryIds"): Promise<void> {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const n = await tx.category.count({ where: { id: { in: unique } } });
  if (n !== unique.length) throw validationFailed([{ path, code: "invalid_category", message: "Pick existing categories." }]);
}

// ---- HS-06 / HS-01 ------------------------------------------------------------------------------------------------

function searchWhere(q?: string, categoryId?: string): Prisma.HsCodeWhereInput {
  return {
    ...(categoryId ? { categories: { some: { categoryId } } } : {}),
    ...(q
      ? {
          OR: [
            { code: startsWithText(q.trim()) },
            { code: startsWithText(digitsOf(q.trim())) },
            { description: containsText(q.trim()) },
          ],
        }
      : {}),
  };
}

export async function searchHsCodes(q: { q?: string; categoryId?: string; limit: number }) {
  const rows = await db().hsCode.findMany({ where: searchWhere(q.q, q.categoryId), include: hsInclude, orderBy: [{ code: "asc" }], take: q.limit });
  return { items: rows.map(hsCodeDto) };
}

export async function adminListHsCodes(q: { q?: string; categoryId?: string; cursor?: string; limit: number }) {
  const offset = readOffset(q.cursor);
  const rows = await db().hsCode.findMany({
    where: searchWhere(q.q, q.categoryId),
    include: hsInclude,
    orderBy: [{ code: "asc" }, { id: "asc" }],
    skip: offset,
    take: q.limit + 1,
  });
  return { items: rows.slice(0, q.limit).map(hsCodeDto), nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null };
}

// ---- HS-02..04 ----------------------------------------------------------------------------------------------------

export async function createHsCode(ctx: SessionContext, input: z.infer<typeof hsCodeCreateSchema>, meta: RequestMeta) {
  return db().$transaction(async (tx) => {
    if (await findByCode(tx, input.code)) throw conflict("hs_code_exists", `HS code ${input.code} already exists.`);
    await assertCategories(tx, input.categoryIds ?? []);
    const h = await tx.hsCode.create({
      data: {
        code: input.code,
        level: levelOf(input.code),
        description: input.description,
        notes: input.notes ?? null,
        dutyNotesEu: input.dutyNotes?.eu ?? null,
        dutyNotesUs: input.dutyNotes?.us ?? null,
        parentId: await parentIdFor(tx, input.code),
        categories: { create: [...new Set(input.categoryIds ?? [])].map((categoryId) => ({ categoryId })) },
      },
      include: hsInclude,
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "hs_code.created",
      entityType: "HsCode",
      entityId: h.id,
      after: { code: h.code, description: h.description, categoryIds: input.categoryIds ?? [] },
      meta,
    });
    return hsCodeDto(h);
  });
}

export async function updateHsCode(ctx: SessionContext, id: string, input: z.infer<typeof hsCodeUpdateSchema>, meta: RequestMeta) {
  return db().$transaction(async (tx) => {
    const h = await tx.hsCode.findUnique({ where: { id }, include: hsInclude });
    if (!h) throw notFound("HS code");
    if (input.categoryIds) await assertCategories(tx, input.categoryIds);
    const data: Prisma.HsCodeUpdateInput = {};
    if (input.description !== undefined) data.description = input.description;
    if (input.notes !== undefined) data.notes = input.notes;
    if (input.dutyNotes?.eu !== undefined) data.dutyNotesEu = input.dutyNotes.eu;
    if (input.dutyNotes?.us !== undefined) data.dutyNotesUs = input.dutyNotes.us;
    await tx.hsCode.update({ where: { id }, data });
    if (input.categoryIds) {
      await tx.categoryHsCode.deleteMany({ where: { hsCodeId: id } });
      await tx.categoryHsCode.createMany({ data: [...new Set(input.categoryIds)].map((categoryId) => ({ categoryId, hsCodeId: id })) });
    }
    const after = await tx.hsCode.findUniqueOrThrow({ where: { id }, include: hsInclude });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "hs_code.updated",
      entityType: "HsCode",
      entityId: id,
      before: { description: h.description, dutyNotes: { eu: h.dutyNotesEu, us: h.dutyNotesUs }, categoryIds: h.categories.map((c) => c.categoryId) },
      after: { description: after.description, dutyNotes: { eu: after.dutyNotesEu, us: after.dutyNotesUs }, categoryIds: after.categories.map((c) => c.categoryId) },
      meta,
    });
    return hsCodeDto(after);
  });
}

export async function deleteHsCode(ctx: SessionContext, id: string, meta: RequestMeta): Promise<void> {
  await db().$transaction(async (tx) => {
    const h = await tx.hsCode.findUnique({ where: { id }, include: hsInclude });
    if (!h) throw notFound("HS code");
    // Category links cascade; products keep their data and lose only the optional HS code (BR-PRD-15).
    const products = await tx.product.count({ where: { hsCodeId: id } });
    await tx.hsCode.delete({ where: { id } });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "hs_code.deleted",
      entityType: "HsCode",
      entityId: id,
      before: { code: h.code, description: h.description, categoryIds: h.categories.map((c) => c.categoryId) },
      metadata: { productsCleared: products },
      meta,
    });
  });
}

// ---- HS-05 --------------------------------------------------------------------------------------------------------

// AdminCategory for the HS-05 response: the category with its sub-tree (same shape as ACAT-01 nodes). Kept local so
// this lane does not depend on the category-admin service; visibility `public` is shown as `visible`.
type CatRow = Prisma.CategoryGetPayload<{ include: { attributes: true } }>;

async function adminCategoryNode(tx: DbOrTx, categoryId: string) {
  const all = await tx.category.findMany({ include: { attributes: true }, orderBy: [{ position: "asc" }, { name: "asc" }, { id: "asc" }] });
  const counts = await tx.$queryRaw<{ category_id: string; n: bigint; live: bigint }[]>`
    SELECT category_id, count(*) FILTER (WHERE deleted_at IS NULL) AS n,
           count(*) FILTER (WHERE deleted_at IS NULL AND status = 'approved') AS live
    FROM products GROUP BY category_id`;
  const byId = new Map(counts.map((c) => [c.category_id, c]));
  const children = new Map<string, CatRow[]>();
  for (const c of all) if (c.parentId) children.set(c.parentId, [...(children.get(c.parentId) ?? []), c]);
  type Node = ReturnType<typeof base> & { children: Node[] };
  const base = (c: CatRow) => ({
    id: c.id,
    version: c.version,
    slug: c.slug,
    name: c.name,
    parentId: c.parentId,
    position: c.position,
    icon: c.icon,
    imageUploadId: null as string | null,
    description: c.description,
    hsHint: c.hsHint,
    visibility: c.visibility === "public" ? ("visible" as const) : ("hidden" as const),
    status: c.status,
    productCount: Number(byId.get(c.id)?.n ?? 0),
    liveProductCount: Number(byId.get(c.id)?.live ?? 0),
    attributes: [...c.attributes]
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
      .map((a) => ({
        id: a.id,
        key: a.key,
        name: a.name,
        type: a.type,
        options: a.options,
        unit: a.unit,
        required: a.required,
        filterable: a.filterable,
        showOnCard: a.showOnCard,
        position: a.position,
      })),
  });
  const build = (c: CatRow, depth: number): Node => ({ ...base(c), children: depth > 20 ? [] : (children.get(c.id) ?? []).map((x) => build(x, depth + 1)) });
  const root = all.find((c) => c.id === categoryId);
  if (!root) throw notFound("Category");
  return build(root, 0);
}

export async function setCategoryHsCodes(ctx: SessionContext, categoryId: string, input: z.infer<typeof categoryHsCodesSchema>, meta: RequestMeta) {
  await db().$transaction(async (tx) => {
    const c = await tx.category.findUnique({ where: { id: categoryId }, select: { id: true, slug: true } });
    if (!c) throw notFound("Category");
    if (input.hsCodeIds.length) {
      const n = await tx.hsCode.count({ where: { id: { in: input.hsCodeIds } } });
      if (n !== input.hsCodeIds.length) throw validationFailed([{ path: "hsCodeIds", code: "invalid_hs_code", message: "Pick existing HS codes." }]);
    }
    const before = (await tx.categoryHsCode.findMany({ where: { categoryId }, select: { hsCodeId: true } })).map((r) => r.hsCodeId);
    await tx.categoryHsCode.deleteMany({ where: { categoryId } });
    if (input.hsCodeIds.length) {
      await tx.categoryHsCode.createMany({ data: input.hsCodeIds.map((hsCodeId, i) => ({ categoryId, hsCodeId, isPrimary: i === 0 })) });
    }
    await audit(tx, {
      actor: actorOf(ctx),
      action: "category.hs_codes_set",
      entityType: "Category",
      entityId: categoryId,
      before: { hsCodeIds: before },
      after: { hsCodeIds: input.hsCodeIds },
      meta,
    });
  });
  return adminCategoryNode(db(), categoryId);
}

// ---- HS-07 --------------------------------------------------------------------------------------------------------

/** HS-07 body: rows stay unparsed at the boundary so each invalid row is reported instead of failing the request. */
export type HsImportInput = Omit<z.infer<typeof hsCodeImportSchema>, "rows"> & { rows: unknown[] };

export async function importHsCodes(ctx: SessionContext, input: HsImportInput, meta: RequestMeta) {
  const errors: { row: number; field?: string; message: string }[] = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;
  await db().$transaction(async (tx) => {
    const slugs = [
      ...new Set(
        input.rows.flatMap((r) => {
          const v = (r as { categorySlugs?: unknown } | null)?.categorySlugs;
          return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
        }),
      ),
    ];
    const cats = new Map((await tx.category.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } })).map((c) => [c.slug, c.id]));
    const seen = new Set<string>();
    for (const [i, raw] of input.rows.entries()) {
      const rowNo = i + 1;
      // Same field rules as HS-02, row by row (1-based row numbers in the report).
      const parsed = hsCodeImportRowSchema.safeParse(raw);
      if (!parsed.success) {
        for (const iss of zodIssues(parsed.error)) errors.push({ row: rowNo, field: iss.path || undefined, message: iss.message });
        continue;
      }
      const r = parsed.data;
      const key = digitsOf(r.code);
      if (seen.has(key)) {
        errors.push({ row: rowNo, field: "code", message: "This code appears twice in the file." });
        continue;
      }
      seen.add(key);
      const unknown = (r.categorySlugs ?? []).filter((s) => !cats.has(s));
      if (unknown.length) {
        errors.push({ row: rowNo, field: "categorySlugs", message: `Unknown categories: ${unknown.join(", ")}` });
        continue;
      }
      const catIds = (r.categorySlugs ?? []).map((s) => cats.get(s)!);
      const existing = await findByCode(tx, r.code);
      if (existing && input.mode === "skip_existing") {
        skipped += 1;
        continue;
      }
      if (input.dryRun) {
        if (existing) updated += 1;
        else created += 1;
        continue;
      }
      if (existing) {
        await tx.hsCode.update({
          where: { id: existing },
          data: {
            description: r.description,
            ...(r.notes !== undefined ? { notes: r.notes } : {}),
            ...(r.dutyNotes?.eu !== undefined ? { dutyNotesEu: r.dutyNotes.eu } : {}),
            ...(r.dutyNotes?.us !== undefined ? { dutyNotesUs: r.dutyNotes.us } : {}),
          },
        });
        if (catIds.length) {
          await tx.categoryHsCode.createMany({ data: catIds.map((categoryId) => ({ categoryId, hsCodeId: existing })), skipDuplicates: true });
        }
        updated += 1;
      } else {
        await tx.hsCode.create({
          data: {
            code: r.code,
            level: levelOf(r.code),
            description: r.description,
            notes: r.notes ?? null,
            dutyNotesEu: r.dutyNotes?.eu ?? null,
            dutyNotesUs: r.dutyNotes?.us ?? null,
            parentId: await parentIdFor(tx, r.code),
            categories: { create: catIds.map((categoryId) => ({ categoryId })) },
          },
        });
        created += 1;
      }
    }
    if (!input.dryRun && created + updated > 0) {
      await audit(tx, {
        actor: actorOf(ctx),
        action: "hs_code.imported",
        entityType: "HsCode",
        after: { created, updated, skipped, errors: errors.length, mode: input.mode },
        meta,
      });
    }
  });
  return { dryRun: input.dryRun, created, updated, skipped, errors };
}
