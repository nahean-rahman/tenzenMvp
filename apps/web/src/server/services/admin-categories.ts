// ACAT-01..08 (WF-065): the category taxonomy editor. Cross-tenant console (`admin.categories.manage`: Super Admin,
// Moderator). Rules:
// - ADR-005 optimistic concurrency: ACAT-03 / ACAT-07 bodies and the ACAT-08 query carry `version`; every write bumps
//   it (reorder and merge bump the rows they move), stale → 409 `stale_version` with details.currentVersion,
// - status changes (archive, merge) only through transition() with the category machine (409 on illegal moves),
// - BR-CAT-02 / BR-CAT-07 (strictest reading, B-52): archive is blocked while live products or an active
//   sub-category remain (409 `in_use`); a merge target must be active, not the source and not under the source,
// - BR-CAT-05 (proposed, B-52): ACAT-08 delete is served only while FF_CATEGORY_DELETE is on (404 otherwise) and only
//   for a category without products (any status) and without sub-categories,
// - API visibility `visible` | `hidden` is stored as `public` | `hidden` (category_visibility).
import { randomUUID } from "node:crypto";
import { Prisma, type DbOrTx } from "@tenzen/db";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { bumpVersion, staleVersion, versionedUpdate } from "../concurrency";
import { now } from "../clock";
import { db } from "../db";
import { conflict, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";

type CategoryRow = Prisma.CategoryGetPayload<{ include: { attributes: true } }>;
type Visibility = "visible" | "hidden";
const toDbVisibility = (v: Visibility) => (v === "visible" ? "public" : "hidden");
const toApiVisibility = (v: "public" | "hidden"): Visibility => (v === "public" ? "visible" : "hidden");

/** Products that count as "live" for BR-CAT-02 (published listings). */
const LIVE_STATUSES = ["approved"] as const;

interface Counts {
  products: Map<string, number>;
  live: Map<string, number>;
}

async function productCounts(tx: DbOrTx, ids?: string[]): Promise<Counts> {
  const where = ids ? Prisma.sql`WHERE category_id = ANY(${ids}::uuid[])` : Prisma.empty;
  const rows = await tx.$queryRaw<{ category_id: string; n: bigint; live: bigint }[]>`
    SELECT category_id, count(*) FILTER (WHERE deleted_at IS NULL) AS n,
           count(*) FILTER (WHERE deleted_at IS NULL AND status::text = ANY(${[...LIVE_STATUSES]}::text[])) AS live
    FROM products ${where} GROUP BY category_id`;
  return {
    products: new Map(rows.map((r) => [r.category_id, Number(r.n)])),
    live: new Map(rows.map((r) => [r.category_id, Number(r.live)])),
  };
}

export interface AdminCategoryDto {
  id: string;
  version: number;
  slug: string;
  name: string;
  parentId: string | null;
  position: number;
  icon: string | null;
  imageUploadId: string | null;
  description: string | null;
  hsHint: string | null;
  visibility: Visibility;
  status: "active" | "archived";
  productCount: number;
  liveProductCount: number;
  attributes: {
    id: string;
    key: string;
    name: string;
    type: string;
    options: string[];
    unit: string | null;
    required: boolean;
    filterable: boolean;
    showOnCard: boolean;
    position: number;
  }[];
  children: AdminCategoryDto[];
}

function nodeDto(c: CategoryRow, counts: Counts, children: AdminCategoryDto[] = []): AdminCategoryDto {
  return {
    id: c.id,
    version: c.version,
    slug: c.slug,
    name: c.name,
    parentId: c.parentId,
    position: c.position,
    icon: c.icon,
    imageUploadId: c.imageUploadId,
    description: c.description,
    hsHint: c.hsHint,
    visibility: toApiVisibility(c.visibility),
    status: c.status,
    productCount: counts.products.get(c.id) ?? 0,
    liveProductCount: counts.live.get(c.id) ?? 0,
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
    children,
  };
}

const ORDER = [{ position: "asc" as const }, { name: "asc" as const }, { id: "asc" as const }];

function buildTree(rows: CategoryRow[], counts: Counts, rootIds?: Set<string>): AdminCategoryDto[] {
  const present = new Set(rows.map((r) => r.id));
  const byParent = new Map<string | null, CategoryRow[]>();
  for (const r of rows) {
    // A node whose parent is filtered out is shown at the top level (status filter).
    const key = r.parentId && present.has(r.parentId) ? r.parentId : null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(r);
  }
  const build = (parent: string | null, depth: number): AdminCategoryDto[] =>
    depth > 20 ? [] : (byParent.get(parent) ?? []).map((c) => nodeDto(c, counts, build(c.id, depth + 1)));
  const roots = build(null, 0);
  return rootIds ? roots.filter((r) => rootIds.has(r.id)) : roots;
}

/** ACAT-01: the full tree including hidden and archived categories. */
export async function adminCategoryTree(status?: "active" | "archived") {
  const [rows, counts] = await Promise.all([
    db().category.findMany({ where: status ? { status } : {}, include: { attributes: true }, orderBy: ORDER }),
    productCounts(db()),
  ]);
  return { items: buildTree(rows, counts) };
}

/** One category with its sub-tree. */
async function categoryWithSubtree(tx: DbOrTx, id: string): Promise<AdminCategoryDto> {
  const all = await tx.category.findMany({ include: { attributes: true }, orderBy: ORDER });
  const ids = new Set(descendantsOf(all, id));
  ids.add(id);
  const sub = all.filter((c) => ids.has(c.id));
  const self = sub.find((c) => c.id === id);
  if (!self) throw notFound("Category");
  const counts = await productCounts(tx, [...ids]);
  const tree = buildTree(sub.map((c) => (c.id === id ? { ...c, parentId: null } : c)), counts);
  const node = tree.find((n) => n.id === id)!;
  return { ...node, parentId: self.parentId };
}

function descendantsOf(all: { id: string; parentId: string | null }[], id: string): string[] {
  const kids = new Map<string, string[]>();
  for (const c of all) if (c.parentId) kids.set(c.parentId, [...(kids.get(c.parentId) ?? []), c.id]);
  const out: string[] = [];
  const stack = [...(kids.get(id) ?? [])];
  while (stack.length) {
    const n = stack.pop()!;
    if (out.includes(n)) continue;
    out.push(n);
    stack.push(...(kids.get(n) ?? []));
  }
  return out;
}

async function findCategory(tx: DbOrTx, id: string) {
  const c = await tx.category.findUnique({ where: { id }, include: { attributes: true } });
  if (!c) throw notFound("Category");
  return c;
}

function slugify(name: string): string {
  const s = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return s || `category-${randomUUID().slice(0, 8)}`;
}

const slugTaken = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
    ? conflict("already_exists", "Another category already uses this slug.")
    : null;

const CATEGORY_ATTACH = "Category";

/**
 * ACAT-02/03 `imageUploadId`: a completed `category_image` upload (UPL-01..02, admin.categories.manage) that the caller
 * uploaded, not attached to anything else (re-sending this category's own image is fine). 422 `invalid_upload`
 * otherwise, so another staff member's or another entity's file can't be borrowed.
 */
async function assertCategoryImage(tx: DbOrTx, ctx: SessionContext, uploadId: string, categoryId: string | null): Promise<void> {
  const f = await tx.fileObject.findFirst({
    where: {
      id: uploadId,
      deletedAt: null,
      purpose: "category_image",
      status: { in: ["ready", "attached"] },
      OR: [
        { ownerId: ctx.user.id, attachedId: null },
        ...(categoryId ? [{ attachedType: CATEGORY_ATTACH, attachedId: categoryId }] : []),
      ],
    },
    select: { id: true },
  });
  if (!f) {
    throw validationFailed([{ path: "imageUploadId", code: "invalid_upload", message: "Upload the image again and use the new upload." }]);
  }
}

/** Keeps exactly `keep` attached to the category as its image (UPL-09 serves it while the category is public). */
async function syncCategoryImage(tx: DbOrTx, categoryId: string, keep: string | null): Promise<void> {
  await tx.fileObject.updateMany({
    where: { attachedType: CATEGORY_ATTACH, attachedId: categoryId, ...(keep ? { id: { not: keep } } : {}) },
    data: { attachedType: null, attachedId: null, status: "ready" },
  });
  if (keep) {
    await tx.fileObject.updateMany({
      where: { id: keep },
      data: { attachedType: CATEGORY_ATTACH, attachedId: categoryId, status: "attached" },
    });
  }
}

async function assertParent(tx: DbOrTx, parentId: string | null | undefined): Promise<void> {
  if (!parentId) return;
  const p = await tx.category.findUnique({ where: { id: parentId }, select: { status: true } });
  if (!p) throw validationFailed([{ path: "parentId", code: "not_found", message: "The parent category does not exist." }]);
  if (p.status !== "active") throw validationFailed([{ path: "parentId", code: "parent_archived", message: "Choose an active parent category." }]);
}

// ---- ACAT-02 ---------------------------------------------------------------------------------------------------

export async function createCategory(
  ctx: SessionContext,
  input: { name: string; slug?: string; parentId?: string | null; icon?: string; imageUploadId?: string; description?: string; hsHint?: string; visibility?: Visibility },
  meta: RequestMeta,
) {
  try {
    return await db().$transaction(async (tx) => {
      await assertParent(tx, input.parentId);
      if (input.imageUploadId) await assertCategoryImage(tx, ctx, input.imageUploadId, null);
      const last = await tx.category.findFirst({ where: { parentId: input.parentId ?? null }, orderBy: { position: "desc" }, select: { position: true } });
      const row = await tx.category.create({
        data: {
          id: randomUUID(),
          name: input.name,
          slug: input.slug ?? slugify(input.name),
          parentId: input.parentId ?? null,
          position: (last?.position ?? -1) + 1,
          icon: input.icon ?? null,
          imageUploadId: input.imageUploadId ?? null,
          description: input.description ?? null,
          hsHint: input.hsHint ?? null,
          visibility: toDbVisibility(input.visibility ?? "visible"),
        },
      });
      if (input.imageUploadId) await syncCategoryImage(tx, row.id, input.imageUploadId);
      await audit(tx, {
        actor: actorOf(ctx),
        action: "category.created",
        entityType: "Category",
        entityId: row.id,
        after: {
          name: row.name,
          slug: row.slug,
          parentId: row.parentId,
          visibility: input.visibility ?? "visible",
          position: row.position,
          ...(row.imageUploadId ? { imageUploadId: row.imageUploadId } : {}),
        },
        meta,
      });
      return categoryWithSubtree(tx, row.id);
    });
  } catch (e) {
    throw slugTaken(e) ?? e;
  }
}

// ---- ACAT-03 ---------------------------------------------------------------------------------------------------

export async function updateCategory(
  ctx: SessionContext,
  id: string,
  input: {
    version: number;
    name?: string;
    slug?: string;
    parentId?: string | null;
    icon?: string | null;
    imageUploadId?: string | null;
    description?: string | null;
    hsHint?: string | null;
    visibility?: Visibility;
  },
  meta: RequestMeta,
) {
  try {
    return await db().$transaction(async (tx) => {
      const c = await findCategory(tx, id);
      if (c.version !== input.version) throw staleVersion(c.version, "category");
      const imageChanged = input.imageUploadId !== undefined && input.imageUploadId !== c.imageUploadId;
      if (imageChanged && input.imageUploadId) await assertCategoryImage(tx, ctx, input.imageUploadId, id);
      const data: Prisma.CategoryUncheckedUpdateManyInput = {};
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const set = <K extends "name" | "slug" | "icon" | "description" | "hsHint">(k: K, v: string | null | undefined) => {
        if (v === undefined || v === c[k]) return;
        before[k] = c[k];
        after[k] = v;
        (data as Record<string, unknown>)[k] = v;
      };
      set("name", input.name);
      set("slug", input.slug);
      set("icon", input.icon);
      set("description", input.description);
      set("hsHint", input.hsHint);
      if (imageChanged) {
        before.imageUploadId = c.imageUploadId;
        after.imageUploadId = input.imageUploadId;
        data.imageUploadId = input.imageUploadId;
      }
      if (input.visibility !== undefined && toDbVisibility(input.visibility) !== c.visibility) {
        before.visibility = toApiVisibility(c.visibility);
        after.visibility = input.visibility;
        data.visibility = toDbVisibility(input.visibility);
      }
      if (input.parentId !== undefined && input.parentId !== c.parentId) {
        if (input.parentId) {
          const all = await tx.category.findMany({ select: { id: true, parentId: true } });
          if (input.parentId === id || descendantsOf(all, id).includes(input.parentId)) {
            throw conflict("invalid_state_transition", "A category can't be moved under itself or one of its sub-categories.", {
              currentStatus: c.status,
              attemptedAction: "move",
            });
          }
        }
        await assertParent(tx, input.parentId);
        const last = await tx.category.findFirst({ where: { parentId: input.parentId, id: { not: id } }, orderBy: { position: "desc" }, select: { position: true } });
        before.parentId = c.parentId;
        after.parentId = input.parentId;
        data.parentId = input.parentId;
        data.position = (last?.position ?? -1) + 1;
      }
      await versionedUpdate({
        what: "category",
        expected: input.version,
        update: () => tx.category.updateMany({ where: { id, version: input.version }, data: { ...data, ...bumpVersion } }),
        current: async () => (await tx.category.findUnique({ where: { id }, select: { version: true } }))?.version ?? null,
      });
      if (imageChanged) await syncCategoryImage(tx, id, input.imageUploadId ?? null);
      await audit(tx, {
        actor: actorOf(ctx),
        action: "category.updated",
        entityType: "Category",
        entityId: id,
        before: { ...before, version: c.version },
        after: { ...after, version: c.version + 1 },
        meta,
      });
      return categoryWithSubtree(tx, id);
    });
  } catch (e) {
    throw slugTaken(e) ?? e;
  }
}

// ---- ACAT-04 ---------------------------------------------------------------------------------------------------

export async function reorderCategories(ctx: SessionContext, input: { parentId: string | null; orderedIds: string[] }, meta: RequestMeta) {
  return db().$transaction(async (tx) => {
    // Serialise taxonomy reorders (positions of one sibling list are rewritten as a whole).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('category-reorder'))`;
    await assertParent(tx, input.parentId);
    const all = await tx.category.findMany({ select: { id: true, parentId: true, position: true, name: true, version: true } });
    const byId = new Map(all.map((c) => [c.id, c]));
    const missing = input.orderedIds.filter((x) => !byId.has(x));
    if (missing.length) {
      throw validationFailed(missing.map((m) => ({ path: "orderedIds", code: "not_found", message: `Category ${m} does not exist.` })));
    }
    if (input.parentId) {
      const blocked = input.orderedIds.filter((x) => x === input.parentId || descendantsOf(all, x).includes(input.parentId!));
      if (blocked.length) {
        throw conflict("invalid_state_transition", "A category can't be moved under itself or one of its sub-categories.", { attemptedAction: "move" });
      }
    }
    const listed = new Set(input.orderedIds);
    // Siblings not named keep their relative order after the listed ones.
    const rest = all
      .filter((c) => c.parentId === input.parentId && !listed.has(c.id))
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
    const order = [...input.orderedIds, ...rest.map((r) => r.id)];
    const changes: { id: string; from: { parentId: string | null; position: number }; to: { parentId: string | null; position: number } }[] = [];
    for (const [position, cid] of order.entries()) {
      const c = byId.get(cid)!;
      if (c.parentId === input.parentId && c.position === position) continue;
      await tx.category.update({ where: { id: cid }, data: { parentId: input.parentId, position, ...bumpVersion } });
      changes.push({ id: cid, from: { parentId: c.parentId, position: c.position }, to: { parentId: input.parentId, position } });
    }
    if (changes.length) {
      await audit(tx, {
        actor: actorOf(ctx),
        action: "category.reordered",
        entityType: "Category",
        entityId: input.parentId,
        before: { order: all.filter((c) => c.parentId === input.parentId).sort((a, b) => a.position - b.position).map((c) => c.id) },
        after: { parentId: input.parentId, order },
        metadata: { changes },
        meta,
      });
    }
    const items: AdminCategoryDto[] = [];
    for (const cid of order) items.push(await categoryWithSubtree(tx, cid));
    return { items };
  });
}

// ---- ACAT-05 / ACAT-06 -----------------------------------------------------------------------------------------

async function activeChildren(tx: DbOrTx, id: string) {
  return tx.category.count({ where: { parentId: id, status: "active" } });
}

export async function mergeCategory(ctx: SessionContext, id: string, input: { targetCategoryId: string; reason: string }, meta: RequestMeta) {
  return db().$transaction(async (tx) => {
    // Lock source and target rows (stable order) so concurrent merges / archives / product moves serialise.
    const ids = [id, input.targetCategoryId].sort();
    await tx.$queryRaw`SELECT id FROM categories WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
    const source = await findCategory(tx, id);
    const target = await tx.category.findUnique({ where: { id: input.targetCategoryId }, select: { id: true, status: true, name: true, slug: true } });
    if (!target) throw validationFailed([{ path: "targetCategoryId", code: "not_found", message: "The target category does not exist." }]);
    const all = await tx.category.findMany({ select: { id: true, parentId: true } });
    if (target.id === source.id || descendantsOf(all, source.id).includes(target.id)) {
      throw conflict("invalid_state_transition", "Merge into a category outside this one.", { currentStatus: source.status, attemptedAction: "merge" });
    }
    if (target.status !== "active") {
      throw conflict("invalid_state_transition", "The target category is archived. Choose an active category.", { currentStatus: target.status, attemptedAction: "merge" });
    }
    const kids = await activeChildren(tx, source.id);
    if (kids > 0) {
      throw conflict("in_use", "Move or archive its active sub-categories first.", { activeChildren: kids, liveProducts: 0 });
    }
    await transition(tx, {
      entity: "category",
      entityId: source.id,
      from: source.status,
      to: "archived",
      action: "merge",
      actor: actorOf(ctx),
      after: { mergedInto: target.id },
      metadata: { reason: input.reason, targetCategoryId: target.id },
      meta,
    });
    const products = await tx.product.findMany({ where: { categoryId: source.id }, select: { id: true, publicId: true } });
    if (products.length) {
      await tx.product.updateMany({ where: { categoryId: source.id }, data: { categoryId: target.id } });
      for (const p of products) {
        await audit(tx, {
          actor: actorOf(ctx),
          action: "product.category_reassigned",
          entityType: "Product",
          entityId: p.id,
          entityPublicId: p.publicId,
          before: { categoryId: source.id },
          after: { categoryId: target.id },
          metadata: { via: "category.merged", reason: input.reason },
          meta,
        });
      }
    }
    await tx.category.update({ where: { id: source.id }, data: { status: "archived", archivedAt: now(), ...bumpVersion } });
    await tx.category.update({ where: { id: target.id }, data: bumpVersion });
    return {
      source: await categoryWithSubtree(tx, source.id),
      target: await categoryWithSubtree(tx, target.id),
      movedProducts: products.length,
    };
  });
}

export async function archiveCategory(ctx: SessionContext, id: string, reason: string, meta: RequestMeta) {
  return db().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM categories WHERE id = ${id}::uuid FOR UPDATE`;
    const c = await findCategory(tx, id);
    const [counts, kids] = await Promise.all([productCounts(tx, [id]), activeChildren(tx, id)]);
    const live = counts.live.get(id) ?? 0;
    if (c.status === "active" && (live > 0 || kids > 0)) {
      throw conflict("in_use", "Move its live products (Merge) and archive its active sub-categories first.", {
        liveProducts: live,
        activeChildren: kids,
      });
    }
    await transition(tx, {
      entity: "category",
      entityId: id,
      from: c.status,
      to: "archived",
      action: "archive",
      actor: actorOf(ctx),
      metadata: { reason },
      meta,
    });
    await tx.category.update({ where: { id }, data: { status: "archived", archivedAt: now(), ...bumpVersion } });
    return categoryWithSubtree(tx, id);
  });
}

// ---- ACAT-07 ---------------------------------------------------------------------------------------------------

export async function setCategoryAttributes(
  ctx: SessionContext,
  id: string,
  input: {
    version: number;
    attributes: { key: string; name: string; type: "text" | "number" | "select" | "multiselect" | "unit"; options?: string[]; unit?: string; required?: boolean; filterable?: boolean; showOnCard?: boolean }[];
  },
  meta: RequestMeta,
) {
  return db().$transaction(async (tx) => {
    const c = await findCategory(tx, id);
    await versionedUpdate({
      what: "category",
      expected: input.version,
      update: () => tx.category.updateMany({ where: { id, version: input.version }, data: bumpVersion }),
      current: async () => (await tx.category.findUnique({ where: { id }, select: { version: true } }))?.version ?? null,
    });
    const keep = input.attributes.map((a) => a.key);
    // Removing a definition keeps stored product values (products.attributes is untouched).
    await tx.categoryAttribute.deleteMany({ where: { categoryId: id, key: { notIn: keep } } });
    for (const [position, a] of input.attributes.entries()) {
      const data = {
        name: a.name,
        type: a.type,
        options: a.options ?? [],
        unit: a.unit ?? null,
        required: a.required ?? false,
        filterable: a.filterable ?? false,
        showOnCard: a.showOnCard ?? false,
        position,
      };
      await tx.categoryAttribute.upsert({
        where: { categoryId_key: { categoryId: id, key: a.key } },
        create: { id: randomUUID(), categoryId: id, key: a.key, ...data },
        update: data,
      });
    }
    await audit(tx, {
      actor: actorOf(ctx),
      action: "category.attributes_set",
      entityType: "Category",
      entityId: id,
      before: { version: c.version, attributes: c.attributes.map((a) => a.key) },
      after: { version: c.version + 1, attributes: keep },
      meta,
    });
    return categoryWithSubtree(tx, id);
  });
}

// ---- ACAT-08 (FF_CATEGORY_DELETE) --------------------------------------------------------------------------------

export async function deleteCategory(ctx: SessionContext, id: string, version: number, meta: RequestMeta) {
  await db().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM categories WHERE id = ${id}::uuid FOR UPDATE`;
    const c = await findCategory(tx, id);
    if (c.version !== version) throw staleVersion(c.version, "category");
    const [products, children] = await Promise.all([
      // "No products in any status": soft-deleted rows still reference the category (FK RESTRICT).
      tx.product.count({ where: { categoryId: id } }),
      tx.category.count({ where: { parentId: id } }),
    ]);
    if (products > 0 || children > 0) {
      throw conflict("in_use", "Only an unused category can be deleted. Archive it instead.", { products, children });
    }
    const r = await tx.category.deleteMany({ where: { id, version } });
    if (r.count !== 1) throw staleVersion((await tx.category.findUnique({ where: { id }, select: { version: true } }))?.version ?? version, "category");
    await audit(tx, {
      actor: actorOf(ctx),
      action: "category.deleted",
      entityType: "Category",
      entityId: id,
      before: { name: c.name, slug: c.slug, parentId: c.parentId, status: c.status, version: c.version, attributes: c.attributes.map((a) => a.key) },
      after: { deleted: true },
      meta,
    });
  });
}
