// The ONE writer of order flags (`flag_hits` with `order_flag_type`, scope §6 S4, CTO D3): AORD-10 staff flags and the
// rule-raised `delivery_issue` of ORD-08 (BR-ORD-36 proposed, B-91, FF_DELIVERY_CONDITION_ALERTS) both come through
// `raiseOrderFlag`, inside the caller's runTradeTransaction and under the order's row lock. Each flag writes its audit
// row `order.flagged` and a staff-only `flag_set` timeline row (ADR-010 item 5); parties never see either.
//
// One open flag per type per order: a second staff flag of an open type is 409 `already_exists`; a rule that finds its
// type already open writes nothing (the open flag already tells Operations).
import type { OrderFlagType } from "@tenzen/shared";
import { audit } from "../audit";
import { conflict } from "../http/errors";
import { writeOrderEvent, type OrderCaller } from "./order-state";
import type { TradeContext } from "./trade-state";

export interface OrderFlagInput {
  type: OrderFlagType;
  /** The staff note (AORD-10) or the rule's reason; stored as `flag_hits.reason`. */
  note: string;
  /** `staff` (AORD-10) or `rule` (raised by the system); `rule` is recorded in `details.source`. */
  source: "staff" | "rule";
  /** Extra facts for `flag_hits.details` (public IDs only). */
  details?: Record<string, unknown>;
}

const alreadyOpen = (flagId?: string) =>
  conflict("already_exists", "This order already has an open flag of this type.", flagId ? { flagId } : undefined);

/**
 * Raises an order flag on a LOCKED order. Returns the new flag id, or null when a rule finds the type already open.
 * The caller is the staff member (AORD-10) or `systemCaller()` for a rule.
 */
export async function raiseOrderFlag(
  t: TradeContext,
  order: { id: string; publicId: string },
  caller: OrderCaller,
  input: OrderFlagInput,
): Promise<string | null> {
  const open = await t.tx.flagHit.findFirst({
    where: { orderId: order.id, orderFlagType: input.type, status: "open" },
    select: { id: true },
  });
  if (open) {
    if (input.source === "rule") return null;
    throw alreadyOpen(open.id);
  }
  const note = input.note.trim();
  const f = await t.tx.flagHit
    .create({
      data: {
        targetType: "order",
        targetId: order.id,
        orderId: order.id,
        orderFlagType: input.type,
        action: "flag",
        reason: note,
        createdById: input.source === "staff" ? caller.party.userId : null,
        details: { source: input.source, orderId: order.publicId, ...(input.details ?? {}) },
      },
      select: { id: true },
    })
    .catch((err: unknown) => {
      if ((err as { code?: unknown })?.code === "P2002") throw alreadyOpen();
      throw err;
    });
  await audit(t.tx, {
    actor: caller.audit,
    action: "order.flagged",
    entityType: "Order",
    entityId: order.id,
    entityPublicId: order.publicId,
    after: { flagId: f.id, type: input.type },
    metadata: { note, source: input.source },
    meta: caller.meta,
  });
  await writeOrderEvent(t, {
    orderId: order.id,
    kind: "flag_set",
    party: caller.party,
    visibility: "staff",
    note,
    metadata: { type: input.type },
  });
  return f.id;
}
