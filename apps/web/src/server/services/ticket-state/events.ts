// ADR-011 item 8 (CTO D9): the ticket timeline. `writeTicketEvent` is the ONLY writer of `ticket_events`, called in the
// same transaction as the audit row (order_events shape). Staff-only kinds (`internal_note`, `escalated`,
// `escalation_closed`) are always `staff`; the CRON-07 SLA kinds are written by the system only (CHECK ticket_events_ck).
import type { TicketEventKind, TicketStatus } from "@tenzen/shared";
import type { OrderParty } from "../order-state/events";
import type { TradeContext } from "../trade-state";

export const TICKET_EVENT_NOTE_MAX = 2000;
export const STAFF_ONLY_TICKET_EVENT_KINDS: readonly TicketEventKind[] = ["internal_note", "escalated", "escalation_closed"];

export interface TicketEventInput {
  ticketId: string;
  kind: TicketEventKind;
  fromStatus?: TicketStatus | null;
  toStatus?: TicketStatus | null;
  party: OrderParty;
  visibility?: "parties" | "staff";
  note?: string | null;
  metadata?: Record<string, unknown>;
}

/** Writes one `ticket_events` row in the transaction; returns its id. */
export async function writeTicketEvent(t: Pick<TradeContext, "tx" | "at">, e: TicketEventInput): Promise<string> {
  const note = e.note?.trim() ? e.note.trim().slice(0, TICKET_EVENT_NOTE_MAX) : null;
  const staffOnly = STAFF_ONLY_TICKET_EVENT_KINDS.includes(e.kind);
  const row = await t.tx.ticketEvent.create({
    data: {
      ticketId: e.ticketId,
      kind: e.kind,
      fromStatus: e.kind === "status_changed" ? (e.fromStatus ?? null) : null,
      toStatus: e.kind === "status_changed" ? (e.toStatus ?? null) : null,
      actorKind: e.party.kind,
      actorId: e.party.kind === "system" ? null : e.party.userId,
      actorCompanyId: e.party.kind === "buyer" || e.party.kind === "supplier" ? e.party.companyId : null,
      visibility: staffOnly ? "staff" : (e.visibility ?? "parties"),
      note,
      metadata: (e.metadata ?? {}) as object,
      occurredAt: t.at,
    },
    select: { id: true },
  });
  return row.id;
}
