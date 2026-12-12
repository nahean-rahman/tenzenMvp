// Recently viewed products RECV-01 / RECV-02 (search strip on WF-003 / WF-004, `/buyer/recent`, recorded by WF-006).
// - BR-DISC-03: opening a public product page while signed in as a buyer upserts the (user, product) RecentView with
//   viewed_at = now; lists are newest first. The contract sets no cap on the server-side list (it is paginated).
// - BR-DISC-02: own rows only; products that no longer pass BR-DISC-05 are skipped (the row stays and reappears when
//   the product is public again). Only products in CATL-03 state `available` (= BR-DISC-05 public) are recorded.
// - BR-DISC-19 (approved D-31, FF_GUEST_RECENTLY_VIEWED, B-63): the guest-history merge (`items`) is accepted only while
//   the flag is on; off, `items` is 422 and the strip is for signed-in buyers only.
// - Every recorded view writes `recent_view.recorded` (BR-GEN-07; the exemption BR-GEN-23 / B-65 is open).
import { Prisma } from "@tenzen/db";
import type { RecentViewCreateInput } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { loadFxTable } from "../catalog/fx";
import { isProductPublic, loadVisibility, publicProductWhere } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { validationFailed, type ValidationIssue } from "../http/errors";
import type { SessionContext } from "../session";
import { displayCurrency, productCards } from "./catalog/cards";
import { decodeCursor, encodeCursor } from "./uploads";

const ENTITY = "RecentView";

// ---- RECV-01 ----------------------------------------------------------------------------------------------------------

export async function listRecentlyViewed(
  ctx: SessionContext,
  q: { currency?: string; cursor?: string; limit: number },
) {
  const vis = await loadVisibility();
  const after = decodeCursor(q.cursor);
  const rows = await db().recentView.findMany({
    where: {
      userId: ctx.user.id,
      product: publicProductWhere(vis),
      ...(after
        ? { OR: [{ viewedAt: { lt: after.createdAt } }, { viewedAt: after.createdAt, id: { lt: after.id } }] }
        : {}),
    },
    orderBy: [{ viewedAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
    select: { id: true, productId: true, viewedAt: true },
  });
  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  const cards = await productCards(
    db(),
    page.map((r) => r.productId),
    await loadFxTable(),
    displayCurrency(q.currency),
    await getFlags(),
    vis,
  );
  const publicIds = await db().product.findMany({
    where: { id: { in: page.map((r) => r.productId) } },
    select: { id: true, publicId: true },
  });
  const publicIdOf = new Map(publicIds.map((p) => [p.id, p.publicId]));
  const cardOf = new Map(cards.map((c) => [c.id, c]));
  return {
    items: page.flatMap((r) => {
      const card = cardOf.get(publicIdOf.get(r.productId) ?? "");
      return card ? [{ productId: card.id, viewedAt: r.viewedAt.toISOString(), product: card }] : [];
    }),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.viewedAt, last.id) : null,
  };
}

// ---- CATL-12 (guest strip, FF_GUEST_RECENTLY_VIEWED) -----------------------------------------------------------------

/**
 * BR-DISC-19 (approved D-31, B-63): the public product cards for the ≤ 10 PRD- ids a guest's browser keeps, in the
 * order given (newest first). Ids that are unknown or not public now (BR-DISC-05) are left out, never an error, since
 * the browser list can be stale. Nothing is stored: the ids stay in the browser until sign-in (RECV-02 `items`).
 */
export async function guestRecentCards(q: { ids: readonly string[]; currency?: string }) {
  const vis = await loadVisibility();
  const rows = await db().product.findMany({ where: { publicId: { in: [...q.ids] } }, select: { id: true, publicId: true } });
  const uuidOf = new Map(rows.map((r) => [r.publicId, r.id]));
  const ordered = q.ids.flatMap((id) => (uuidOf.has(id) ? [uuidOf.get(id)!] : []));
  const cards = await productCards(db(), ordered, await loadFxTable(), displayCurrency(q.currency), await getFlags(), vis);
  return { items: cards };
}

// ---- RECV-02 ----------------------------------------------------------------------------------------------------------

const PRODUCT_VIS_SELECT = {
  id: true,
  publicId: true,
  status: true,
  archivedAt: true,
  deletedAt: true,
  categoryId: true,
  supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
} as const;

/** Uuid per public product id for the ids that pass BR-DISC-05 now. */
async function publicProducts(publicIds: readonly string[]): Promise<Map<string, string>> {
  const [rows, vis] = await Promise.all([
    db().product.findMany({ where: { publicId: { in: [...publicIds] } }, select: PRODUCT_VIS_SELECT }),
    loadVisibility(),
  ]);
  return new Map(rows.filter((p) => isProductPublic(p, p.supplier, vis)).map((p) => [p.publicId, p.id]));
}

export async function recordRecentView(ctx: SessionContext, input: RecentViewCreateInput, meta: RequestMeta) {
  const at = now();
  let views: { publicId: string; viewedAt: Date }[];
  let skipUnavailable = false;
  if ("items" in input) {
    if (!(await getFlags()).FF_GUEST_RECENTLY_VIEWED) {
      throw validationFailed([{ path: "items", code: "flag_off", message: "Merging browser history is not available." }]);
    }
    const issues: ValidationIssue[] = [];
    input.items.forEach((it, i) => {
      if (new Date(it.viewedAt).getTime() > at.getTime()) {
        issues.push({ path: `items.${i}.viewedAt`, code: "in_future", message: "A view time can't be in the future." });
      }
    });
    if (issues.length) throw validationFailed(issues);
    // The same product twice in one batch keeps its later time.
    const latest = new Map<string, Date>();
    for (const it of input.items) {
      const t = new Date(it.viewedAt);
      const prev = latest.get(it.productId);
      if (!prev || t > prev) latest.set(it.productId, t);
    }
    views = [...latest].map(([publicId, viewedAt]) => ({ publicId, viewedAt }));
    // Browser-stored history may name products that are no longer public: those are skipped, not an error.
    skipUnavailable = true;
  } else {
    views = [{ publicId: input.productId, viewedAt: at }];
  }

  const uuidOf = await publicProducts(views.map((v) => v.publicId));
  if (!skipUnavailable && !uuidOf.has(views[0]!.publicId)) {
    throw validationFailed([{ path: "productId", code: "unavailable", message: "This product is not available." }]);
  }
  const actor = actorOf(ctx, "buyer");
  const write = () => db().$transaction(async (tx) => {
    for (const v of views) {
      const productId = uuidOf.get(v.publicId);
      if (!productId) continue;
      const key = { userId_productId: { userId: ctx.user.id, productId } };
      const existing = await tx.recentView.findUnique({ where: key, select: { id: true, viewedAt: true } });
      // Keep the later time (a merged browser view older than the stored one changes nothing and is not recorded).
      if (existing && existing.viewedAt >= v.viewedAt) continue;
      const row = existing
        ? await tx.recentView.update({ where: key, data: { viewedAt: v.viewedAt }, select: { id: true } })
        : await tx.recentView.create({ data: { userId: ctx.user.id, productId, viewedAt: v.viewedAt }, select: { id: true } });
      await audit(tx, {
        actor,
        action: "recent_view.recorded",
        entityType: ENTITY,
        entityId: row.id,
        before: existing ? { viewedAt: existing.viewedAt.toISOString() } : undefined,
        after: { productId: v.publicId, viewedAt: v.viewedAt.toISOString() },
        meta,
      });
    }
  });
  try {
    await write();
  } catch (err) {
    // Two tabs recorded the same first view at once: the unique (user, product) row now exists, so retry as an update.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
    await write();
  }
}
