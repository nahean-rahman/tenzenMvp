// ADR-011 items 1 and 8: the ticket state service. `moveTicket` is the ONLY code that changes `tickets.status` from M5 on
// (the M2 requester paths in services/tickets.ts move onto it in T5-11). Tickets take no trade lock (ADR-011 item 1):
// `lockTickets` locks rows `FOR UPDATE` in ascending id (ticket merge locks both). Every move refuses a "view as" session
// first, checks the machine row and the caller's permission key (409 / 403), writes one audit row through transition()
// and one `ticket_events` row, and applies a status-guarded update (count 1, else 409) bumping `tickets.version`.
// SLA (BR-TKT-03): entering Pending stamps the pause; leaving it pushes the resolution due time (./sla.ts).
import { Prisma } from "@tenzen/db";
import { assertTransitionBy, InvalidTransitionError, ticketMachine, type TicketStatus } from "@tenzen/shared";
import { transition } from "../../audit";
import { assertWriteAllowed } from "../../http/write-gate";
import type { OrderCaller } from "../order-state/events";
import type { TicketPriorityValue } from "../ticket-sla";
import type { LockOptions, TradeContext } from "../trade-state";
import { writeTicketEvent } from "./events";
import { slaResumeColumns } from "./sla";

export interface LockedTicket {
  id: string;
  publicId: string;
  status: TicketStatus;
  priority: TicketPriorityValue;
  category: string;
  requesterId: string;
  companyKind: "buyer" | "supplier" | null;
  buyerCompanyId: string | null;
  supplierCompanyId: string | null;
  assigneeId: string | null;
  subject: string;
  resolutionDue: Date | null;
  firstResponseDue: Date | null;
  firstRespondedAt: Date | null;
  slaPausedAt: Date | null;
  slaPausedMs: bigint;
  mergedIntoId: string | null;
  version: number;
}

const HELD = new WeakMap<object, Map<string, LockedTicket>>();
const heldTickets = (t: TradeContext) => {
  let m = HELD.get(t.locks);
  if (!m) HELD.set(t.locks, (m = new Map()));
  return m;
};
/** The locked copy this transaction holds (moves only work on it). */
export const heldTicket = (t: TradeContext, id: string): LockedTicket | undefined => heldTickets(t).get(id);

const asDate = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)));

/** Locks tickets `FOR UPDATE` (jobs: `SKIP LOCKED`), ascending id, and re-reads them under the lock. */
export async function lockTickets(t: TradeContext, ids: readonly string[], o: LockOptions = {}): Promise<LockedTicket[]> {
  const sorted = [...new Set(ids)].sort();
  if (!sorted.length) return [];
  const clause = o.skipLocked ? Prisma.sql`FOR UPDATE SKIP LOCKED` : Prisma.sql`FOR UPDATE`;
  const rows = await t.tx.$queryRaw<Record<string, unknown>[]>`
    SELECT id::text AS id, public_id, status::text AS status, priority::text AS priority, category,
           requester_id::text AS requester_id, company_kind::text AS company_kind,
           buyer_company_id::text AS buyer_company_id, supplier_company_id::text AS supplier_company_id,
           assignee_id::text AS assignee_id, subject, resolution_due, first_response_due, first_responded_at,
           sla_paused_at, sla_paused_ms, merged_into_id::text AS merged_into_id, version
      FROM tickets WHERE id = ANY(${sorted}::uuid[]) ORDER BY id ${clause}`;
  const out = rows.map(
    (r): LockedTicket => ({
      id: String(r.id),
      publicId: String(r.public_id),
      status: r.status as TicketStatus,
      priority: r.priority as TicketPriorityValue,
      category: String(r.category),
      requesterId: String(r.requester_id),
      companyKind: (r.company_kind as "buyer" | "supplier" | null) ?? null,
      buyerCompanyId: (r.buyer_company_id as string | null) ?? null,
      supplierCompanyId: (r.supplier_company_id as string | null) ?? null,
      assigneeId: (r.assignee_id as string | null) ?? null,
      subject: String(r.subject),
      resolutionDue: asDate(r.resolution_due),
      firstResponseDue: asDate(r.first_response_due),
      firstRespondedAt: asDate(r.first_responded_at),
      slaPausedAt: asDate(r.sla_paused_at),
      slaPausedMs: BigInt(r.sla_paused_ms as bigint | number | string),
      mergedIntoId: (r.merged_into_id as string | null) ?? null,
      version: Number(r.version),
    }),
  );
  const held = heldTickets(t);
  for (const r of out) held.set(r.id, r);
  return out;
}

