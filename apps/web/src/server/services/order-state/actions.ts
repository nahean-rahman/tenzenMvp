// ADR-010 item 4: one function per user action (and per job row), each run by its endpoint or job inside ONE
// runTradeTransaction after the route's permission and ownership checks. Each takes the caller (`by` = the permission
// key the route checked, ADR-010 item 2) and returns the locked order as it stands after the action. Any failure rolls
// back every write of the transaction: status, side effects, audit rows, timeline rows and in-app notices.
//
// Side effects follow ADR-008 item 3: target already reached, or a status where WORKFLOWS keeps the record unchanged →
// nothing written; legal → applied with its own audit row; otherwise the whole operation is 409.
//
// Idempotency (item 10): actions are guarded, not keyed: the status guard under the order lock turns a replay into a
// 409, never a second write (accept twice → one payment row and one `order.accepted` audit row); confirmation is guarded
// by `delivery_confirmed_at IS NULL`; the job row actions re-check under the lock. Creations (ORD-01, SINQ-08, SSHP-02)
// are additionally `key-required` at the route (idempotency_keys replay).
//
// Notices go into the transaction's NoticeBatch (trade-notify.ts), flushed once at the end of the transaction.
import {
  ORDER_ACCEPTANCE_DAYS,
  ORDER_CLEARANCE_DAYS,
  InvalidTransitionError,
  MONEY_MINOR_MAX,
  addOrderDays,
  assertForcedOrderStatus,
  assertTransitionBy,
  effectiveOrderStatus,
  findTransition,
  inquiryMachine,
  shipmentMachine,
  TransitionActorError,
  type Currency,
  type DeliveryCondition,
  type OrderStatus,
  type ShipmentStatus,
} from "@tenzen/shared";
import { audit } from "../../audit";
import { loadFxTable } from "../../catalog/fx";
import { staleVersion } from "../../concurrency";
import { conflict, notFound, validationFailed, type ValidationIssue } from "../../http/errors";
import { applySideEffect, lockInquiry, move as moveTradeEntity, type SideEffectSpec, type TradeContext } from "../trade-state";
import { systemCaller, writeOrderEvent, type OrderCaller } from "./events";
import {
  lockOrderGraph,
  lockShipmentGraph,
  type LockedOrder,
  type LockedPayment,
  type LockedShipment,
} from "./locks";
import { assertOrderNotHeld, assertWritable, entryStamps, followShipment, holdColumns, moveOrder, moveShipment } from "./moves";
import { ensurePaymentRecord, movePaymentOnConfirmation } from "./payment";
import { notifyOrder, notifyShipment, orderParties } from "./notices";
import { assertSupplierOrderWrite } from "./gates";
import { lockConvertedDraftInquiry, reopenInquiryOnDraftEnd } from "./draft-end";

/** `orders.cancel_reason` written by CRON-04 (contract CRON-04: `cancel_reason = auto`). */
export const AUTO_CANCEL_REASON = "auto";

/** D11 (BR-RFQ-12, B-07): RFQ `awarded → closed` on supplier accept, only with FF_RFQ_CLOSE_RULES on. */
export const RFQ_ON_ORDER_ACCEPTED: SideEffectSpec<"rfq"> = {
  entity: "rfq",
  to: "closed",
  action: "order_accepted",
  unchangedFrom: [],
  optional: true,
};

async function lockOrFail(t: TradeContext, orderId: string, want: Parameters<typeof lockOrderGraph>[2] = {}) {
  const g = await lockOrderGraph(t, orderId, want);
  // The route checked ownership before; a row gone meanwhile (Draft deleted) reads as not found.
  if (!g || g.order.deletedAt) throw notFound("Order");
  return g;
}

/** D12: a write on an order the deadline already ended is 409 with `effectiveStatus: cancelled`, writing nothing. */
function assertNotTimeEnded(t: TradeContext, order: LockedOrder, attempted: string): void {
  const effective = effectiveOrderStatus(order.status, order.acceptanceDeadline, t.at);
  if (effective !== order.status) throw new InvalidTransitionError("order", order.status, order.status, attempted, effective);
}

// ---- Creation primitives (ORD-01 Draft, SINQ-08 Convert to order; D6, D7) ------------------------------------------
export interface DraftLineInput {
  productId: string | null;
  name: string;
  specs?: Record<string, unknown> | null;
  quantity: number;
  unit: string;
  /** Minor units of the order currency (BR-GEN-03); the endpoint prices the line. */
  unitPriceMinor: bigint;
}

export interface DraftOrderInput {
  buyerCompanyId: string;
  supplierId: string;
  currency: Currency;
  incoterm?: string | null;
  paymentTerms?: string | null;
  shippingCostMinor?: bigint;
  lines: readonly DraftLineInput[];
  inquiryId?: string | null;
  quotationId?: string | null;
  /** ORD-13 reorder (BR-ORD-19): the Completed order copied; such a Draft is never the D6 cart. */
  reorderedFrom?: { id: string; publicId: string } | null;
  /** OrderShipTo snapshot (BR-ACC-15), copied by ORD-13. */
  shipTo?: Record<string, unknown> | null;
}

/**
 * Security M4 L-5: every line total and the order total stay within MONEY_MINOR_MAX (the M3 quotation bound, L-2), so
 * nothing overflows the int64 money columns (a 500) or serialises as a different number than the one stored. `lines`
 * is the COMPLETE line set the order will have; each carries the request path its 422 issue names.
 */
