// T4-16: the buyer's orders (ORD-01…08, ORD-13, ORD-14 proposed; WF-020…026, WF-095). Contract: docs/api/openapi.yaml
// (T4-02/T4-03). Binding decisions: ADR-010 (order-state is the only writer of order / shipment / payment status;
// order-access decides every read and write gate), CTO D6 (each supplier's direct-request Draft is the cart, ORD-03
// places it), D1 (payment tracking record), D12 (effective deadline on every write), BR-ORD-37 / B-93 (proposed
// default without a flag, CTO ruling 2 Dec 2026: a direct line takes the catalog price for its quantity).
//
// - Who: `buyer.orders.view` reads (owner, manager, viewer); `buyer.orders.place` writes Drafts, submits, cancels,
//   reorders (owner, manager); `buyer.orders.confirm_delivery` confirms; `buyer.reviews.write` reviews (proposed). The
//   route checks the key; the service resolves the order through order-access `buyerCanReadOrder` and answers 404 for
//   another company's order, a soft-deleted Draft or an unknown id alike.
// - Writes: one runTradeTransaction each; status changes through order-state actions; non-status Draft writes
//   (lines, terms, ship-to, delete) lock the order row through order-state `lockOrders` and write their own audit row.
//   BR-IMP-02 is re-checked here (`assertOrderWriteAllowed`) before any lock.
import { Prisma } from "@tenzen/db";
import {
  can,
  directOrderShippingOptions,
  effectiveOrderStatus,
  InvalidTransitionError,
  ORDER_LINE_QUANTITY_MAX,
  type Currency,
  type FlagKey,
  type OrderStatus,
  type PermissionKey,
} from "@tenzen/shared";
import type {
  ConfirmDeliveryInput,
  OrderDraftCreateInput,
  OrderDraftUpdateInput,
  buyerOrdersQuerySchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { audit, type RequestMeta } from "../audit";
import { isProductPublic, isSupplierListable, loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { staleVersion } from "../concurrency";
import { db } from "../db";
import { getFlags } from "../flags";
import { ApiError, conflict, forbidden, notFound, validationFailed, type ValidationIssue } from "../http/errors";
import type { SessionContext } from "../session";
import { orderDisputeRefs, partyMayOpenDispute } from "./dispute-access";
import { assertNotSelfOrder, assertOrderWriteAllowed, buyerCanReadOrder, buyerOrdersWhere, orderAccessSelect, orderPaymentDto, orderPaymentSelect } from "./order-access";
import {
  assertOrderMoney,
  cancelOrder,
  confirmDelivery,
  createDraftOrder,
  lockConvertedDraftInquiry,
  lockOrders,
  orderCaller,
  reopenInquiryOnDraftEnd,
  submitOrder,
  systemCaller,
  type LockedOrder,
  type OrderCaller,
} from "./order-state";
import { assertOrderUploads, attachOrderUploads } from "./order-uploads";
import {
  effectiveStatusCounts,
  effectiveStatusWhere,
  lineFacts,
  orderDetailCore,
  orderLineOf,
  orderSourceOf,
  orderViewSelect,
  overdueAcceptanceWhere,
  shipmentRefOf,
  supplierRefOf,
  type OrderViewRow,
} from "./order-views";
import { raiseOrderFlag } from "./order-flags";
import { offsetCursor, readOffset } from "./paging";
import { runTradeTransaction, type TradeContext } from "./trade-state";
import { containsText } from "./like";

type Flags = Record<FlagKey, boolean>;
export const MAX_ORDER_LINES = 50;
/** ORD-05 `includeLines=true` page size cap. */
export const MAX_LIST_LIMIT_WITH_LINES = 20;
/**
 * The audit action every ORD-14 review writes (BR-ORD-26, B-23 approved D-31). The review itself lives in
 * `supplier_reviews` since migration 20261212300000_d31_discovery_trust, which copied the M4 audit-only reviews.
 */
export const ORDER_REVIEW_AUDIT_ACTION = "order.reviewed";

// ---- Caller and ownership -------------------------------------------------------------------------------------------
export function orderParam(value: string | undefined): string {
  if (!value || !/^ORD-[0-9]{4,10}$/.test(value)) throw notFound("Order");
  return value;
}

function buyerMembership(ctx: SessionContext) {
  const m = ctx.memberships.find((x) => x.companyKind === "buyer");
  if (!m) throw forbidden("missing_permission");
  return { ...m, buyerCompanyId: m.companyId };
}

/** The OrderCaller order-state receives (ADR-010 item 2: `by` is the key the route checked). */
export function buyerCaller(ctx: SessionContext, by: PermissionKey, meta?: RequestMeta): OrderCaller {
  const m = buyerMembership(ctx);
  return orderCaller(ctx, "buyer", by, m.buyerCompanyId, meta);
}

/** The caller's company's order by public id (order-access), else 404. A write `key` is checked on the company too. */
async function ownOrder(ctx: SessionContext, publicId: string, key?: PermissionKey) {
  const row = await db().order.findUnique({ where: { publicId }, select: orderAccessSelect });
  if (!row || !buyerCanReadOrder(ctx, row)) throw notFound("Order");
  if (key && !can(ctx.principal, key, { buyerCompanyId: row.buyerCompanyId })) throw notFound("Order");
  return row;
}

function assertEmailVerified(ctx: SessionContext, what: string) {
  if (!ctx.user.emailVerified) throw forbidden("email_not_verified", `Verify your email address to ${what}.`);
}

/** 422 with a machine reason and field issues (contract: `product_unavailable`, `supplier_suspended`, …). */
const unprocessable = (reason: string, message: string, issues: ValidationIssue[] = [], extra: Record<string, unknown> = {}) =>
  new ApiError("VALIDATION_FAILED", message, { reason, issues, ...extra });

/** Under the lock: still this company's live order (ownership never changes; ADR-008 item 5 re-check). */
function assertLockedOwn(o: LockedOrder | undefined, buyerCompanyId: string): asserts o is LockedOrder {
  if (!o || o.deletedAt || o.buyerCompanyId !== buyerCompanyId) throw notFound("Order");
}

// ---- BR-ORD-37 pricing (B-93 proposed default; CTO ruling 2 Dec 2026) ----------------------------------------------
interface CatalogProduct {
  id: string;
  publicId: string;
  name: string;
  unit: string | null;
  moq: number | null;
  supplierId: string;
  currency: string;
  priceType: string;
  priceMinMinor: bigint | null;
  priceTiers: unknown;
  isPublic: boolean;
}

/**
 * BR-ORD-37: the catalog unit price for `quantity`, as the product page shows it (CATL-04): tiered → the tier with the
 * highest `minQty` ≤ quantity (below the first tier, the first tier); fixed → the price; range → its lower bound.
 * Null when the product has no price.
 */
export function catalogUnitPrice(p: Pick<CatalogProduct, "currency" | "priceType" | "priceMinMinor" | "priceTiers">, quantity: number): { minor: bigint; currency: string } | null {
  if (p.priceType === "tiered") {
    const tiers = (Array.isArray(p.priceTiers) ? p.priceTiers : [])
      .map((t) => t as { minQty?: unknown; unitPrice?: { amountMinor?: unknown; currency?: unknown } })
      .filter((t) => typeof t.minQty === "number" && t.unitPrice && (typeof t.unitPrice.amountMinor === "number" || typeof t.unitPrice.amountMinor === "string"))
      .sort((a, b) => (a.minQty as number) - (b.minQty as number));
    if (!tiers.length) return null;
    const hit = [...tiers].reverse().find((t) => (t.minQty as number) <= quantity) ?? tiers[0]!;
    return { minor: BigInt(hit.unitPrice!.amountMinor as number), currency: typeof hit.unitPrice!.currency === "string" ? hit.unitPrice!.currency : p.currency };
  }
  if (p.priceMinMinor === null) return null;
  return { minor: p.priceMinMinor, currency: p.currency };
}

async function loadCatalogProducts(tx: Prisma.TransactionClient, where: Prisma.ProductWhereInput): Promise<CatalogProduct[]> {
  const vis = await loadVisibility(tx);
  const rows = await tx.product.findMany({
    where,
    select: {
      id: true,
      publicId: true,
      name: true,
      unit: true,
      moq: true,
      supplierId: true,
      currency: true,
      priceType: true,
      priceMinMinor: true,
      priceTiers: true,
      status: true,
      archivedAt: true,
      deletedAt: true,
      categoryId: true,
      supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
    },
  });
  return rows.map((r) => ({ ...r, isPublic: isProductPublic(r, r.supplier, vis) }));
}

interface PricedLine {
  productId: string;
  name: string;
  unit: string;
  quantity: number;
  unitPriceMinor: bigint;
  currency: string;
  moq: number | null;
}

/** Prices one catalog line (BR-DISC-05 visibility, supplier match, price); issues are collected by the caller. */
function priceLine(p: CatalogProduct | undefined, supplierId: string, quantity: number, unit: string | undefined, path: string, issues: ValidationIssue[]): PricedLine | null {
  if (!p || p.supplierId !== supplierId || !p.isPublic) {
    issues.push({ path, code: "product_unavailable", message: "This product is no longer available from this supplier." });
    return null;
  }
  const price = catalogUnitPrice(p, quantity);
  if (!price) {
    issues.push({ path, code: "price_unavailable", message: "This product has no price yet. Send an inquiry instead." });
    return null;
  }
  return { productId: p.id, name: p.name, unit: unit ?? p.unit ?? "pcs", quantity, unitPriceMinor: price.minor, currency: price.currency, moq: p.moq };
}

function throwLineIssues(issues: ValidationIssue[]): void {
  if (!issues.length) return;
  const reason = issues.some((i) => i.code === "product_unavailable") ? "product_unavailable" : issues[0]!.code ?? "validation_failed";
  throw unprocessable(reason, "Some lines can't be ordered as they are.", issues);
}

/** BR-SUP-01: a suspended supplier is 422 `supplier_suspended`; one not listable is `product_unavailable`. */
async function assertSupplierOrderable(tx: Prisma.TransactionClient, supplierId: string, path: string): Promise<void> {
  const s = await tx.supplierCompany.findUnique({ where: { id: supplierId }, select: { status: true, verificationLevel: true, deletedAt: true } });
  if (s?.status === "suspended") {
    throw unprocessable("supplier_suspended", "This supplier is suspended and can't take orders now.", [{ path, code: "supplier_suspended", message: "This supplier is suspended." }]);
  }
  if (!s || !isSupplierListable(s)) {
    throw unprocessable("product_unavailable", "This supplier can't take orders now.", [{ path, code: "product_unavailable", message: "This supplier is not available." }]);
  }
}

const currencyMismatch = (path: string, currency: string) =>
  unprocessable("currency_mismatch", `All lines of an order use one currency (${currency}).`, [
    { path, code: "currency_mismatch", message: `This product is priced in another currency than the order (${currency}).` },
  ]);

/** Recomputes subtotal and total from the stored lines (BR-GEN-03, minor units; shipping stays as stored, D6: 0). */
async function recomputeTotals(tx: Prisma.TransactionClient, orderId: string): Promise<{ subtotal: bigint; total: bigint; lines: number }> {
  const items = await tx.orderItem.findMany({ where: { orderId }, select: { lineTotalMinor: true } });
  const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { shippingCostMinor: true } });
  const subtotal = items.reduce((s, i) => s + i.lineTotalMinor, 0n);
  return { subtotal, total: subtotal + o.shippingCostMinor, lines: items.length };
}

