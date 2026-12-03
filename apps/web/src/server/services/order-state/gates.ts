// ADR-010 item 9 (T4-43, review M4 R-4): the ONE place that assembles the order write gates and the order-state caller.
// order-access owns the rules (`supplierOrderWriteAllowed`, BR-SUP-04 with B-25 / B-90; `assertOrderWriteAllowed`,
// BR-IMP-02); moves.ts owns the B-88 hold gate (`assertOrderNotHeld`). Every supplier order, shipment, document and
// message write calls `assertSupplierOrderWrite` on the LOCKED order (the supplier's status is read fresh inside the
// transaction), and every endpoint builds its caller with `orderCaller`. A copy of either elsewhere is a review finding.
import { actorOf, type RequestMeta } from "../../audit";
import type { SessionContext } from "../../session";
import { assertSupplierOrderWriteAllowed, type SupplierOrderWriteAction } from "../order-access";
import type { TradeContext } from "../trade-state";
import type { OrderCaller } from "./events";
import { assertOrderNotHeld } from "./moves";

/**
 * The order-state caller of a session (ADR-010 item 2: `by` = the permission key the route checked). `kind` is the side
 * the caller acts for: buyer / supplier (with that company id) or staff (no company).
 */
export function orderCaller(
  ctx: SessionContext,
  kind: "buyer" | "supplier" | "staff",
  by: string,
  companyId: string | null,
  meta?: RequestMeta,
): OrderCaller {
  return {
    by,
    audit: kind === "staff" ? actorOf(ctx) : actorOf(ctx, kind),
    party: { kind, userId: ctx.user.id, companyId: kind === "staff" ? null : companyId },
    meta,
    impersonation: ctx.impersonation ?? undefined,
  };
}

export interface SupplierWriteGateOptions {
  /** `accept` for SORD-03 (BR-SUP-07 / B-90); every other write is `write`. */
  action?: SupplierOrderWriteAction;
  /** The `attemptedAction` of a 409 (default: `action`). */
  attemptedAction?: string;
  /** Apply the B-88 hold gate (FF_HOLD_PAUSES_TIMERS). Order messages pass false: the thread stays open on hold. */
  hold?: boolean;
}

/**
 * BR-IMP-02, B-88 (`order_on_hold`, flag on) and BR-SUP-04 / B-25 / B-90 for a supplier write on a locked order. A
 * non-supplier caller passes through (buyer and staff rules live in the machine and the endpoints).
 */
export async function assertSupplierOrderWrite(
  t: TradeContext,
  caller: OrderCaller,
  order: { status: string; onHoldFromStatus?: string | null; supplierId: string },
  o: SupplierWriteGateOptions = {},
): Promise<void> {
  if (caller.party.kind !== "supplier") return;
  const action = o.action ?? "write";
  if (o.hold !== false) assertOrderNotHeld(t, order, caller, o.attemptedAction ?? action);
  const s = await t.tx.supplierCompany.findUnique({ where: { id: order.supplierId }, select: { status: true } });
  assertSupplierOrderWriteAllowed(
    caller,
    { status: order.status, onHoldFromStatus: order.onHoldFromStatus ?? null, supplierStatus: s?.status ?? "suspended" },
    t.flags,
    action,
  );
}