export function assertOrderMoney(lines: readonly { quantity: number; unitPriceMinor: bigint; path: string }[], shippingMinor = 0n): void {
  const issues: ValidationIssue[] = [];
  let total = shippingMinor;
  for (const l of lines) {
    const lineTotal = BigInt(l.quantity) * l.unitPriceMinor;
    if (lineTotal > MONEY_MINOR_MAX) issues.push({ path: l.path, code: "too_big", message: "This line total is too large. Lower the quantity or the unit price." });
    total += lineTotal;
  }
  if (!issues.length && total > MONEY_MINOR_MAX) {
    issues.push({ path: "lines", code: "too_big", message: "The order total is too large. Lower the quantities or the unit prices." });
  }
  if (issues.length) throw validationFailed(issues);
}

/**
 * Inserts a Draft order with its lines and the `order.created` audit row (ADR-010 item 1: the only creator of orders
 * besides M3's accept path). Totals are computed here from the lines (BR-GEN-03, minor units, no conversion). The
 * partial unique indexes (one cart Draft per buyer and supplier, one live order per inquiry) answer 409.
 */
export async function createDraftOrder(t: TradeContext, caller: OrderCaller, input: DraftOrderInput): Promise<{ id: string; publicId: string }> {
  assertWritable(caller);
  if (!input.lines.length) throw validationFailed([{ path: "lines", message: "Add at least one line." }]);
  assertOrderMoney(input.lines.map((l, i) => ({ ...l, path: `lines.${i}` })), input.shippingCostMinor ?? 0n);
  const createdById = caller.party.userId;
  if (!createdById) throw new Error("order-state: a Draft order is created by a user");
  const lines = input.lines.map((l, i) => ({ ...l, position: i, lineTotalMinor: BigInt(l.quantity) * l.unitPriceMinor }));
  const subtotal = lines.reduce((s, l) => s + l.lineTotalMinor, 0n);
  const shipping = input.shippingCostMinor ?? 0n;
  const order = await t.tx.order
    .create({
      data: {
        buyerCompanyId: input.buyerCompanyId,
        supplierId: input.supplierId,
        createdById,
        status: "draft",
        subtotalMinor: subtotal,
        shippingCostMinor: shipping,
        totalMinor: subtotal + shipping,
        currency: input.currency,
        incoterm: input.incoterm ?? null,
        paymentTerms: input.paymentTerms ?? null,
        inquiryId: input.inquiryId ?? null,
        quotationId: input.quotationId ?? null,
        reorderedFromId: input.reorderedFrom?.id ?? null,
        shipTo: (input.shipTo ?? undefined) as never,
        statusChangedAt: t.at,
        items: {
          create: lines.map((l) => ({
            productId: l.productId,
            position: l.position,
            name: l.name,
            specs: (l.specs ?? undefined) as never,
            quantity: l.quantity,
            unit: l.unit,
            unitPriceMinor: l.unitPriceMinor,
            lineTotalMinor: l.lineTotalMinor,
          })),
        },
      },
      select: { id: true, publicId: true },
    })
    .catch((err: unknown) => {
      const o = err as { code?: unknown };
      if (o?.code === "P2002") throw conflict("order_exists", "An open order already exists for this.");
      throw err;
    });
  await audit(t.tx, {
    actor: caller.audit,
    action: "order.created",
    entityType: "Order",
    entityId: order.id,
    entityPublicId: order.publicId,
    after: { status: "draft", totalMinor: Number(subtotal + shipping), currency: input.currency, lines: lines.length },
    metadata: input.inquiryId
      ? { source: "inquiry" }
      : input.reorderedFrom
        ? { source: "reorder", reorderedFromId: input.reorderedFrom.publicId }
        : { source: "direct" },
    meta: caller.meta,
  });
  return order;
}

/**
 * SINQ-08 Convert to order (CTO D7, BR-INQ-07): locks the inquiry, moves it open → `converted_order`
 * (`convert_to_order`, the supplier; a second conversion finds it closed → 409), then creates the Draft (lock order:
 * inquiry → order insert) and tells the buyer (BR-NOT-06).
 */
export async function convertInquiryToDraft(
  t: TradeContext,
  inquiryId: string,
  caller: OrderCaller,
  draft: Omit<DraftOrderInput, "buyerCompanyId" | "supplierId" | "inquiryId">,
): Promise<{ id: string; publicId: string }> {
  assertWritable(caller);
  const inquiry = await lockInquiry(t, inquiryId);
  await assertSupplierOrderWrite(t, caller, { status: "draft", supplierId: inquiry.supplierId }, { attemptedAction: "convert_to_order" });
  assertTransitionBy(inquiryMachine, inquiry.status, "converted_order", "convert_to_order", caller.by, t.flags);
  await moveTradeEntity(t, "inquiry", inquiry, { to: "converted_order", action: "convert_to_order", actor: caller.audit, meta: caller.meta });
  const order = await createDraftOrder(t, caller, {
    ...draft,
    buyerCompanyId: inquiry.buyerCompanyId,
    supplierId: inquiry.supplierId,
    inquiryId: inquiry.id,
  });
  const names = await orderParties(t, inquiry.buyerCompanyId, inquiry.supplierId);
  t.notices.add(
    "order.draft_created_buyer",
    { kind: "buyer", companyId: inquiry.buyerCompanyId, permission: "buyer.orders.view" },
    { orderPublicId: order.publicId, inquiryPublicId: inquiry.publicId, companyName: names.supplierName },
    { data: { orderId: order.publicId, inquiryId: inquiry.publicId } },
  );
  return order;
}