// ---- DTOs -----------------------------------------------------------------------------------------------------------
const reviewSelect = { id: true, rating: true, comment: true, createdAt: true } as const;

/** components/schemas/SupplierReview (ORD-14 response and BuyerOrder.review). */
function reviewDto(r: { id: string; rating: number; comment: string | null; createdAt: Date }, orderPublicId: string) {
  return { id: r.id, orderId: orderPublicId, rating: r.rating, comment: r.comment, createdAt: r.createdAt.toISOString() };
}

/** components/schemas/BuyerOrderActions (BR-GEN-10): viewers get every action false. */
export function buyerOrderActions(
  ctx: SessionContext,
  o: Pick<
    OrderViewRow,
    "status" | "buyerCompanyId" | "supplierId" | "hasOpenDispute" | "inquiryId" | "acceptanceDeadline" | "deliveryConfirmedAt"
  >,
  at: Date,
  flags: Partial<Flags>,
  reviewed: boolean,
) {
  const scope = { buyerCompanyId: o.buyerCompanyId };
  const place = can(ctx.principal, "buyer.orders.place", scope) && !ctx.impersonation;
  const effective = effectiveOrderStatus(o.status, o.acceptanceDeadline, at);
  const draft = o.status === "draft";
  return {
    edit: place && draft,
    submit: place && draft,
    delete: place && draft,
    cancel: place && (draft || (o.status === "pending_supplier_acceptance" && effective === o.status)),
    confirmDelivery:
      can(ctx.principal, "buyer.orders.confirm_delivery", scope) &&
      !ctx.impersonation &&
      (o.status === "in_transit" || o.status === "delivered") &&
      !o.deliveryConfirmedAt,
    // A buyer's own Draft (direct or reorder) has no counterpart yet (D6): no message until it is placed.
    message: place && !(draft && o.inquiryId === null),
    reorder: place && o.status === "completed",
    review:
      flags.FF_SUPPLIER_REVIEWS === true &&
      can(ctx.principal, "buyer.reviews.write", scope) &&
      !ctx.impersonation &&
      o.status === "completed" &&
      !reviewed,
    // WF-026 "Report a problem" (T5-19): exactly when DSP-01 would accept an intake now (BR-DSP-03/04, BR-IMP-02).
    reportProblem: partyMayOpenDispute(ctx, "buyer", o, flags.FF_DISPUTE_WINDOW_EXTENDED === true),
  };
}