export interface TicketMoveInput {
  to: TicketStatus;
  /** assign, set_pending, resume, resolve, customer_reply, auto_close, reopen, close, merge. */
  action: string;
  caller: OrderCaller;
  data?: Record<string, unknown>;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  note?: string | null;
  eventVisibility?: "parties" | "staff";
  eventMetadata?: Record<string, unknown>;
}

/** Status stamps and SLA pause columns for a move (CHECK tickets_m5_ck: Resolved needs type + summary from `data`). */
function moveColumns(tk: LockedTicket, to: TicketStatus, at: Date): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (to === "pending") out.slaPausedAt = at;
  if (tk.status === "pending") Object.assign(out, slaResumeColumns(tk, at));
  if (to === "resolved") out.resolvedAt = at;
  if (to === "closed") out.closedAt = at;
  if (to === "assigned" && (tk.status === "resolved" || tk.status === "closed")) {
    Object.assign(out, { resolvedAt: null, closedAt: null, resolutionType: null, resolutionSummary: null, reopenedCount: { increment: 1 } });
  }
  return out;
}

/** One ticket status change. Returns the audit action written. */
export async function moveTicket(t: TradeContext, row: LockedTicket, m: TicketMoveInput): Promise<string> {
  assertWriteAllowed(m.caller);
  const tk = heldTicket(t, row.id);
  if (!tk) throw new Error(`ticket-state: ticket ${row.id} must be locked in this transaction before it moves`);
  const from = tk.status;
  if (from === m.to) throw new InvalidTransitionError("ticket", from, m.to, m.action);
  assertTransitionBy(ticketMachine, from, m.to, m.action, m.caller.by, t.flags);
  const action = await transition(t.tx, {
    entity: "ticket",
    entityId: tk.id,
    entityPublicId: tk.publicId,
    from,
    to: m.to,
    action: m.action as never,
    actor: m.caller.audit,
    before: m.before,
    after: m.after,
    metadata: m.metadata,
    meta: m.caller.meta,
    flags: t.flags,
  });
  const cols = moveColumns(tk, m.to, t.at);
  const data = { ...cols, ...m.data, status: m.to, version: { increment: 1 } };
  const { count } = await t.tx.ticket.updateMany({ where: { id: tk.id, status: from }, data: data as never });
  if (count !== 1) throw new InvalidTransitionError("ticket", from, m.to, m.action);
  await writeTicketEvent(t, {
    ticketId: tk.id,
    kind: "status_changed",
    fromStatus: from,
    toStatus: m.to,
    party: m.caller.party,
    visibility: m.eventVisibility,
    note: m.note ?? null,
    metadata: { action: m.action, ...(m.eventMetadata ?? {}) },
  });
  tk.status = m.to;
  tk.version += 1;
  if (m.to === "pending") tk.slaPausedAt = t.at;
  else if (from === "pending") {
    tk.slaPausedAt = null;
    if (cols.resolutionDue instanceof Date) tk.resolutionDue = cols.resolutionDue;
    if (typeof cols.slaPausedMs === "bigint") tk.slaPausedMs = cols.slaPausedMs;
  }
  // A new assignee (assign) or none at all (unassign, B-30) is mirrored on the held row.
  const nextAssignee = (m.data as { assigneeId?: unknown } | undefined)?.assigneeId;
  if (typeof nextAssignee === "string" || nextAssignee === null) tk.assigneeId = nextAssignee;
  if (row !== tk) Object.assign(row, tk);
  return action;
}

/**
 * TKT-11 (scope §5 M9, BR-TKT-04): merge `source` into `target`. Lock BOTH tickets first (`lockTickets(t, [a, b])`,
 * ascending). The source moves to Closed with `merge` (`resolution_type = duplicate`, `merged_into_id`), a `merged`
 * event on the target; the target must be open (not Closed, not itself merged) and differ from the source (409).
 */
export async function mergeTicket(
  t: TradeContext,
  source: LockedTicket,
  target: LockedTicket,
  caller: OrderCaller,
  input: { note?: string | null } = {},
): Promise<void> {
  assertWriteAllowed(caller);
  if (source.id === target.id || target.status === "closed" || target.mergedIntoId !== null)
    throw new InvalidTransitionError("ticket", target.status, target.status, "merge_into");
  await moveTicket(t, source, {
    to: "closed",
    action: "merge",
    caller,
    data: { mergedIntoId: target.id, resolutionType: "duplicate", resolutionSummary: `Merged into ${target.publicId}` },
    metadata: { mergedInto: target.publicId },
    note: input.note ?? null,
    eventMetadata: { mergedInto: target.publicId },
  });
  await writeTicketEvent(t, { ticketId: target.id, kind: "merged", party: caller.party, metadata: { mergedFrom: source.publicId } });
}