// ---- Buyer and supplier order actions -------------------------------------------------------------------------------
/** BR-GEN-04: `fx_rate_to_usd` = 1 for USD, else the FX-01 rate in force; none → 409 `fx_rate_unavailable`. */
async function fxRateToUsd(t: TradeContext, currency: string): Promise<string> {
  if (currency === "USD") return "1";
  const rate = (await loadFxTable(t.tx)).rate(currency as Currency, "USD");
  if (!rate) {
    throw conflict("fx_rate_unavailable", `No exchange rate to USD is set for ${currency}, so this order can't be placed yet.`, { currency });
  }
  return rate.rate;
}

/** ORD-03 (D6): Draft → Pending Supplier Acceptance, deadline at + 5 d, FX rate, BR-NOT-06 to both parties. */
export async function submitOrder(t: TradeContext, orderId: string, caller: OrderCaller, input: { version: number }): Promise<LockedOrder> {
  assertWritable(caller);
  const { order } = await lockOrFail(t, orderId);
  if (order.version !== input.version) throw staleVersion(order.version, "order");
  const fx = await fxRateToUsd(t, order.currency);
  const deadline = addOrderDays(t.at, ORDER_ACCEPTANCE_DAYS);
  await moveOrder(t, order, {
    to: "pending_supplier_acceptance",
    action: "submit",
    caller,
    data: { submittedAt: t.at, acceptanceDeadline: deadline, fxRateToUsd: fx, placedByUserId: caller.party.userId },
    after: { acceptanceDeadline: deadline.toISOString(), fxRateToUsd: fx },
  });
  order.acceptanceDeadline = deadline;
  const names = await orderParties(t, order.buyerCompanyId, order.supplierId);
  notifyOrder(t, order, "order.submitted_buyer", "buyer", { companyName: names.supplierName });
  notifyOrder(t, order, "order.submitted_supplier", "supplier", { companyName: names.buyerName });
  return order;
}

/**
 * SORD-03 accept: locks RFQ (if the order came from an RFQ quotation) → order → payments; D12 late accept → 409
 * `effectiveStatus: cancelled`; order → accepted; one `awaiting` payment record (D1); RFQ awarded → closed behind
 * FF_RFQ_CLOSE_RULES (D11; already closed → unchanged; off → stays awarded); BR-NOT-06 to both parties.
 */
export async function acceptOrder(t: TradeContext, orderId: string, caller: OrderCaller): Promise<{ order: LockedOrder; payment: LockedPayment; rfq: "closed" | "unchanged" | null }> {
  assertWritable(caller);
  const g = await lockOrFail(t, orderId, { rfq: true, payments: true });
  await assertSupplierOrderWrite(t, caller, g.order, { action: "accept" });
  await moveOrder(t, g.order, { to: "accepted", action: "accept", caller });
  const { payment } = await ensurePaymentRecord(t, g.order, g.payments, caller);
  let rfq: "closed" | "unchanged" | null = null;
  if (g.rfq) {
    const r = await applySideEffect(t, RFQ_ON_ORDER_ACCEPTED, g.rfq, {
      actor: systemCaller().audit,
      metadata: { triggeredBy: caller.party.userId, orderId: g.order.publicId },
      meta: caller.meta,
    });
    rfq = r === "applied" ? "closed" : "unchanged";
  }
  const names = await orderParties(t, g.order.buyerCompanyId, g.order.supplierId);
  notifyOrder(t, g.order, "order.accepted_buyer", "buyer", { companyName: names.supplierName });
  notifyOrder(t, g.order, "order.accepted_supplier", "supplier", { companyName: names.buyerName });
  return { order: g.order, payment, rfq };
}

/** SORD-04 reject with a reason (BR-ORD-06): notices to both parties and Operations (BR-NOT-06). */
export async function rejectOrder(t: TradeContext, orderId: string, caller: OrderCaller, input: { reason: string }): Promise<LockedOrder> {
  assertWritable(caller);
  const { order } = await lockOrFail(t, orderId);
  await assertSupplierOrderWrite(t, caller, order, { attemptedAction: "reject" });
  await moveOrder(t, order, {
    to: "rejected",
    action: "reject",
    caller,
    data: { rejectReason: input.reason, rejectedById: caller.party.userId },
    after: { reason: input.reason },
    note: input.reason,
  });
  const names = await orderParties(t, order.buyerCompanyId, order.supplierId);
  notifyOrder(t, order, "order.rejected_buyer", "buyer", { companyName: names.supplierName, reason: input.reason });
  notifyOrder(t, order, "order.rejected_supplier", "supplier", { reason: input.reason });
  t.notices.add("order.rejected_staff", { kind: "staff", roles: ["operations"] }, { orderPublicId: order.publicId, reason: input.reason }, {
    data: { orderId: order.publicId },
  });
  return order;
}

/**
 * ORD-07 buyer cancel (Draft / Pending Supplier Acceptance) and AORD-08 Ops cancel (before Processing). The payment
 * row of an Ops-cancelled Accepted order stays `awaiting` (CTO sign-off 5). Notices only with FF_NOTIFY_ORDER_EVENTS
 * (BR-NOT-23, B-92): buyer cancel → supplier; Ops cancel → both.
 */