/** components/schemas/BuyerOrder for an order the caller may read (re-read after every write). */
export async function buyerOrderView(ctx: SessionContext, orderId: string, flags?: Partial<Flags>, at = now()) {
  const o = await db().order.findUniqueOrThrow({ where: { id: orderId }, select: orderViewSelect });
  const f = flags ?? (await getFlags());
  const { core, supplierRef, parts } = await orderDetailCore(db(), ctx, o, at, "party");
  // BR-ORD-26: the order's review (one per Completed order). Shown only while FF_SUPPLIER_REVIEWS is on.
  const review =
    o.status === "completed" ? await db().supplierReview.findUnique({ where: { orderId: o.id }, select: reviewSelect }) : null;
  const disputes = await orderDisputeRefs(db(), ctx, o);
  // BR-ORD-27 (B-40): the WF-021 shipping options of a direct Draft (incoterms its products offer).
  const shippingOptions =
    f.FF_DIRECT_ORDER_MOQ_CHECK && o.status === "draft" && o.inquiryId === null && o.quotationId === null
      ? directOrderShippingOptions(o.items.map((i) => i.product?.incoterms ?? []))
      : null;
  const instalments = await orderInstalments(ctx, o);
  return {
    ...core,
    supplier: supplierRef,
    ...parts,
    disputes,
    instalments,
    shippingOptions,
    review: f.FF_SUPPLIER_REVIEWS === true && review ? reviewDto(review, o.publicId) : null,
    actions: buyerOrderActions(ctx, o, at, f, review !== null),
  };
}

/**
 * B-13 (BR-PAY-08 approved D-31, FF_PAYMENT_INSTALMENTS): every payment row of the order, oldest first, once Finance split
 * it into instalments (WF-026 "Advance (30%)" / "Balance (70%)"); empty while there is one row. Amounts masked as `payment`.
 */
async function orderInstalments(ctx: SessionContext, o: OrderViewRow) {
  const rows = await db().payment.findMany({
    where: { orderId: o.id, createdReason: { in: ["order_accepted", "instalment"] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 20,
    select: { ...orderPaymentSelect, label: true, createdReason: true },
  });
  if (!rows.some((r) => r.createdReason === "instalment")) return [];
  return rows.map((r) => ({ ...orderPaymentDto(ctx, o, r), label: r.label ?? null }));
}


/**
 * BR-ORD-27 (B-40, FF_DIRECT_ORDER_MOQ_CHECK on): a direct Draft's incoterm must be one of its shipping options
 * (`directOrderShippingOptions` over the product lines' incoterms) → else 422 `incoterm_not_offered`. Converted
 * Drafts (inquiry / quotation) keep their agreed terms and are not checked.
 */
async function assertIncotermOffered(tx: Prisma.TransactionClient, orderId: string, incoterm: string | null, path: string): Promise<void> {
  if (incoterm === null) return;
  const o = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { inquiryId: true, quotationId: true, items: { select: { product: { select: { incoterms: true } } } } },
  });
  if (o.inquiryId !== null || o.quotationId !== null) return;
  const options = directOrderShippingOptions(o.items.map((i) => i.product?.incoterms ?? []));
  if (!(options as string[]).includes(incoterm)) {
    throw unprocessable("incoterm_not_offered", "Choose a shipping option the products offer.", [
      { path, code: "incoterm_not_offered", message: `Choose one of: ${options.join(", ")}.` },
    ], { shippingOptions: options });
  }
}

// ---- ORD-05 list ----------------------------------------------------------------------------------------------------
type ListQuery = z.infer<typeof buyerOrdersQuerySchema>;

const DAY_MS = 86_400_000;

export async function listBuyerOrders(ctx: SessionContext, q: ListQuery) {
  const { buyerCompanyId } = buyerMembership(ctx);
  if (!can(ctx.principal, "buyer.orders.view", { buyerCompanyId })) throw forbidden("missing_permission");
  if (q.includeLines && q.limit > MAX_LIST_LIMIT_WITH_LINES) {
    throw validationFailed([{ path: "limit", code: "too_big", message: `With includeLines the limit is at most ${MAX_LIST_LIMIT_WITH_LINES}.` }]);
  }
  const filters: Prisma.OrderWhereInput[] = [buyerOrdersWhere(buyerCompanyId)];
  if (q.supplierId) filters.push({ supplier: { publicId: q.supplierId } });
  if (q.createdFrom) filters.push({ createdAt: { gte: new Date(`${q.createdFrom}T00:00:00.000Z`) } });
  if (q.createdTo) filters.push({ createdAt: { lt: new Date(new Date(`${q.createdTo}T00:00:00.000Z`).getTime() + DAY_MS) } });
  if (q.disputed !== undefined) filters.push({ hasOpenDispute: q.disputed });
  if (q.q) {
    const text = q.q.trim();
    filters.push({
      OR: [
        { publicId: { equals: text.toUpperCase() } },
        { supplier: { legalName: containsText(text) } },
        { supplier: { brandName: containsText(text) } },
        { items: { some: { name: containsText(text) } } },
      ],
    });
  }
  const at = now();
  const base: Prisma.OrderWhereInput = { AND: filters };
  // D12 (UX-5): the status filter and the counts use the effective status the rows show.
  const where: Prisma.OrderWhereInput = q.status?.length ? { AND: [...filters, effectiveStatusWhere(q.status, at)] } : base;
  const orderBy: Prisma.OrderOrderByWithRelationInput[] =
    q.sort === "updated_desc"
      ? [{ updatedAt: "desc" }, { id: "desc" }]
      : q.sort === "total_desc"
        ? [{ totalMinor: "desc" }, { id: "desc" }]
        : [{ createdAt: "desc" }, { id: "desc" }];
  const offset = readOffset(q.cursor);
  const client = db();
  const [rows, grouped, overdue] = await Promise.all([
    client.order.findMany({ where, orderBy, skip: offset, take: q.limit + 1, select: orderViewSelect }),
    client.order.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
    client.order.count({ where: { AND: [base, overdueAcceptanceWhere(at)] } }),
  ]);
  const page = rows.slice(0, q.limit);
  const { urls, publicProductIds } = await lineFacts(client, page);
  const items = page.map((o) => {
    const first = o.items[0];
    const firstImage = first?.product?.images[0]?.fileObjectId ?? null;
    return {
      id: o.publicId,
      status: o.status,
      effectiveStatus: effectiveOrderStatus(o.status, o.acceptanceDeadline, at),
      hasOpenDispute: o.hasOpenDispute,
      source: orderSourceOf(o),
      total: { amountMinor: Number(o.totalMinor), currency: o.currency },
      itemCount: o.items.length,
      firstItemName: first?.name ?? null,
      firstItemImageUrl: firstImage ? (urls.get(firstImage) ?? null) : null,
      paymentStatus: o.payments[0]?.status ?? null,
      shipment: o.shipments[0] ? shipmentRefOf(o.shipments[0]) : null,
      acceptanceDeadline: o.acceptanceDeadline?.toISOString() ?? null,
      autoConfirmAt: o.status === "delivered" && !o.deliveryConfirmedAt ? (o.autoConfirmDueAt?.toISOString() ?? null) : null,
      lines: q.includeLines ? o.items.map((l) => orderLineOf(l, o.currency, urls, publicProductIds)) : null,
      createdAt: o.createdAt.toISOString(),
      submittedAt: o.submittedAt?.toISOString() ?? null,
      updatedAt: o.updatedAt.toISOString(),
      supplier: supplierRefOf(o.supplier, urls),
    };
  });
  const statusCounts = effectiveStatusCounts(grouped.map((g) => [g.status, g._count._all] as const), overdue);
  return { items, nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null, statusCounts };
}

