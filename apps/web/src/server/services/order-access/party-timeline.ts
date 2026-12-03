// ADR-010 item 5 (read side of the D8 timeline, order-access): what a party (buyer or supplier reader of the order)
// sees of `order_events`. Written by order-state `writeOrderEvent` only; read here for the party order surfaces
// (SORD-02 and its write responses, SORD-07; the buyer order detail can use the same reader).
//
// - Staff-only rows (`visibility = staff`, and the staff-only kinds `flag_set`, `flag_cleared`, `staff_note`, `nudge`)
//   are never returned to a party.
// - Staff actors are shown as "Tenzen Operations", never a staff name or e-mail; the system as "Tenzen".
// - Staff reasons on hold, release, force status and deadline extension stay on the row but their `note` is returned
//   only to staff; reject and cancel reasons are visible to both parties (BR-ORD-06/07).
// - Buyer and supplier actors are named with their company (D5: order surfaces name the buyer).
import type { DbOrTx, Prisma } from "@tenzen/db";
import type { OrderEventKind, OrderStatus } from "@tenzen/shared";

export const STAFF_ONLY_EVENT_KINDS: readonly OrderEventKind[] = ["flag_set", "flag_cleared", "staff_note", "nudge"];
const STAFF_NOTE_ACTIONS = new Set(["hold", "release", "force_status"]);

/** Party filter for `order_events` of one order. */
export function partyOrderEventsWhere(orderId: string): Prisma.OrderEventWhereInput {
  return { orderId, visibility: "parties", kind: { notIn: [...STAFF_ONLY_EVENT_KINDS] as never } };
}

export interface PartyOrderEvent {
  id: string;
  kind: OrderEventKind;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus | null;
  shipmentId: string | null;
  shipmentStatus: string | null;
  actor: { kind: "buyer" | "supplier" | "staff" | "system"; name: string; companyName: string | null; role: null };
  note: string | null;
  metadata: Record<string, unknown> | null;
  visibility: "parties";
  occurredAt: string;
}

const eventSelect = {
  id: true,
  kind: true,
  fromStatus: true,
  toStatus: true,
  actorKind: true,
  actorCompanyId: true,
  note: true,
  metadata: true,
  occurredAt: true,
  actor: { select: { name: true } },
  shipment: { select: { publicId: true } },
} as const satisfies Prisma.OrderEventSelect;
type EventRow = Prisma.OrderEventGetPayload<{ select: typeof eventSelect }>;

/** Company names for the buyer / supplier actors of the rows (one query per side at most). */
async function companyNames(db: DbOrTx, rows: readonly EventRow[]): Promise<Map<string, string>> {
  const buyerIds = [...new Set(rows.filter((r) => r.actorKind === "buyer" && r.actorCompanyId).map((r) => r.actorCompanyId!))];
  const supplierIds = [...new Set(rows.filter((r) => r.actorKind === "supplier" && r.actorCompanyId).map((r) => r.actorCompanyId!))];
  const out = new Map<string, string>();
  if (buyerIds.length) {
    for (const b of await db.buyerCompany.findMany({ where: { id: { in: buyerIds } }, select: { id: true, name: true } })) out.set(b.id, b.name);
  }
  if (supplierIds.length) {
    const rows2 = await db.supplierCompany.findMany({ where: { id: { in: supplierIds } }, select: { id: true, legalName: true, brandName: true } });
    for (const s of rows2) out.set(s.id, s.brandName ?? s.legalName);
  }
  return out;
}

function partyNote(r: EventRow): string | null {
  if (!r.note) return null;
  if (r.actorKind !== "staff") return r.note;
  const action = (r.metadata as Record<string, unknown> | null)?.action;
  if (r.kind === "deadline_extended") return null;
  if (r.kind === "status_changed" && typeof action === "string" && STAFF_NOTE_ACTIONS.has(action)) return null;
  return r.note;
}

function toPartyEvent(r: EventRow, names: Map<string, string>): PartyOrderEvent {
  const company = r.actorCompanyId ? (names.get(r.actorCompanyId) ?? null) : null;
  const actor =
    r.actorKind === "staff"
      ? { kind: "staff" as const, name: "Tenzen Operations", companyName: null, role: null }
      : r.actorKind === "system"
        ? { kind: "system" as const, name: "Tenzen", companyName: null, role: null }
        : { kind: r.actorKind, name: r.actor?.name ?? company ?? (r.actorKind === "buyer" ? "Buyer" : "Supplier"), companyName: company, role: null };
  const metadata = (r.metadata ?? null) as Record<string, unknown> | null;
  const shipmentStatus = typeof metadata?.shipmentStatus === "string" ? metadata.shipmentStatus : null;
  return {
    id: r.id,
    kind: r.kind as OrderEventKind,
    fromStatus: (r.fromStatus as OrderStatus | null) ?? null,
    toStatus: (r.toStatus as OrderStatus | null) ?? null,
    shipmentId: r.shipment?.publicId ?? null,
    shipmentStatus,
    actor,
    note: partyNote(r),
    metadata: metadata && Object.keys(metadata).length ? metadata : null,
    visibility: "parties",
    occurredAt: r.occurredAt.toISOString(),
  };
}

/** The party timeline of one order, oldest first. Call only after the order access check passed for a party reader. */
export async function partyOrderTimeline(db: DbOrTx, orderId: string): Promise<PartyOrderEvent[]> {
  const rows = await db.orderEvent.findMany({
    where: partyOrderEventsWhere(orderId),
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    select: eventSelect,
  });
  const names = await companyNames(db, rows);
  return rows.map((r) => toPartyEvent(r, names));
}

/** One timeline row as a party sees it (SORD-07 response), or null when it is not party-visible. */
export async function partyOrderEvent(db: DbOrTx, eventId: string): Promise<PartyOrderEvent | null> {
  const r = await db.orderEvent.findFirst({
    where: { id: eventId, visibility: "parties", kind: { notIn: [...STAFF_ONLY_EVENT_KINDS] as never } },
    select: eventSelect,
  });
  if (!r) return null;
  return toPartyEvent(r, await companyNames(db, [r]));
}