export async function cancelOrder(
  t: TradeContext,
  orderId: string,
  caller: OrderCaller,
  input: { reason: string; allowedFrom?: readonly OrderStatus[] },
): Promise<LockedOrder> {
  assertWritable(caller);
  // B-94 (flag on): a converted Draft's inquiry is locked first (lock order inquiry → order).
  const inquiry = await lockConvertedDraftInquiry(t, orderId);
  const { order } = await lockOrFail(t, orderId);
  const from = order.status;
  // QA M4 S3: the endpoint's own status rule (ORD-07: Draft / Pending only), re-checked on the LOCKED row, so a cancel
  // that lost a race (the supplier accepted meanwhile) is 409 `invalid_state_transition`, never the 403 the machine
  // gives a non-actor of the Ops cancel row.
  if (input.allowedFrom && !input.allowedFrom.includes(order.status)) {
    throw new InvalidTransitionError("order", order.status, "cancelled", "cancel");
  }
  await assertSupplierOrderWrite(t, caller, order, { attemptedAction: "cancel" });
  await moveOrder(t, order, {
    to: "cancelled",
    action: "cancel",
    caller,
    data: { cancelReason: input.reason, cancelledById: caller.party.userId },
    after: { reason: input.reason },
    note: input.reason,
  });
  const p = { status: "cancelled" as const, reason: input.reason };
  if (caller.party.kind !== "buyer") notifyOrder(t, order, "order.status_changed_buyer", "buyer", p);
  notifyOrder(t, order, "order.status_changed_supplier", "supplier", p);
  if (from === "draft") await reopenInquiryOnDraftEnd(t, inquiry, order, caller, "cancelled");
  return order;
}

/** SORD-06 start processing (optional note on the timeline); BR-NOT-23 buyer notice only with its flag. */
export async function startProcessing(t: TradeContext, orderId: string, caller: OrderCaller, input: { note?: string | null } = {}): Promise<LockedOrder> {
  assertWritable(caller);
  const { order } = await lockOrFail(t, orderId);
  await assertSupplierOrderWrite(t, caller, order, { attemptedAction: "start_processing" });
  await moveOrder(t, order, { to: "processing", action: "start_processing", caller, note: input.note ?? null });
  notifyOrder(t, order, "order.status_changed_buyer", "buyer", { status: "processing" });
  return order;
}

/** SORD-09 mark ready (no shipment is created, D4); BR-NOT-23 buyer notice only with its flag. */
export async function markReady(t: TradeContext, orderId: string, caller: OrderCaller): Promise<LockedOrder> {
  assertWritable(caller);
  const { order } = await lockOrFail(t, orderId);
  await assertSupplierOrderWrite(t, caller, order, { attemptedAction: "mark_ready" });
  await moveOrder(t, order, { to: "ready_for_shipment", action: "mark_ready", caller });
  notifyOrder(t, order, "order.status_changed_buyer", "buyer", { status: "ready_for_shipment" });
  return order;
}

// ---- Shipments (SSHP-02/05, ASHP-05; D2, D4) ------------------------------------------------------------------------
/** Shipment statuses of the Shipped and In Transit groups: without a tracking number they are Missing Tracking (BR-SHP-05). */
const TRACKED_GROUP: readonly ShipmentStatus[] = ["picked_up", "at_origin_port", "departed", "in_transit", "arrived", "customs_cleared", "out_for_delivery"];

export interface ShipmentCreateFields {
  method: "sea_fcl" | "sea_lcl" | "air" | "courier" | "road";
  carrierId?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  containerNo?: string | null;
  vessel?: string | null;
  origin?: string | null;
  destination?: string | null;
  pickupDate?: Date | null;
  etd?: Date | null;
  eta?: Date | null;
}

/**
 * SSHP-02 (D4): the order must be Ready for Shipment under its lock; FF_MULTI_SHIPMENT off and a shipment exists → 409
 * `shipment_exists`. Inserts the shipment in `ready` (machine entry state, S1) with audit `shipment.created` (and
 * `shipment.tracking_added` when a tracking number is given), its first `shipment_events` row, the timeline entry
 * `shipment_created` and the BR-NOT-07 buyer notices (`shipment.status`, plus `shipment.tracking_added` with a number).
 * The order is unchanged (`ready` ↔ Ready for Shipment).
 */