// ---- ORD-15 facets (C5-3) -------------------------------------------------------------------------------------------
/** Suppliers listed in the ORD-15 facets at most. */
export const ORDER_FACET_SUPPLIERS_MAX = 200;

/**
 * ORD-15: the supplier filter options of WF-025 without a second ORD-05 call (perf N15). Same set, permission and
 * ownership as ORD-05 (the caller's active buyer company, soft-deleted Drafts excluded); `status` narrows the counted
 * orders by the effective status like ORD-05. Sorted by name, at most 200.
 */
export async function buyerOrderFacets(ctx: SessionContext, q: { status?: OrderStatus[] }) {
  const { buyerCompanyId } = buyerMembership(ctx);
  if (!can(ctx.principal, "buyer.orders.view", { buyerCompanyId })) throw forbidden("missing_permission");
  const base = buyerOrdersWhere(buyerCompanyId);
  const where: Prisma.OrderWhereInput = q.status?.length ? { AND: [base, effectiveStatusWhere(q.status, now())] } : base;
  const client = db();
  const grouped = await client.order.groupBy({ by: ["supplierId"], where, _count: { _all: true } });
  if (!grouped.length) return { suppliers: [] };
  const suppliers = await client.supplierCompany.findMany({
    where: { id: { in: grouped.map((g) => g.supplierId) } },
    select: { id: true, publicId: true, legalName: true, brandName: true },
  });
  const counts = new Map(grouped.map((g) => [g.supplierId, g._count._all]));
  return {
    suppliers: suppliers
      .map((s) => ({ id: s.publicId, name: s.brandName?.trim() || s.legalName, orders: counts.get(s.id) ?? 0 }))
      .filter((s) => s.orders > 0)
      .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id))
      .slice(0, ORDER_FACET_SUPPLIERS_MAX),
  };
}

// ---- ORD-06 detail --------------------------------------------------------------------------------------------------
export async function getBuyerOrder(ctx: SessionContext, publicId: string) {
  const row = await ownOrder(ctx, publicId);
  return buyerOrderView(ctx, row.id);
}

// ---- ORD-01 Request order: add lines to the supplier's cart Draft (D6) -----------------------------------------------
/** Security M4 L-5: 422 `too_big` when a summed line quantity passes ORDER_LINE_QUANTITY_MAX. */
function assertLineQuantities(lines: readonly { quantity: number; index: number }[]): void {
  const issues: ValidationIssue[] = lines
    .filter((l) => l.quantity > ORDER_LINE_QUANTITY_MAX)
    .map((l) => ({ path: `lines.${l.index}.quantity`, code: "too_big", message: `A line holds at most ${ORDER_LINE_QUANTITY_MAX.toLocaleString("en-US")} units.` }));
  if (issues.length) throw validationFailed(issues);
}

/** The direct-request cart Draft (D6) of a buyer company and supplier: not converted, not from a quotation, not a reorder. */
const cartWhere = (buyerCompanyId: string, supplierId: string): Prisma.OrderWhereInput => ({
  buyerCompanyId,
  supplierId,
  status: "draft",
  deletedAt: null,
  quotationId: null,
  inquiryId: null,
  reorderedFromId: null,
});

