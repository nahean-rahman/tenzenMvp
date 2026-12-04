// ADR-011 item 8 (CTO D9): the dispute timeline. `writeDisputeEvent` is the ONLY writer of `dispute_events`; it runs in
// the same transaction as the audit row of the change it records, shaped like `order_events` (ADR-010 item 5). Parties
// read `visibility = parties` rows only; staff-only kinds (`internal_note`, `escalated`, `assigned`) are always `staff`
// (CHECK dispute_events_ck requires it for the first two; `assigned` names staff owners, so it is staff-only too).
// Metadata carries public IDs and statuses only: never IP, user agent, amounts or e-mail addresses.
import type { DisputeEventKind, DisputeStatus } from "@tenzen/shared";
import type { OrderParty } from "../order-state/events";
import type { TradeContext } from "../trade-state";

export const DISPUTE_EVENT_NOTE_MAX = 2000;
/** Kinds only staff may see (CHECK dispute_events_ck for `internal_note` / `escalated`; `assigned` by rule, T5-13). */
export const STAFF_ONLY_DISPUTE_EVENT_KINDS: readonly DisputeEventKind[] = ["internal_note", "escalated", "assigned"];

export interface DisputeEventInput {
  disputeId: string;
  kind: DisputeEventKind;
  /** Only for `status_changed` (the opening entry has no source). */
  fromStatus?: DisputeStatus | null;
  toStatus?: DisputeStatus | null;
  party: OrderParty;
  /** Defaults to `parties`; staff-only kinds are always `staff`. */
  visibility?: "parties" | "staff";
  /** ≤ 2,000 characters, non-blank (CHECK); longer notes are cut. */
  note?: string | null;
  metadata?: Record<string, unknown>;
}

/** Writes one `dispute_events` row in the transaction; returns its id. */
export async function writeDisputeEvent(t: TradeContext, e: DisputeEventInput): Promise<string> {
  const note = e.note?.trim() ? e.note.trim().slice(0, DISPUTE_EVENT_NOTE_MAX) : null;
  const staffOnly = STAFF_ONLY_DISPUTE_EVENT_KINDS.includes(e.kind);
  const row = await t.tx.disputeEvent.create({
    data: {
      disputeId: e.disputeId,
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