export async function createShipment(t: TradeContext, orderId: string, caller: OrderCaller, input: ShipmentCreateFields): Promise<{ order: LockedOrder; shipment: { id: string; publicId: string } }> {
  assertWritable(caller);
  const { order, shipments } = await lockOrFail(t, orderId, { shipments: true });
  await assertSupplierOrderWrite(t, caller, order, { attemptedAction: "create_shipment" });
  if (!shipmentMachine.initial.includes("ready")) throw new Error("order-state: shipments enter in ready (D4)");
  if (!["supplier.shipments.write", "admin.shipments.manage"].includes(caller.by)) {
    throw new TransitionActorError("shipment", "none", "ready", "create", caller.by);
  }
  if (order.status !== "ready_for_shipment") throw new InvalidTransitionError("order", order.status, "ready_for_shipment", "create_shipment");
  if (shipments.length && t.flags.FF_MULTI_SHIPMENT !== true) {
    throw conflict("shipment_exists", "This order already has a shipment.", { shipmentId: shipments[0]!.publicId });
  }
  const tracking = input.trackingNumber?.trim() || null;
  const shipment = await t.tx.shipment
    .create({
      data: {
        orderId: order.id,
        method: input.method,
        carrierId: input.carrierId ?? null,
        carrier: input.carrier ?? null,
        trackingNumber: tracking,
        containerNo: input.containerNo ?? null,
        vessel: input.vessel ?? null,
        origin: input.origin ?? null,
        destination: input.destination ?? null,
        pickupDate: input.pickupDate ?? null,
        etd: input.etd ?? null,
        eta: input.eta ?? null,
        status: "ready",
        trackingAddedAt: tracking ? t.at : null,
      },
      select: { id: true, publicId: true },
    })
    .catch((err: unknown) => {
      if ((err as { code?: unknown })?.code === "P2002") throw conflict("shipment_exists", "This order already has a shipment.");
      throw err;
    });
  await t.tx.shipmentEvent.create({
    data: { shipmentId: shipment.id, status: "ready", occurredAt: t.at, source: caller.party.kind === "staff" ? "admin" : "supplier", createdById: caller.party.userId },
  });
  await audit(t.tx, {
    actor: caller.audit,
    action: "shipment.created",
    entityType: "Shipment",
    entityId: shipment.id,
    entityPublicId: shipment.publicId,
    after: { status: "ready", method: input.method, orderId: order.publicId, trackingNumber: tracking !== null },
    meta: caller.meta,
  });
  await writeOrderEvent(t, {
    orderId: order.id,
    shipmentId: shipment.id,
    kind: "shipment_created",
    party: caller.party,
    metadata: { shipmentId: shipment.publicId, shipmentStatus: "ready" },
  });
  if (tracking) {
    // SSHP-02 x-audit-event: a tracking number given at creation also records `shipment.tracking_added`.
    await audit(t.tx, {
      actor: caller.audit,
      action: "shipment.tracking_added",
      entityType: "Shipment",
      entityId: shipment.id,
      entityPublicId: shipment.publicId,
      after: { trackingNumber: tracking, carrierId: input.carrierId ?? null },
      meta: caller.meta,
    });
  }
  // BR-NOT-07: "shipment created" to the buyer, plus "tracking added" when a number was given.
  notifyShipment(t, order, { ...shipment, status: "ready" }, "shipment.status");
  if (tracking) notifyShipment(t, order, { ...shipment, status: "ready" }, "shipment.tracking_added");
  return { order, shipment };
}

export interface ShipmentEventFields {
  status: ShipmentStatus;
  occurredAt?: Date;
  location?: string | null;
  note?: string | null;
}

async function shipmentEventOn(
  t: TradeContext,
  g: { order: LockedOrder; shipment: LockedShipment },
  caller: OrderCaller,
  input: ShipmentEventFields,
  extra: { data?: Record<string, unknown>; metadata?: Record<string, unknown> } = {},
): Promise<{ order: LockedOrder; shipment: LockedShipment; orderSteps: OrderStatus[] }> {
  const { order, shipment } = g;
  await assertSupplierOrderWrite(t, caller, order, { attemptedAction: "record_event" });
  if (shipment.status === input.status) throw new InvalidTransitionError("shipment", shipment.status, input.status, "record_event");
  const row = findTransition(shipmentMachine, shipment.status, input.status, undefined, t.flags);
  if (!row) throw new InvalidTransitionError("shipment", shipment.status, input.status, "record_event");
  // The order must be able to follow before anything is written (side state → 409 for the whole request).
  if (["on_hold", "cancelled", "rejected"].includes(order.status)) {
    throw new InvalidTransitionError("order", order.status, order.status, "follow_shipment");
  }
  const missingTracking = TRACKED_GROUP.includes(input.status) && !shipment.trackingNumber;
  const eventId = await moveShipment(t, shipment, {
    to: input.status,
    action: row.action,
    caller,
    occurredAt: input.occurredAt,
    location: input.location,
    note: input.note,
    data: { missingTracking, ...(extra.data ?? {}) },
    metadata: extra.metadata,
  });
  const orderSteps = await followShipment(t, order, shipment, caller, { shipmentEventId: eventId });
  // BR-NOT-07: one buyer notice for the final status, not one per step.
  notifyShipment(t, order, shipment, "shipment.status");
  return { order, shipment, orderSteps };
}

/** SSHP-05: one shipment event, with the order following (BR-ORD-13, stepping). Same status → 409. */
export async function recordShipmentEvent(t: TradeContext, shipmentId: string, caller: OrderCaller, input: ShipmentEventFields) {
  assertWritable(caller);
  const g = await lockShipmentGraph(t, shipmentId);
  if (!g) throw notFound("Shipment");
  return shipmentEventOn(t, g, caller, input);
}

/**
 * ASHP-05 Ops mark delivered (BR-ORD-15, CTO sign-off 1 and 3): evidence required (staff-only files); the shipment
 * goes to `delivered` from any earlier state and the order steps through Shipped / In Transit with the Operations actor.
 */
export async function markShipmentDelivered(
  t: TradeContext,
  shipmentId: string,
  caller: OrderCaller,
  input: { evidenceFileIds: readonly string[]; deliveredAt?: Date; reason: string },
) {
  assertWritable(caller);
  if (!input.evidenceFileIds.length) throw validationFailed([{ path: "evidenceUploadIds", message: "Attach delivery evidence." }]);
  const g = await lockShipmentGraph(t, shipmentId);
  if (!g) throw notFound("Shipment");
  return shipmentEventOn(
    t,
    g,
    caller,
    { status: "delivered", occurredAt: input.deliveredAt, note: input.reason },
    { data: { deliveryEvidenceFileIds: [...input.evidenceFileIds] }, metadata: { reason: input.reason, evidence: input.evidenceFileIds.length } },
  );
}