export async function addToDraft(ctx: SessionContext, input: OrderDraftCreateInput, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  assertEmailVerified(ctx, "request an order");
  const { buyerCompanyId } = buyerMembership(ctx);
  const caller = buyerCaller(ctx, "buyer.orders.place", meta);
  const flags = await getFlags();
  const supplier = await db().supplierCompany.findUnique({ where: { publicId: input.supplierId }, select: { id: true } });
  if (!supplier) {
    throw unprocessable("product_unavailable", "This supplier can't take orders now.", [{ path: "supplierId", code: "product_unavailable", message: "This supplier is not available." }]);
  }
  assertNotSelfOrder(ctx, buyerCompanyId, supplier.id, flags);
  // Quantities per product (a product listed twice in one request adds up).
  const added = new Map<string, { quantity: number; unit?: string; index: number }>();
  input.lines.forEach((l, index) => {
    const prev = added.get(l.productId);
    added.set(l.productId, { quantity: (prev?.quantity ?? 0) + l.quantity, unit: prev?.unit ?? l.unit, index: prev?.index ?? index });
  });
  // Security M4 L-5: the summed quantity of a repeated product stays within the per-line maximum (else the Int column
  // overflows into a 500).
  assertLineQuantities([...added.values()].map((a) => ({ quantity: a.quantity, index: a.index })));

  // D6 race: two concurrent first requests for the same supplier both see no Draft; the loser's insert hits the
  // one-cart-Draft unique index (`order_exists`, P2002) and its transaction rolls back. Retry once: the second attempt
  // finds the winner's Draft and adds its lines there, so both requests succeed into the same Draft.
  const attempt = () =>
    runTradeTransaction(
      async (t) => {
        await assertSupplierOrderable(t.tx, supplier.id, "supplierId");
        const products = await loadCatalogProducts(t.tx, { publicId: { in: [...added.keys()] } });
        const byPublic = new Map(products.map((p) => [p.publicId, p]));
        const existing = await t.tx.order.findFirst({ where: cartWhere(buyerCompanyId, supplier.id), select: { id: true } });

        if (!existing) {
          const issues: ValidationIssue[] = [];
          const priced: { line: PricedLine; index: number }[] = [];
          for (const [pid, a] of added) {
            const l = priceLine(byPublic.get(pid), supplier.id, a.quantity, a.unit, `lines.${a.index}.productId`, issues);
            if (l) priced.push({ line: l, index: a.index });
          }
          throwLineIssues(issues);
          const currency = priced[0]!.line.currency;
          const odd = priced.find((p) => p.line.currency !== currency);
          if (odd) throw currencyMismatch(`lines.${odd.index}.productId`, currency);
          const lines = priced.map((p) => p.line);
          assertOrderMoney(priced.map((p) => ({ ...p.line, path: `lines.${p.index}` })));
          if (lines.length > MAX_ORDER_LINES) throw validationFailed([{ path: "lines", code: "too_big", message: `A Draft holds at most ${MAX_ORDER_LINES} lines.` }]);
          const order = await createDraftOrder(t, caller, {
            buyerCompanyId,
            supplierId: supplier.id,
            currency: currency as Currency,
            lines: lines.map((l) => ({ productId: l.productId, name: l.name, quantity: l.quantity, unit: l.unit, unitPriceMinor: l.unitPriceMinor })),
          });
          return { id: order.id, created: true };
        }

        const locked = (await lockOrders(t, [existing.id]))[0];
        assertLockedOwn(locked, buyerCompanyId);
        if (locked.status !== "draft") throw conflict("concurrent_update", "Someone else is changing this. Try again.");
        const items = await t.tx.orderItem.findMany({ where: { orderId: locked.id }, orderBy: [{ position: "asc" }, { id: "asc" }] });
        const issues: ValidationIssue[] = [];
        const updates: { id: string; quantity: number; unitPriceMinor: bigint }[] = [];
        const creates: PricedLine[] = [];
        for (const [pid, a] of added) {
          const p = byPublic.get(pid);
          const current = p ? items.find((i) => i.productId === p.id) : undefined;
          const quantity = (current?.quantity ?? 0) + a.quantity;
          if (quantity > ORDER_LINE_QUANTITY_MAX) {
            issues.push({ path: `lines.${a.index}.quantity`, code: "too_big", message: `A line holds at most ${ORDER_LINE_QUANTITY_MAX.toLocaleString("en-US")} units.` });
            continue;
          }
          const l = priceLine(p, supplier.id, quantity, current?.unit ?? a.unit, `lines.${a.index}.productId`, issues);
          if (!l) continue;
          if (l.currency !== locked.currency) throw currencyMismatch(`lines.${a.index}.productId`, locked.currency);
          if (current) updates.push({ id: current.id, quantity, unitPriceMinor: l.unitPriceMinor });
          else creates.push(l);
        }
        throwLineIssues(issues);
        const updated = new Map(updates.map((u) => [u.id, u]));
        assertOrderMoney([
          ...items.map((i, n) => ({ quantity: updated.get(i.id)?.quantity ?? i.quantity, unitPriceMinor: updated.get(i.id)?.unitPriceMinor ?? i.unitPriceMinor, path: `lines.${n}` })),
          ...creates.map((c, n) => ({ ...c, path: `lines.${items.length + n}` })),
        ], (await t.tx.order.findUniqueOrThrow({ where: { id: locked.id }, select: { shippingCostMinor: true } })).shippingCostMinor);
        if (items.length + creates.length > MAX_ORDER_LINES) {
          throw validationFailed([{ path: "lines", code: "too_big", message: `A Draft holds at most ${MAX_ORDER_LINES} lines.` }]);
        }
        const before = { totalMinor: Number(locked.totalMinor), lines: items.length };
        for (const u of updates) {
          await t.tx.orderItem.update({
            where: { id: u.id },
            data: { quantity: u.quantity, unitPriceMinor: u.unitPriceMinor, lineTotalMinor: BigInt(u.quantity) * u.unitPriceMinor },
          });
        }
        let position = items.reduce((m, i) => Math.max(m, i.position), -1);
        for (const c of creates) {
          position += 1;
          await t.tx.orderItem.create({
            data: { orderId: locked.id, productId: c.productId, position, name: c.name, quantity: c.quantity, unit: c.unit, unitPriceMinor: c.unitPriceMinor, lineTotalMinor: BigInt(c.quantity) * c.unitPriceMinor },
          });
        }
        const totals = await recomputeTotals(t.tx, locked.id);
        await t.tx.order.update({ where: { id: locked.id }, data: { subtotalMinor: totals.subtotal, totalMinor: totals.total, version: { increment: 1 } } });
        await audit(t.tx, {
          actor: caller.audit,
          action: "order.updated",
          entityType: "Order",
          entityId: locked.id,
          entityPublicId: locked.publicId,
          before,
          after: { totalMinor: Number(totals.total), lines: totals.lines },
          metadata: { source: "direct", linesAdded: input.lines.length },
          meta,
        });
        return { id: locked.id, created: false };
      },
      { flags },
    );
  let result: Awaited<ReturnType<typeof attempt>>;
  try {
    result = await attempt();
  } catch (err) {
    if (!(err instanceof ApiError && err.details?.reason === "order_exists")) throw err;
    result = await attempt();
  }
  return { status: result.created ? 201 : 200, body: { order: await buyerOrderView(ctx, result.id, flags), created: result.created } };
}

