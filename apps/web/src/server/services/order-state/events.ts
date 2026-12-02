// ADR-010 item 5 (CTO D8): the order timeline. `writeOrderEvent` is the ONLY writer of `order_events`; it runs in the
// same transaction as the audit row of the change it records. `audit_logs` stays the staff audit trail and is never
// read by party surfaces; parties read `order_events` (staff actors shown as "Tenzen Operations", staff-only kinds and
// staff notes filtered by the read side, T4-10).
//
// Metadata carries public IDs and shipment statuses only: never IP, user agent, amounts or e-mail addresses.
import type { OrderEventKind, OrderStatus } from "@tenzen/shared";
import type { AuditActor } from "@tenzen/db";
import { SYSTEM_ACTOR, type RequestMeta } from "../../audit";
import type { TradeContext } from "../trade-state";

/** Who caused a timeline entry (`order_events.actor_kind`, `actor_id`, `actor_company_id`). */
export interface OrderParty {
  kind: "buyer" | "supplier" | "staff" | "system";
  /** null for the system. */
  userId: string | null;
  /** The buyer or supplier company the actor acted for; null for staff and the system. */
  companyId: string | null;
}

/**
 * The caller of an order-state action, as the endpoint resolved it (ADR-010 item 2, CTO D2).
 * - `by`: the permission key the endpoint checked, or `system`; moves assert it is an actor of the machine row (403).
 * - `audit`: the audit actor (`actorOf(ctx, …)`; staff while impersonating, which the service refuses anyway).
 * - `party`: the timeline actor.
 */
export interface OrderCaller {
  by: string;
  audit: AuditActor;
  party: OrderParty;
  meta?: RequestMeta;
  /**
   * The session's "view as" overlay (`ctx.impersonation`), if any (BR-IMP-02): every M4 write is 403
   * `impersonation_read_only` (order-access `assertOrderWriteAllowed`, the one implementation of that rule).
   */
  impersonation?: unknown;
}

export const SYSTEM_PARTY: OrderParty = { kind: "system", userId: null, companyId: null };

/** The system actor (jobs, automatic moves). `triggeredBy` (a user caller) goes into audit metadata. */
export function systemCaller(triggeredBy?: OrderCaller): OrderCaller {
  return { by: "system", audit: SYSTEM_ACTOR, party: SYSTEM_PARTY, meta: triggeredBy?.meta };
}

export interface OrderEventInput {
  orderId: string;
  shipmentId?: string | null;
  kind: OrderEventKind;
  /** Only for `status_changed` (the CHECK requires to ≠ from there and both null elsewhere). */
  fromStatus?: OrderStatus | null;
  toStatus?: OrderStatus | null;
  party: OrderParty;
  visibility?: "parties" | "staff";
  /** ≤ 2,000 characters, non-blank (CHECK). */
  note?: string | null;
  metadata?: Record<string, unknown>;
}

export const ORDER_EVENT_NOTE_MAX = 2000;

/** Writes one `order_events` row in the transaction; returns its id. */
export async function writeOrderEvent(t: TradeContext, e: OrderEventInput): Promise<string> {
  const note = e.note?.trim() ? e.note.trim().slice(0, ORDER_EVENT_NOTE_MAX) : null;
  const row = await t.tx.orderEvent.create({
    data: {
      orderId: e.orderId,
      shipmentId: e.shipmentId ?? null,
      kind: e.kind as never,
      fromStatus: e.kind === "status_changed" ? (e.fromStatus ?? null) : null,
      toStatus: e.kind === "status_changed" ? (e.toStatus ?? null) : null,
      actorKind: e.party.kind,
      actorId: e.party.kind === "system" ? null : e.party.userId,
      actorCompanyId: e.party.kind === "buyer" || e.party.kind === "supplier" ? e.party.companyId : null,
      visibility: e.visibility ?? "parties",
      note,
      metadata: (e.metadata ?? {}) as object,
      occurredAt: t.at,
    },
    select: { id: true },
  });
  return row.id;
}