// ---- Confirm delivery (ORD-08, O1) and auto-confirm (CRON-05, O2) ---------------------------------------------------
export interface ConfirmInput {
  condition?: DeliveryCondition | null;
  photoFileId?: string | null;
  /** ORD-08 optional buyer note: kept as the `delivery_confirmed` timeline note (OrderDelivery `note`). */
  note?: string | null;
}

/**
 * The guarded non-status confirmation (O1/O2): `WHERE id AND status = delivered AND delivery_confirmed_at IS NULL`,
 * count must be 1, else 409 `invalid_state_transition` with `attemptedAction: confirm_delivery` and the stored
 * `deliveryConfirmedAt`. Then the payment move (BR-PAY-03) and the audit + timeline rows.
 */
async function confirmLocked(
  t: TradeContext,
  order: LockedOrder,
  payments: LockedPayment[],
  caller: OrderCaller,
  o: { auto: boolean; condition?: DeliveryCondition | null; photoFileId?: string | null; note?: string | null },
): Promise<void> {
  const clearanceEligibleAt = addOrderDays(t.at, ORDER_CLEARANCE_DAYS);
  const { count } = await t.tx.order.updateMany({
    where: { id: order.id, status: "delivered", deliveryConfirmedAt: null },
    data: {
      deliveryConfirmedAt: t.at,
      autoConfirmed: o.auto,
      deliveryCondition: o.condition ?? null,
      deliveryPhotoFileId: o.photoFileId ?? null,
      clearanceEligibleAt,
      version: { increment: 1 },
    },
  });
  if (count !== 1) {
    throw conflict("invalid_state_transition", "Delivery of this order is already confirmed.", {
      entity: "order",
      currentStatus: order.status,
      attemptedAction: "confirm_delivery",
      deliveryConfirmedAt: order.deliveryConfirmedAt?.toISOString() ?? null,
    });
  }
  order.deliveryConfirmedAt = t.at;
  order.version += 1;
  await audit(t.tx, {
    actor: caller.audit,
    action: o.auto ? "order.auto_confirmed" : "order.delivery_confirmed",
    entityType: "Order",
    entityId: order.id,
    entityPublicId: order.publicId,
    after: { deliveryConfirmedAt: t.at.toISOString(), autoConfirmed: o.auto, condition: o.condition ?? null, clearanceEligibleAt: clearanceEligibleAt.toISOString() },
    meta: caller.meta,
  });
  await writeOrderEvent(t, {
    orderId: order.id,
    kind: o.auto ? "auto_confirmed" : "delivery_confirmed",
    party: caller.party,
    note: o.note ?? null,
    metadata: o.condition ? { condition: o.condition } : {},
  });
  await movePaymentOnConfirmation(t, order, payments, caller);
}

/**
 * ORD-08 (O1, BR-ORD-14, D1, D12): from In Transit the order moves to Delivered (`confirm_delivery`, the buyer) and its
 * shipment to `delivered` (`deliver`, system, `triggeredBy` the buyer, event source `system`); from Delivered no status
 * changes. Then the guarded confirmation. Not refused after the auto-confirm due date (D12). Confirm twice → 409 and
 * one payment move. Notices BR-NOT-08 (supplier, Finance); BR-ORD-36 only with FF_DELIVERY_CONDITION_ALERTS.
 */
export async function confirmDelivery(t: TradeContext, orderId: string, caller: OrderCaller, input: ConfirmInput = {}): Promise<LockedOrder> {
  assertWritable(caller);
  const { order, shipments, payments } = await lockOrFail(t, orderId, { shipments: true, payments: true });
  assertOrderNotHeld(t, order, caller, "confirm_delivery");
  if (order.status === "in_transit") {
    await moveOrder(t, order, { to: "delivered", action: "confirm_delivery", caller });
    for (const s of shipments) {
      if (s.status === "delivered") continue;
      await moveShipment(t, s, {
        to: "delivered",
        action: "deliver",
        caller: systemCaller(caller),
        metadata: { triggeredBy: caller.party.userId, orderId: order.publicId },
        data: { missingTracking: false },
      });
    }
  } else if (order.status !== "delivered") {
    throw new InvalidTransitionError("order", order.status, "delivered", "confirm_delivery");
  }
  await confirmLocked(t, order, payments, caller, { auto: false, condition: input.condition, photoFileId: input.photoFileId, note: input.note });
  const names = await orderParties(t, order.buyerCompanyId, order.supplierId);
  notifyOrder(t, order, "order.delivery_confirmed_supplier", "supplier", { companyName: names.buyerName });
  t.notices.add("order.delivery_confirmed_finance", { kind: "staff", roles: ["finance"] }, { orderPublicId: order.publicId }, { data: { orderId: order.publicId } });
  if (input.condition === "damaged" || input.condition === "short") {
    t.notices.add("order.delivery_issue_staff", { kind: "staff", roles: ["operations"] }, { orderPublicId: order.publicId, reason: input.condition === "damaged" ? "Damaged" : "Short" }, {
      data: { orderId: order.publicId },
    });
  }
  return order;
}