// ---- ORD-02 edit Draft ----------------------------------------------------------------------------------------------
export async function updateDraft(ctx: SessionContext, publicId: string, input: OrderDraftUpdateInput, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  const row = await ownOrder(ctx, publicId, "buyer.orders.place");
  const caller = buyerCaller(ctx, "buyer.orders.place", meta);
  const flags = await getFlags();
  // BR-ORD-27 (proposed, B-40): PO number and forwarder note exist only with FF_DIRECT_ORDER_MOQ_CHECK on.
  if (!flags.FF_DIRECT_ORDER_MOQ_CHECK) {
    const off = (["buyerPoNumber", "forwarderNote"] as const).filter((k) => input[k] !== undefined);
    if (off.length) throw validationFailed(off.map((k) => ({ path: k, code: "not_available", message: "This field is not available yet." })));
  }
  await runTradeTransaction(
    async (t) => {
      const locked = (await lockOrders(t, [row.id]))[0];
      assertLockedOwn(locked, row.buyerCompanyId);
      if (locked.status !== "draft") throw new InvalidTransitionError("order", locked.status, locked.status, "edit");
      if (locked.version !== input.version) throw staleVersion(locked.version, "order");
      const source = await t.tx.order.findUniqueOrThrow({
        where: { id: locked.id },
        select: { reorderedFromId: true, incoterm: true, paymentTerms: true, shipTo: true, buyerPoNumber: true, forwarderNote: true, shippingCostMinor: true },
      });
      const direct = locked.inquiryId === null && locked.quotationId === null && source.reorderedFromId === null;
      const converted = locked.inquiryId !== null || locked.quotationId !== null;
      const data: Prisma.OrderUpdateInput = { version: { increment: 1 } };
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};

      if (input.lines) {
        const items = await t.tx.orderItem.findMany({ where: { orderId: locked.id }, orderBy: [{ position: "asc" }, { id: "asc" }] });
        const byId = new Map(items.map((i) => [i.id, i]));
        const issues: ValidationIssue[] = [];
        const seen = new Set<string>();
        input.lines.forEach((l, i) => {
          if (!!l.lineId === !!l.productId) issues.push({ path: `lines.${i}`, code: "invalid_line", message: "Give either lineId or productId." });
          else if (l.lineId && (!byId.has(l.lineId) || seen.has(l.lineId))) issues.push({ path: `lines.${i}.lineId`, code: "invalid_line", message: "This line is not on the order." });
          else if (l.productId && converted) issues.push({ path: `lines.${i}.productId`, code: "line_add_not_allowed", message: "Lines can't be added to an order converted from an inquiry." });
          if (l.lineId) seen.add(l.lineId);
        });
        if (issues.length) throw validationFailed(issues);
        // Products to (re)price: new lines, and existing lines of a direct Draft (price re-read for the new quantity).
        const productIds = new Set<string>();
        const newPublic = input.lines.filter((l) => l.productId).map((l) => l.productId!);
        for (const l of input.lines) if (l.lineId && direct && byId.get(l.lineId)!.productId) productIds.add(byId.get(l.lineId)!.productId!);
        const products = await loadCatalogProducts(t.tx, { OR: [{ id: { in: [...productIds] } }, { publicId: { in: newPublic } }] });
        const byId2 = new Map(products.map((p) => [p.id, p]));
        const byPublic = new Map(products.map((p) => [p.publicId, p]));
        const next: { keepId?: string; productId: string | null; name: string; specs?: unknown; quantity: number; unit: string; unitPriceMinor: bigint }[] = [];
        input.lines.forEach((l, i) => {
          if (l.lineId) {
            const cur = byId.get(l.lineId)!;
            let unitPriceMinor = cur.unitPriceMinor;
            if (direct && cur.productId) {
              const priced = priceLine(byId2.get(cur.productId), locked.supplierId, l.quantity, l.unit ?? cur.unit, `lines.${i}.lineId`, issues);
              if (!priced) return;
              if (priced.currency !== locked.currency) {
                issues.push({ path: `lines.${i}.lineId`, code: "currency_mismatch", message: `This product is priced in another currency than the order (${locked.currency}).` });
                return;
              }
              unitPriceMinor = priced.unitPriceMinor;
            }
            next.push({ keepId: cur.id, productId: cur.productId, name: cur.name, quantity: l.quantity, unit: l.unit ?? cur.unit, unitPriceMinor });
          } else {
            const priced = priceLine(byPublic.get(l.productId!), locked.supplierId, l.quantity, l.unit, `lines.${i}.productId`, issues);
            if (!priced) return;
            if (priced.currency !== locked.currency) {
              issues.push({ path: `lines.${i}.productId`, code: "currency_mismatch", message: `This product is priced in another currency than the order (${locked.currency}).` });
              return;
            }
            next.push({ productId: priced.productId, name: priced.name, quantity: l.quantity, unit: priced.unit, unitPriceMinor: priced.unitPriceMinor });
          }
        });
        if (issues.length) {
          const reason = issues.find((x) => x.code === "product_unavailable" || x.code === "currency_mismatch" || x.code === "price_unavailable")?.code ?? "validation_failed";
          throw unprocessable(reason, "Some lines can't be ordered as they are.", issues);
        }
        assertOrderMoney(next.map((n, i) => ({ ...n, path: `lines.${i}` })), source.shippingCostMinor);
        const keep = new Set(next.map((n) => n.keepId).filter(Boolean));
        const removed = items.filter((i) => !keep.has(i.id)).map((i) => i.id);
        if (removed.length) await t.tx.orderItem.deleteMany({ where: { id: { in: removed } } });
        for (const [position, n] of next.entries()) {
          const lineTotalMinor = BigInt(n.quantity) * n.unitPriceMinor;
          if (n.keepId) {
            await t.tx.orderItem.update({ where: { id: n.keepId }, data: { position, quantity: n.quantity, unit: n.unit, unitPriceMinor: n.unitPriceMinor, lineTotalMinor } });
          } else {
            await t.tx.orderItem.create({ data: { orderId: locked.id, productId: n.productId, position, name: n.name, quantity: n.quantity, unit: n.unit, unitPriceMinor: n.unitPriceMinor, lineTotalMinor } });
          }
        }
        before.lines = items.length;
        before.totalMinor = Number(locked.totalMinor);
        const totals = await recomputeTotals(t.tx, locked.id);
        data.subtotalMinor = totals.subtotal;
        data.totalMinor = totals.total;
        after.lines = totals.lines;
        after.totalMinor = Number(totals.total);
      }

      if (input.shipToAddressId !== undefined) {
        let snapshot: Prisma.InputJsonValue | null = null;
        if (input.shipToAddressId !== null) {
          const a = await t.tx.address.findFirst({ where: { id: input.shipToAddressId, buyerCompanyId: locked.buyerCompanyId, deletedAt: null } });
          if (!a) throw validationFailed([{ path: "shipToAddressId", code: "invalid_address", message: "Choose one of your company's addresses." }]);
          snapshot = {
            addressId: a.id,
            label: a.label,
            contactName: a.contactName,
            contactPhone: a.contactPhone,
            line1: a.line1,
            line2: a.line2,
            city: a.city,
            region: a.region,
            postcode: a.postcode,
            country: a.country,
          };
        }
        data.shipTo = snapshot ?? Prisma.DbNull;
        before.shipToAddressId = (source.shipTo as { addressId?: string } | null)?.addressId ?? null;
        after.shipToAddressId = input.shipToAddressId;
      }
      for (const k of ["incoterm", "paymentTerms", "buyerPoNumber", "forwarderNote"] as const) {
        if (input[k] === undefined) continue;
        (data as Record<string, unknown>)[k] = input[k];
        before[k] = source[k];
        after[k] = input[k];
      }
      await t.tx.order.update({ where: { id: locked.id }, data });
      // BR-ORD-27 (B-40): a chosen incoterm must be a shipping option of the lines as saved (ORD-03 checks it again).
      if (t.flags.FF_DIRECT_ORDER_MOQ_CHECK && input.incoterm !== undefined) {
        await assertIncotermOffered(t.tx, locked.id, input.incoterm, "incoterm");
      }
      await audit(t.tx, {
        actor: caller.audit,
        action: "order.updated",
        entityType: "Order",
        entityId: locked.id,
        entityPublicId: locked.publicId,
        before,
        after,
        meta,
      });
    },
    { flags },
  );
  return buyerOrderView(ctx, row.id, flags);
}

