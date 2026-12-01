// Saved products and suppliers SAVE-01..03 (WF-012 `/buyer/saved`, the save heart on WF-005 / WF-006 / WF-009).
// - Ownership SELF (BR-DISC-02): saved_item.user_id = caller; another user's id is 404. Saved items belong to the user,
//   not the company. Permission `account.saved.manage` (any buyer role; supplier-only and staff 403) is checked by
//   the route wrapper.
// - Visibility (BR-DISC-02 / BR-DISC-05): items that no longer pass the public predicate are not returned; the row is
//   kept and reappears when the item is public again. Only public items can be saved (422 `unavailable`). The
//   predicate comes from the one visibility module (ADR-006 §9); cards from the shared catalog card builders.
// - `rfq` saved items (supplier RFQ marketplace) are not served here.
// - Every new save and every unsave writes an audit row (BR-GEN-07; the proposed exemption BR-GEN-23 / B-65 is open).
import { Prisma } from "@tenzen/db";
import type { SavedItemCreateInput } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { convertedMinPriceSql, loadFxTable } from "../catalog/fx";
import {
  isProductPublic,
  isSupplierListable,
  listableSupplierSql,
  loadVisibility,
  publicProductSql,
  type VisibilityContext,
} from "../catalog/visibility";
import { db } from "../db";
import { getFlags } from "../flags";
import { notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { displayCurrency, productCards, supplierCards } from "./catalog/cards";
import { loadPublicCategoryTree } from "./catalog/categories";
import { offsetCursor, readOffset } from "./paging";
import { decodeCursor, encodeCursor } from "./uploads";

type ItemType = "product" | "supplier";
const ENTITY = "SavedItem";
const PREFIX: Record<ItemType, string> = { product: "PRD-", supplier: "SUP-" };

/** `si` (saved_items) points at an item that passes BR-DISC-05 now. */
function visibleItemSql(type: ItemType, ctx: VisibilityContext): Prisma.Sql {
  return type === "product"
    ? Prisma.sql`EXISTS (SELECT 1 FROM products p WHERE p.id = si.item_id AND ${publicProductSql(ctx, "p")})`
    : Prisma.sql`EXISTS (SELECT 1 FROM supplier_companies s WHERE s.id = si.item_id AND ${listableSupplierSql("s")})`;
}

function publicIdInSql(type: ItemType, ids: readonly string[]): Prisma.Sql {
  return type === "product"
    ? Prisma.sql`EXISTS (SELECT 1 FROM products px WHERE px.id = si.item_id AND px.public_id = ANY(${[...ids]}::text[]))`
    : Prisma.sql`EXISTS (SELECT 1 FROM supplier_companies sx WHERE sx.id = si.item_id AND sx.public_id = ANY(${[...ids]}::text[]))`;
}

interface Row {
  id: string;
  item_type: ItemType;
  item_id: string;
  public_id: string;
  created_at: Date;
}

/** The item's public id (PRD- / SUP-) for a saved_items row `si`. */
function publicIdSql(type: ItemType): Prisma.Sql {
  return type === "product"
    ? Prisma.sql`(SELECT pp.public_id FROM products pp WHERE pp.id = si.item_id)`
    : Prisma.sql`(SELECT ss.public_id FROM supplier_companies ss WHERE ss.id = si.item_id)`;
}

/** SavedItem DTOs with their cards, in row order; a row whose card is gone (changed meanwhile) is skipped. */
async function savedItemDtos(rows: readonly Row[], currency: string | undefined, ctx: VisibilityContext) {
  if (rows.length === 0) return [];
  const flags = await getFlags();
  const productIds = rows.filter((r) => r.item_type === "product").map((r) => r.item_id);
  const supplierIds = rows.filter((r) => r.item_type === "supplier").map((r) => r.item_id);
  const [products, suppliers] = await Promise.all([
    productIds.length
      ? loadFxTable().then((fx) => productCards(db(), productIds, fx, displayCurrency(currency), flags, ctx))
      : [],
    supplierIds.length
      ? loadPublicCategoryTree(ctx).then((tree) => supplierCards(db(), supplierIds, ctx, tree, flags))
      : [],
  ]);
  const pCards = new Map(products.map((c) => [c.id, c]));
  const sCards = new Map(suppliers.map((c) => [c.id, c]));
  return rows.flatMap((r) => {
    const product = r.item_type === "product" ? (pCards.get(r.public_id) ?? null) : null;
    const supplier = r.item_type === "supplier" ? (sCards.get(r.public_id) ?? null) : null;
    if (!product && !supplier) return [];
    return [
      {
        id: r.id,
        itemType: r.item_type,
        itemId: r.public_id,
        savedAt: r.created_at.toISOString(),
        product,
        supplier,
      },
    ];
  });
}

// ---- SAVE-01 ----------------------------------------------------------------------------------------------------------

export async function listSavedItems(
  ctx: SessionContext,
  q: {
    itemType: ItemType;
    itemIds?: string[];
    sort?: "recent" | "price_asc";
    currency?: string;
    cursor?: string;
    limit: number;
  },
) {
  if (q.sort === "price_asc" && q.itemType !== "product") {
    throw validationFailed([{ path: "sort", code: "not_allowed", message: "Only saved products can be sorted by price." }]);
  }
  const wrong = (q.itemIds ?? []).flatMap((id, i) => (id.startsWith(PREFIX[q.itemType]) ? [] : [i]));
  if (wrong.length) {
    throw validationFailed(
      wrong.map((i) => ({ path: `itemIds.${i}`, code: "type_mismatch", message: `Use ${PREFIX[q.itemType]} ids for ${q.itemType}s.` })),
    );
  }
  const vis = await loadVisibility();
  const userId = ctx.user.id;
  const own = (type: ItemType) => Prisma.sql`si.user_id = ${userId}::uuid AND si.item_type = ${type}::saved_item_type`;

  let rows: Row[];
  let nextCursor: string | null = null;
  if (q.itemIds) {
    // Heart state for a set of ids: pagination is ignored.
    rows = await db().$queryRaw<Row[]>`
      SELECT si.id, si.item_type::text AS item_type, si.item_id, ${publicIdSql(q.itemType)} AS public_id, si.created_at FROM saved_items si
      WHERE ${own(q.itemType)} AND ${visibleItemSql(q.itemType, vis)} AND ${publicIdInSql(q.itemType, q.itemIds)}
      ORDER BY si.created_at DESC, si.id DESC`;
  } else if (q.sort === "price_asc") {
    // WF-012 "Price: Low to High": the lowest unit price converted to the display currency (as CATL-02 `price_asc`);
    // products without a price (or without a rate) last, then newest saved first. Offset cursor: the key is not unique.
    const offset = readOffset(q.cursor);
    const price = convertedMinPriceSql(await loadFxTable(), displayCurrency(q.currency), "p");
    const page = await db().$queryRaw<Row[]>`
      SELECT si.id, si.item_type::text AS item_type, si.item_id, p.public_id, si.created_at
      FROM saved_items si JOIN products p ON p.id = si.item_id
      WHERE ${own("product")} AND ${visibleItemSql("product", vis)}
      ORDER BY ${price} ASC NULLS LAST, si.created_at DESC, si.id DESC
      LIMIT ${q.limit + 1} OFFSET ${offset}`;
    rows = page.slice(0, q.limit);
    if (page.length > q.limit) nextCursor = offsetCursor(offset + q.limit);
  } else {
    const after = decodeCursor(q.cursor);
    const keyset = after
      ? Prisma.sql`AND (si.created_at, si.id) < (${after.createdAt}, ${after.id}::uuid)`
      : Prisma.empty;
    const page = await db().$queryRaw<Row[]>`
      SELECT si.id, si.item_type::text AS item_type, si.item_id, ${publicIdSql(q.itemType)} AS public_id, si.created_at FROM saved_items si
      WHERE ${own(q.itemType)} AND ${visibleItemSql(q.itemType, vis)} ${keyset}
      ORDER BY si.created_at DESC, si.id DESC
      LIMIT ${q.limit + 1}`;
    rows = page.slice(0, q.limit);
    const last = rows.at(-1);
    if (page.length > q.limit && last) nextCursor = encodeCursor(last.created_at, last.id);
  }
  const [counts] = await db().$queryRaw<{ products: bigint; suppliers: bigint }[]>`
    SELECT
      (SELECT count(*) FROM saved_items si WHERE ${own("product")} AND ${visibleItemSql("product", vis)}) AS products,
      (SELECT count(*) FROM saved_items si WHERE ${own("supplier")} AND ${visibleItemSql("supplier", vis)}) AS suppliers`;
  return {
    items: await savedItemDtos(rows, q.currency, vis),
    nextCursor,
    counts: { products: Number(counts?.products ?? 0), suppliers: Number(counts?.suppliers ?? 0) },
  };
}

// ---- SAVE-02 ----------------------------------------------------------------------------------------------------------

const unavailable = () =>
  validationFailed([{ path: "itemId", code: "unavailable", message: "This item is not available to save." }]);

/** The item's uuid when it passes BR-DISC-05 now (else 422 `unavailable`; a wrong prefix is 422 `type_mismatch`). */
async function resolvePublicItem(type: ItemType, publicId: string): Promise<string> {
  if (!publicId.startsWith(PREFIX[type])) {
    throw validationFailed([{ path: "itemId", code: "type_mismatch", message: `Use a ${PREFIX[type]} id for a ${type}.` }]);
  }
  if (type === "supplier") {
    const s = await db().supplierCompany.findUnique({
      where: { publicId },
      select: { id: true, status: true, verificationLevel: true, deletedAt: true },
    });
    if (!s || !isSupplierListable(s)) throw unavailable();
    return s.id;
  }
  const p = await db().product.findUnique({
    where: { publicId },
    select: {
      id: true,
      status: true,
      archivedAt: true,
      deletedAt: true,
      categoryId: true,
      supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
    },
  });
  if (!p || !isProductPublic(p, p.supplier, await loadVisibility())) throw unavailable();
  return p.id;
}

export async function saveItem(ctx: SessionContext, input: SavedItemCreateInput, meta: RequestMeta) {
  const itemUuid = await resolvePublicItem(input.itemType, input.itemId);
  const key = { userId: ctx.user.id, itemType: input.itemType, itemId: itemUuid };
  let created = false;
  let row = await db().savedItem.findUnique({ where: { userId_itemType_itemId: key } });
  if (!row) {
    try {
      row = await db().$transaction(async (tx) => {
        const r = await tx.savedItem.create({ data: key });
        await audit(tx, {
          actor: actorOf(ctx, "buyer"),
          action: "saved_item.created",
          entityType: ENTITY,
          entityId: r.id,
          after: { itemType: input.itemType, itemId: input.itemId },
          meta,
        });
        return r;
      });
      created = true;
    } catch (err) {
      // A concurrent save of the same item won the unique (user, type, item) race: answer with that row.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
      row = await db().savedItem.findUniqueOrThrow({ where: { userId_itemType_itemId: key } });
    }
  }
  const [dto] = await savedItemDtos(
    [{ id: row.id, item_type: input.itemType, item_id: row.itemId, public_id: input.itemId, created_at: row.createdAt }],
    undefined,
    await loadVisibility(),
  );
  // The item was public a moment ago; if it changed in between, still answer with the row (no card).
  const body = dto ?? {
    id: row.id,
    itemType: input.itemType,
    itemId: input.itemId,
    savedAt: row.createdAt.toISOString(),
    product: null,
    supplier: null,
  };
  return { status: created ? 201 : 200, body };
}

// ---- SAVE-03 ----------------------------------------------------------------------------------------------------------

export async function unsaveItem(ctx: SessionContext, id: string, meta: RequestMeta): Promise<void> {
  const row = await db().savedItem.findFirst({
    where: { id, userId: ctx.user.id, itemType: { in: ["product", "supplier"] } },
  });
  if (!row) throw notFound("Saved item");
  const publicId =
    row.itemType === "product"
      ? (await db().product.findUnique({ where: { id: row.itemId }, select: { publicId: true } }))?.publicId
      : (await db().supplierCompany.findUnique({ where: { id: row.itemId }, select: { publicId: true } }))?.publicId;
  await db().$transaction(async (tx) => {
    const r = await tx.savedItem.deleteMany({ where: { id, userId: ctx.user.id } });
    if (r.count !== 1) throw notFound("Saved item");
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "saved_item.deleted",
      entityType: ENTITY,
      entityId: id,
      before: { itemType: row.itemType, itemId: publicId ?? null, savedAt: row.createdAt.toISOString() },
      meta,
    });
  });
}