// ---- Jobs: one row each, on orders locked by lockDueOrders (CRON-04 / CRON-05, T4-22) -------------------------------
/**
 * CRON-04 row (BR-ORD-05): re-checks under the lock (still pending and past the deadline) and cancels with the system
 * actor and `cancel_reason = auto`. Returns false when there is nothing to do (another request won the race).
 */
export async function autoCancelLockedOrder(t: TradeContext, order: LockedOrder): Promise<boolean> {
  if (order.status !== "pending_supplier_acceptance" || effectiveOrderStatus(order.status, order.acceptanceDeadline, t.at) !== "cancelled") return false;
  const caller = systemCaller();
  await moveOrder(t, order, {
    to: "cancelled",
    action: "cancel",
    caller,
    allowTimeEnded: true,
    data: { cancelReason: AUTO_CANCEL_REASON },
    before: { acceptanceDeadline: order.acceptanceDeadline?.toISOString() ?? null },
    metadata: { job: "orders-auto-cancel" },
  });
  const names = await orderParties(t, order.buyerCompanyId, order.supplierId);
  notifyOrder(t, order, "order.auto_cancelled_buyer", "buyer", { companyName: names.supplierName });
  notifyOrder(t, order, "order.auto_cancelled_supplier", "supplier", { companyName: names.buyerName });
  return true;
}

/**
 * CRON-05 row (BR-ORD-16, O2, D1): re-checks under the lock (Delivered, unconfirmed, no open dispute, due) and confirms
 * with `auto_confirmed = true`, audit `order.auto_confirmed`, then the payment move. `payments` are the order's rows,
 * locked by the job after the batch's orders. Notices BR-NOT-15 to both parties (the supplier's carries the BR-NOT-08
 * content) and BR-NOT-08 to Finance.
 */
export async function autoConfirmLockedOrder(t: TradeContext, order: LockedOrder, payments: LockedPayment[]): Promise<boolean> {
  if (
    order.status !== "delivered" ||
    order.deliveryConfirmedAt !== null ||
    order.hasOpenDispute ||
    order.autoConfirmDueAt === null ||
    order.autoConfirmDueAt.getTime() > t.at.getTime()
  ) {
    return false;
  }
  const caller = systemCaller();
  await confirmLocked(t, order, payments, caller, { auto: true });
  const names = await orderParties(t, order.buyerCompanyId, order.supplierId);
  notifyOrder(t, order, "order.auto_confirmed_buyer", "buyer", {});
  notifyOrder(t, order, "order.auto_confirmed_supplier", "supplier", { companyName: names.buyerName });
  t.notices.add("order.delivery_confirmed_finance", { kind: "staff", roles: ["finance"] }, { orderPublicId: order.publicId }, { data: { orderId: order.publicId } });
  return true;
}

// ---- Operations (AORD-04…07) ----------------------------------------------------------------------------------------
/**
 * BR-NOT-23 (FF_NOTIFY_ORDER_EVENTS) for hold, release, force status and deadline extension: the staff reason is
 * staff-only (ADR-010 item 5, party-timeline), so the parties get a neutral notice without it (security M4 L-1).
 */
function notifyOperationsChange(t: TradeContext, order: LockedOrder, status: OrderStatus): void {
  const p = { status, reason: null, byOperations: true };
  notifyOrder(t, order, "order.status_changed_buyer", "buyer", p);
  notifyOrder(t, order, "order.status_changed_supplier", "supplier", p);
}

/** P2002 (Prisma) or 23505 (Postgres) anywhere in the cause chain. */
function isUniqueViolation(err: unknown): boolean {
  const seen = new Set<unknown>();
  let e: unknown = err;
  while (e && typeof e === "object" && !seen.has(e)) {
    seen.add(e);
    const o = e as { code?: unknown; meta?: { code?: unknown }; cause?: unknown };
    if (o.code === "P2002" || o.code === "23505" || o.meta?.code === "23505") return true;
    e = o.cause;
  }
  return false;
}
/** AORD-06 hold (BR-ORD-10): stores the prior status and the reason; D12 overdue → 409. */
export async function holdOrder(t: TradeContext, orderId: string, caller: OrderCaller, input: { reason: string }): Promise<LockedOrder> {
  assertWritable(caller);
  const { order } = await lockOrFail(t, orderId);
  const from = order.status;
  await moveOrder(t, order, { to: "on_hold", action: "hold", caller, data: { onHoldReason: input.reason }, after: { reason: input.reason, fromStatus: from }, note: input.reason });
  notifyOperationsChange(t, order, "on_hold");
  return order;
}

/**
 * AORD-07 release (O5): always to the stored `on_hold_from_status`; a request naming another target is 409. With
 * FF_HOLD_PAUSES_TIMERS off the original deadlines apply (a released overdue order is effectively cancelled at once).
 */
export async function releaseOrder(
  t: TradeContext,
  orderId: string,
  caller: OrderCaller,
  input: { reason: string; target?: OrderStatus | null },
): Promise<LockedOrder> {
  assertWritable(caller);
  const { order } = await lockOrFail(t, orderId);
  const target = order.onHoldFromStatus;
  if (order.status !== "on_hold" || !target) throw new InvalidTransitionError("order", order.status, input.target ?? "unknown", "release");
  if (input.target && input.target !== target) throw new InvalidTransitionError("order", order.status, input.target, "release");
  await moveOrder(t, order, { to: target, action: "release", caller, after: { reason: input.reason }, note: input.reason });
  notifyOperationsChange(t, order, target);
  return order;
}