// ---- ORD-04 delete Draft (soft) -------------------------------------------------------------------------------------
export async function deleteDraft(ctx: SessionContext, publicId: string, meta: RequestMeta): Promise<void> {
  assertOrderWriteAllowed(ctx);
  const row = await ownOrder(ctx, publicId, "buyer.orders.place");
  const caller = buyerCaller(ctx, "buyer.orders.place", meta);
  await runTradeTransaction(
    async (t) => {
      // B-94 (FF_INQUIRY_REOPEN_ON_DRAFT_END on): a converted Draft's inquiry is locked first (inquiry → order).
      const inquiry = await lockConvertedDraftInquiry(t, row.id);
      const locked = (await lockOrders(t, [row.id]))[0];
      assertLockedOwn(locked, row.buyerCompanyId);
      if (locked.status !== "draft") throw new InvalidTransitionError("order", locked.status, locked.status, "delete");
      await t.tx.order.update({ where: { id: locked.id }, data: { deletedAt: t.at, version: { increment: 1 } } });
      await audit(t.tx, {
        actor: caller.audit,
        action: "order.deleted",
        entityType: "Order",
        entityId: locked.id,
        entityPublicId: locked.publicId,
        before: { status: "draft", deletedAt: null },
        after: { deletedAt: t.at.toISOString() },
        meta,
      });
      await reopenInquiryOnDraftEnd(t, inquiry, locked, caller, "deleted");
    },
    { flags: await getFlags() },
  );
}

// ---- ORD-03 submit (Place order) ------------------------------------------------------------------------------------
/** BR-ORD-03 requirements and the re-checks under the lock (after the state move, same transaction: any throw rolls back). */
async function assertSubmittable(t: TradeContext, orderId: string): Promise<void> {
  const o = await t.tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { supplierId: true, shipTo: true, incoterm: true, paymentTerms: true, items: { select: { productId: true, quantity: true } } },
  });
  const fields: string[] = [];
  if (!o.items.length) fields.push("lines");
  if (!o.shipTo) fields.push("shipTo");
  if (!o.incoterm) fields.push("incoterm");
  if (!o.paymentTerms) fields.push("paymentTerms");
  if (fields.length) {
    throw unprocessable(
      "requirements_not_met",
      "Add the ship-to address, Incoterm and payment terms before placing the order.",
      fields.map((f) => ({ path: f, code: "required", message: "Required to place the order." })),
      { fields },
    );
  }
  await assertSupplierOrderable(t.tx, o.supplierId, "supplierId");
  const ids = o.items.map((i) => i.productId).filter((x): x is string => !!x);
  const products = ids.length ? await loadCatalogProducts(t.tx, { id: { in: ids } }) : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const issues: ValidationIssue[] = [];
  o.items.forEach((it, i) => {
    if (!it.productId) return;
    const p = byId.get(it.productId);
    if (!p || !p.isPublic) issues.push({ path: `lines.${i}`, code: "product_unavailable", message: "This product is no longer available." });
    else if (t.flags.FF_DIRECT_ORDER_MOQ_CHECK && p.moq !== null && it.quantity < p.moq) {
      issues.push({ path: `lines.${i}.quantity`, code: "below_moq", message: `The minimum order is ${p.moq}.` });
    }
  });
  if (issues.length) {
    throw unprocessable(issues.some((x) => x.code === "product_unavailable") ? "product_unavailable" : "below_moq", "Some lines can't be ordered as they are.", issues);
  }
  if (t.flags.FF_DIRECT_ORDER_MOQ_CHECK) await assertIncotermOffered(t.tx, orderId, o.incoterm, "incoterm");
}

export async function submitDraft(ctx: SessionContext, publicId: string, input: { version: number }, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  assertEmailVerified(ctx, "place an order");
  const row = await ownOrder(ctx, publicId, "buyer.orders.place");
  const caller = buyerCaller(ctx, "buyer.orders.place", meta);
  const flags = await getFlags();
  assertNotSelfOrder(ctx, row.buyerCompanyId, row.supplierId, flags);
  await runTradeTransaction(
    async (t) => {
      const order = await submitOrder(t, row.id, caller, input);
      assertLockedOwn(order, row.buyerCompanyId);
      await assertSubmittable(t, order.id);
      // Totals recomputed from the lines at placement (BR-GEN-03).
      const totals = await recomputeTotals(t.tx, order.id);
      await t.tx.order.update({ where: { id: order.id }, data: { subtotalMinor: totals.subtotal, totalMinor: totals.total } });
    },
    { flags },
  );
  return buyerOrderView(ctx, row.id, flags);
}

// ---- ORD-07 cancel --------------------------------------------------------------------------------------------------
/** BR-ORD-07: the statuses a buyer may cancel from. */
const BUYER_CANCELLABLE: readonly OrderStatus[] = ["draft", "pending_supplier_acceptance"];

export async function cancelBuyerOrder(ctx: SessionContext, publicId: string, input: { reason: string }, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  const row = await ownOrder(ctx, publicId, "buyer.orders.place");
  const caller = buyerCaller(ctx, "buyer.orders.place", meta);
  const flags = await getFlags();
  // BR-ORD-07: the buyer cancels only a Draft or a Pending order; any other status is 409 (never the 403 the machine
  // gives a non-actor of the Ops cancel row). Checked here for a fast answer and again on the locked row inside
  // order-state (`allowedFrom`), so a cancel that loses a race with SORD-03 accept is 409 too (QA M4 S3).
  if (!BUYER_CANCELLABLE.includes(row.status as OrderStatus)) {
    throw new InvalidTransitionError("order", row.status, "cancelled", "cancel");
  }
  await runTradeTransaction(
    async (t) => {
      const order = await cancelOrder(t, row.id, caller, { reason: input.reason, allowedFrom: BUYER_CANCELLABLE });
      assertLockedOwn(order, row.buyerCompanyId);
    },
    { flags },
  );
  return buyerOrderView(ctx, row.id, flags);
}

// ---- ORD-08 confirm delivery ----------------------------------------------------------------------------------------
export async function confirmBuyerDelivery(ctx: SessionContext, publicId: string, input: ConfirmDeliveryInput, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  const row = await ownOrder(ctx, publicId, "buyer.orders.confirm_delivery");
  const caller = buyerCaller(ctx, "buyer.orders.confirm_delivery", meta);
  const flags = await getFlags();
  const photoIds = input.photoUploadId ? [input.photoUploadId] : [];
  await assertOrderUploads(db(), ctx.user.id, "delivery_photo", photoIds, "photoUploadId");
  await runTradeTransaction(
    async (t) => {
      const order = await confirmDelivery(t, row.id, caller, {
        condition: input.condition,
        photoFileId: input.photoUploadId ?? null,
        note: input.note?.trim() || null,
      });
      assertLockedOwn(order, row.buyerCompanyId);
      await attachOrderUploads(t.tx, ctx.user.id, "delivery_photo", photoIds, order.id);
      // BR-ORD-36 (proposed, B-91): with FF_DELIVERY_CONDITION_ALERTS on, Damaged / Short raises a `delivery_issue`
      // order flag for Operations (the alert notice itself is added by order-state and dropped while the flag is off).
      if (t.flags.FF_DELIVERY_CONDITION_ALERTS && (input.condition === "damaged" || input.condition === "short")) {
        // The one order-flag writer (order-flags.ts, also AORD-10), raised by rule with the system actor.
        await raiseOrderFlag(t, order, systemCaller(caller), {
          type: "delivery_issue",
          note: input.condition === "damaged" ? "Buyer reported a damaged delivery" : "Buyer reported a short delivery",
          source: "rule",
          details: { condition: input.condition },
        });
      }
    },
    { flags },
  );
  return { order: await buyerOrderView(ctx, row.id, flags) };
}

// ---- ORD-13 reorder -------------------------------------------------------------------------------------------------
export async function reorder(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  assertEmailVerified(ctx, "reorder");
  const row = await ownOrder(ctx, publicId, "buyer.orders.place");
  const caller = buyerCaller(ctx, "buyer.orders.place", meta);
  const flags = await getFlags();
  assertNotSelfOrder(ctx, row.buyerCompanyId, row.supplierId, flags);
  const result = await runTradeTransaction(
    async (t) => {
      const locked = (await lockOrders(t, [row.id]))[0];
      assertLockedOwn(locked, row.buyerCompanyId);
      if (locked.status !== "completed") throw new InvalidTransitionError("order", locked.status, locked.status, "reorder");
      await assertSupplierOrderable(t.tx, locked.supplierId, "orderId");
      const src = await t.tx.order.findUniqueOrThrow({
        where: { id: locked.id },
        select: {
          incoterm: true,
          paymentTerms: true,
          shipTo: true,
          items: { orderBy: [{ position: "asc" }, { id: "asc" }], select: { productId: true, name: true, specs: true, quantity: true, unit: true, unitPriceMinor: true, product: { select: { publicId: true } } } },
        },
      });
      const ids = src.items.map((i) => i.productId).filter((x): x is string => !!x);
      const products = ids.length ? await loadCatalogProducts(t.tx, { id: { in: ids } }) : [];
      const pub = new Set(products.filter((p) => p.isPublic && p.supplierId === locked.supplierId).map((p) => p.id));
      const skipped: { productId: string | null; name: string; reason: "product_unavailable" }[] = [];
      const kept = src.items.filter((i) => {
        // BR-DISC-05: a catalog line whose product is no longer public is skipped; a free-text line (no product) is kept.
        if (i.productId && !pub.has(i.productId)) {
          skipped.push({ productId: i.product?.publicId ?? null, name: i.name, reason: "product_unavailable" });
          return false;
        }
        return true;
      });
      if (!kept.length) {
        throw unprocessable("product_unavailable", "None of the products on this order can be ordered again.", [
          { path: "orderId", code: "product_unavailable", message: "Every product on this order is unavailable." },
        ]);
      }
      // BR-ORD-19 / CTO ruling: the original prices, never merged into the direct-request cart (separate Draft).
      const order = await createDraftOrder(t, caller, {
        buyerCompanyId: locked.buyerCompanyId,
        supplierId: locked.supplierId,
        currency: locked.currency as Currency,
        incoterm: src.incoterm,
        paymentTerms: src.paymentTerms,
        shipTo: src.shipTo && typeof src.shipTo === "object" && !Array.isArray(src.shipTo) ? (src.shipTo as Record<string, unknown>) : null,
        reorderedFrom: { id: locked.id, publicId: locked.publicId },
        lines: kept.map((i) => ({
          productId: i.productId,
          name: i.name,
          specs: i.specs && typeof i.specs === "object" && !Array.isArray(i.specs) ? (i.specs as Record<string, unknown>) : null,
          quantity: i.quantity,
          unit: i.unit,
          unitPriceMinor: i.unitPriceMinor,
        })),
      });
      return { id: order.id, skipped };
    },
    { flags },
  );
  return { order: await buyerOrderView(ctx, result.id, flags), skippedLines: result.skipped };
}

// ---- ORD-14 review supplier (BR-ORD-26 approved D-31, FF_SUPPLIER_REVIEWS; the route answers 404 while off) --------
export async function reviewSupplier(ctx: SessionContext, publicId: string, input: { rating: number; comment?: string }, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  const row = await ownOrder(ctx, publicId, "buyer.reviews.write");
  const caller = buyerCaller(ctx, "buyer.reviews.write", meta);
  const flags = await getFlags();
  const comment = input.comment?.trim() || null;
  const alreadyReviewed = () => conflict("already_exists", "You already reviewed this order.");
  let review: { id: string; rating: number; comment: string | null; createdAt: Date };
  try {
    review = await runTradeTransaction(
      async (t) => {
        const locked = (await lockOrders(t, [row.id]))[0];
        assertLockedOwn(locked, row.buyerCompanyId);
        if (locked.status !== "completed") throw new InvalidTransitionError("order", locked.status, locked.status, "review");
        // One review per Completed order (BR-ORD-26): the order row lock serialises writers; the unique index on
        // supplier_reviews.order_id is the backstop (P2002 below).
        const prior = await t.tx.supplierReview.findUnique({ where: { orderId: locked.id }, select: { id: true } });
        if (prior) throw alreadyReviewed();
        const created = await t.tx.supplierReview.create({
          data: {
            orderId: locked.id,
            supplierId: locked.supplierId,
            buyerCompanyId: locked.buyerCompanyId,
            authorUserId: ctx.user.id,
            rating: input.rating,
            comment,
          },
          select: reviewSelect,
        });
        await audit(t.tx, {
          actor: caller.audit,
          action: ORDER_REVIEW_AUDIT_ACTION,
          entityType: "Order",
          entityId: locked.id,
          entityPublicId: locked.publicId,
          after: { rating: input.rating, comment },
          metadata: { supplierId: locked.supplierId, reviewId: created.id },
          meta,
        });
        return created;
      },
      { flags },
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw alreadyReviewed();
    throw e;
  }
  return reviewDto(review, publicId);
}