/**
 * AORD-04 force status (WORKFLOWS last rows; `assertForcedOrderStatus`, outside the table): any lifecycle or side
 * status except `on_hold` (use AORD-06 so `on_hold_from_status` is always set); legal on an order time already ended
 * (the staff rescue path, D12); from On Hold clears the hold columns; the target's own timestamp only when null; audit
 * `order.status_forced` with before / after and the reason; one timeline row. NO stepping, shipment, payment or RFQ
 * side effects.
 */
export async function forceOrderStatus(t: TradeContext, orderId: string, caller: OrderCaller, input: { to: OrderStatus; reason: string }): Promise<LockedOrder> {
  assertWritable(caller);
  if (caller.by !== "admin.orders.intervene") throw new TransitionActorError("order", "any", input.to, "force_status", caller.by);
  const { order } = await lockOrFail(t, orderId);
  const from = order.status;
  if (input.to === "on_hold") throw new InvalidTransitionError("order", from, "on_hold", "force_status");
  assertForcedOrderStatus(from, input.to);
  const data: Record<string, unknown> = {
    ...entryStamps(order, input.to, t.at),
    ...holdColumns(from, input.to, t.at),
    status: input.to,
    statusChangedAt: t.at,
    version: { increment: 1 },
  };
  if (input.to === "rejected" && !order.rejectReason) data.rejectReason = input.reason;
  if (input.to === "cancelled" && !order.cancelReason) data.cancelReason = input.reason;
  // Security M4 L-4: a target that clashes with a partial unique index (another live order of the same inquiry or
  // quotation, or a second cart Draft of the pair) is 409 `invalid_state_transition`, not a 500.
  const { count } = await t.tx.order.updateMany({ where: { id: order.id, status: from }, data: data as never }).catch((err: unknown) => {
    if (isUniqueViolation(err)) throw new InvalidTransitionError("order", from, input.to, "force_status");
    throw err;
  });
  if (count !== 1) throw new InvalidTransitionError("order", from, input.to, "force_status");
  await audit(t.tx, {
    actor: caller.audit,
    action: "order.status_forced",
    entityType: "Order",
    entityId: order.id,
    entityPublicId: order.publicId,
    before: { status: from },
    after: { status: input.to },
    metadata: { reason: input.reason },
    meta: caller.meta,
  });
  await writeOrderEvent(t, {
    orderId: order.id,
    kind: "status_changed",
    fromStatus: from,
    toStatus: input.to,
    party: caller.party,
    note: input.reason,
    metadata: { action: "force_status" },
  });
  order.status = input.to;
  order.version += 1;
  for (const k of ["acceptedAt", "processingStartedAt", "readyAt", "shippedAt", "deliveredAt", "autoConfirmDueAt", "clearedAt", "completedAt", "cancelledAt", "rejectedAt"] as const) {
    if (data[k] instanceof Date) order[k] = data[k] as Date;
  }
  if (from === "on_hold") order.onHoldFromStatus = null;
  notifyOperationsChange(t, order, input.to);
  return order;
}

/**
 * AORD-05 extend the acceptance deadline (BR-ORD-09): non-status; the order must be Pending Supplier Acceptance and not
 * overdue (CTO sign-off 2: a passed deadline is 409, force status is the only rescue); the new deadline must be later
 * than now and than the current one.
 */
export async function extendAcceptanceDeadline(
  t: TradeContext,
  orderId: string,
  caller: OrderCaller,
  input: { newDeadline: Date; reason: string },
): Promise<LockedOrder> {
  assertWritable(caller);
  if (!["admin.orders.intervene", "system"].includes(caller.by)) {
    throw new TransitionActorError("order", "pending_supplier_acceptance", "pending_supplier_acceptance", "extend_deadline", caller.by);
  }
  const { order } = await lockOrFail(t, orderId);
  if (order.status !== "pending_supplier_acceptance") throw new InvalidTransitionError("order", order.status, order.status, "extend_deadline");
  assertNotTimeEnded(t, order, "extend_deadline");
  const current = order.acceptanceDeadline;
  if (input.newDeadline.getTime() <= t.at.getTime() || (current && input.newDeadline.getTime() <= current.getTime())) {
    throw validationFailed([{ path: "newDeadline", message: "Choose a time after the current deadline." }]);
  }
  const { count } = await t.tx.order.updateMany({
    where: { id: order.id, status: "pending_supplier_acceptance" },
    data: {
      acceptanceDeadline: input.newDeadline,
      deadlineExtendedAt: t.at,
      deadlineExtendedById: caller.party.userId,
      deadlineExtendedReason: input.reason,
      version: { increment: 1 },
    },
  });
  if (count !== 1) throw new InvalidTransitionError("order", order.status, order.status, "extend_deadline");
  await audit(t.tx, {
    actor: caller.audit,
    action: "order.deadline_extended",
    entityType: "Order",
    entityId: order.id,
    entityPublicId: order.publicId,
    before: { acceptanceDeadline: current?.toISOString() ?? null },
    after: { acceptanceDeadline: input.newDeadline.toISOString() },
    metadata: { reason: input.reason },
    meta: caller.meta,
  });
  await writeOrderEvent(t, {
    orderId: order.id,
    kind: "deadline_extended",
    party: caller.party,
    note: input.reason,
    metadata: { deadline: input.newDeadline.toISOString() },
  });
  order.acceptanceDeadline = input.newDeadline;
  order.version += 1;
  notifyOperationsChange(t, order, order.status);
  return order;
}

