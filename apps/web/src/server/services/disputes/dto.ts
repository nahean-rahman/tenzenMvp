// Backend package B (T5-10): response shapes of the dispute endpoints (components/schemas PartyDispute, AdminDispute,
// AdminDisputeSummary, DisputeMessage, DisputeEvidence, DisputeEvent). Built only for a caller that already passed the
// dispute-access check (`via`). Rules:
// - parties never get internal notes (`disputeMessagesWhere`), staff-only timeline rows (`disputeEventsWhere`), staff
//   names (a staff actor is "Tenzen"), staff notes on status changes, escalation details or the payment hold reason;
// - amounts (claimed, refund, payment, clearance held) follow finance-access `mayViewFinanceAmounts` /
//   `mayViewStaffFinanceAmounts` (masked = null + `masked: true`, staff user's own key during view-as, CTO D13); the
//   order total is never masked (B-28);
// - the side of a message or evidence row comes from the `dispute_events` row written with it (metadata `side`), else
//   from the author's membership in the order's companies, else staff.
import { type Prisma, type DbOrTx } from "@tenzen/db";
import {
  can,
  DISPUTE_OPEN_STATUSES,
  type DisputeCategory,
  type DisputeDecision,
  type DisputeEventKind,
  type DisputeStatus,
  type MachineFlags,
  type OrderStatus,
  type PaymentStatus,
} from "@tenzen/shared";
import type { SessionContext } from "../../session";
import { disputeEventsWhere, disputeMessagesWhere, disputeWriteSide, type DisputeReadVia } from "../dispute-access";
import { mayViewFinanceAmounts, mayViewStaffFinanceAmounts, moneyDto, type MoneyDto } from "../finance-access";
import { tradeAttachments, type TradeAttachmentDto } from "../inquiry-threads";
import type { DisputeParty, DisputeSideKind } from "./common";

/** FF_DISPUTE_APPEAL (BR-DSP-14 proposed, B-31): an appeal is possible for 7 days after `resolved_at`. */
export const DISPUTE_APPEAL_DAYS = 7;
const DAY_MS = 86_400_000;
/** Party case view: the newest messages / timeline rows returned inline (the thread itself is unbounded). */
export const PARTY_THREAD_LIMIT = 500;

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const supplierName = (s: { legalName: string; brandName: string | null }) => s.brandName?.trim() || s.legalName;

export const disputeDetailSelect = {
  id: true,
  publicId: true,
  orderId: true,
  openedById: true,
  openedByKind: true,
  category: true,
  description: true,
  amountClaimedMinor: true,
  currency: true,
  priority: true,
  status: true,
  ownerId: true,
  decision: true,
  resolutionNotes: true,
  refundAmountMinor: true,
  firstResponseDue: true,
  resolvedAt: true,
  closedAt: true,
  assignedAt: true,
  investigationStartedAt: true,
  infoRequestedFrom: true,
  infoRequestedAt: true,
  escalatedAt: true,
  escalationReason: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: { id: true, name: true } },
  escalatedBy: { select: { id: true, name: true } },
  escalatedTo: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
  order: {
    select: {
      id: true,
      publicId: true,
      status: true,
      hasOpenDispute: true,
      totalMinor: true,
      currency: true,
      buyerCompanyId: true,
      supplierId: true,
      deletedAt: true,
      buyerCompany: { select: { publicId: true, name: true, country: true } },
      supplier: { select: { publicId: true, legalName: true, brandName: true, country: true } },
    },
  },
} as const satisfies Prisma.DisputeSelect;
export type DisputeDetailRow = Prisma.DisputeGetPayload<{ select: typeof disputeDetailSelect }>;

export async function loadDisputeDetail(client: DbOrTx, id: string): Promise<DisputeDetailRow> {
  return client.dispute.findUniqueOrThrow({ where: { id }, select: disputeDetailSelect });
}

type OrderRow = DisputeDetailRow["order"];

function companyRefs(o: OrderRow) {
  return {
    buyer: { id: o.buyerCompany.publicId, name: o.buyerCompany.name, country: o.buyerCompany.country ?? null },
    supplier: { id: o.supplier.publicId, name: supplierName(o.supplier), country: o.supplier.country ?? null },
  };
}

/** components/schemas/DisputeOrderRef */
function orderRef(o: OrderRow) {
  return {
    id: o.publicId,
    status: o.status as OrderStatus,
    hasOpenDispute: o.hasOpenDispute,
    total: moneyDto(o.totalMinor, o.currency),
    ...companyRefs(o),
  };
}

const money = (visible: boolean, minor: bigint | null | undefined, currency: string): MoneyDto | null =>
  visible && minor !== null && minor !== undefined ? moneyDto(minor, currency) : null;

const staffRef = (u: { id: string; name: string } | null | undefined) => (u ? { id: u.id, name: u.name, kind: "staff" as const, role: null } : null);

// ---- Actors and sides -------------------------------------------------------------------------------------------------
type Viewer = DisputeReadVia;

interface Names {
  users: Map<string, string>;
  buyerName: string;
  supplierName: string;
}

function actor(viewer: Viewer, kind: "buyer" | "supplier" | "staff" | "system", userId: string | null, names: Names) {
  if (kind === "system") return { kind, name: "Tenzen", companyName: null };
  if (kind === "staff") return { kind, name: viewer === "staff" ? (userId ? (names.users.get(userId) ?? "Tenzen staff") : "Tenzen") : "Tenzen", companyName: null };
  const companyName = kind === "buyer" ? names.buyerName : names.supplierName;
  return { kind, name: (userId ? names.users.get(userId) : null) ?? companyName, companyName };
}

async function userNames(client: DbOrTx, ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  const unique = [...new Set([...ids].filter((x): x is string => !!x))];
  if (!unique.length) return new Map();
  const rows = await client.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(rows.map((u) => [u.id, u.name]));
}

const SIDE_EVENT_KINDS: DisputeEventKind[] = ["message_posted", "internal_note", "info_requested", "evidence_added"];
const isSide = (v: unknown): v is DisputeSideKind => v === "buyer" || v === "supplier" || v === "staff";

/** Message and evidence sides recorded on the dispute's timeline rows (server-side only; never sent as such). */
async function recordedSides(client: DbOrTx, disputeId: string) {
  const rows = await client.disputeEvent.findMany({
    where: { disputeId, kind: { in: SIDE_EVENT_KINDS as never } },
    select: { metadata: true },
  });
  const messages = new Map<string, DisputeSideKind>();
  const evidence = new Map<string, DisputeSideKind>();
  for (const r of rows) {
    const m = (r.metadata ?? {}) as { side?: unknown; messageId?: unknown; evidenceIds?: unknown };
    if (!isSide(m.side)) continue;
    if (typeof m.messageId === "string") messages.set(m.messageId, m.side);
    if (Array.isArray(m.evidenceIds)) for (const id of m.evidenceIds) if (typeof id === "string") evidence.set(id, m.side);
  }
  return { messages, evidence };
}

/** Fallback side for rows written outside these endpoints (seed): the author's membership in the order's companies. */
async function membershipSides(client: DbOrTx, order: OrderRow, userIds: readonly string[]): Promise<Map<string, DisputeParty>> {
  const out = new Map<string, DisputeParty>();
  if (!userIds.length) return out;
  const rows = await client.membership.findMany({
    where: {
      userId: { in: [...new Set(userIds)] },
      OR: [
        { companyKind: "buyer", buyerCompanyId: order.buyerCompanyId },
        { companyKind: "supplier", supplierCompanyId: order.supplierId },
      ],
    },
    select: { userId: true, companyKind: true },
  });
  for (const r of rows) if (!out.has(r.userId)) out.set(r.userId, r.companyKind as DisputeParty);
  return out;
}

// ---- Messages, evidence, timeline -------------------------------------------------------------------------------------
export interface MessageRow {
  id: string;
  senderId: string | null;
  body: string;
  isInternal: boolean;
  attachmentFileIds: string[];
  createdAt: Date;
}
export const messageSelect = { id: true, senderId: true, body: true, isInternal: true, attachmentFileIds: true, createdAt: true } as const;

/** components/schemas/DisputeMessage for rows already filtered by dispute-access for `viewer`. */
export async function messageDtos(client: DbOrTx, viewer: Viewer, d: { id: string; order: OrderRow }, rows: readonly MessageRow[]) {
  if (!rows.length) return [];
  const [sides, names, files] = await Promise.all([
    recordedSides(client, d.id),
    userNames(client, rows.map((r) => r.senderId)),
    tradeAttachments(client, rows.flatMap((r) => r.attachmentFileIds)),
  ]);
  const unknown = rows.filter((r) => r.senderId && !sides.messages.has(r.id)).map((r) => r.senderId!);
  const members = await membershipSides(client, d.order, unknown);
  const n: Names = { users: names, ...companyNames(d.order) };
  return rows.map((r) => {
    const side: DisputeSideKind = sides.messages.get(r.id) ?? (r.senderId ? (members.get(r.senderId) ?? "staff") : "staff");
    return {
      id: r.id,
      side,
      author: actor(viewer, r.senderId ? side : "system", r.senderId, n),
      body: r.body,
      internal: r.isInternal,
      attachments: r.attachmentFileIds.map((id) => files.get(id)).filter((a): a is TradeAttachmentDto => !!a),
      createdAt: r.createdAt.toISOString(),
    };
  });
}

const companyNames = (o: OrderRow) => ({ buyerName: o.buyerCompany.name, supplierName: supplierName(o.supplier) });

const evidenceSelect = { id: true, uploadedById: true, fileObjectId: true, note: true, createdAt: true } as const;
type EvidenceRow = { id: string; uploadedById: string; fileObjectId: string | null; note: string | null; createdAt: Date };

/** components/schemas/DisputeEvidence (both sides and staff; every reader of the dispute sees all evidence, BR-DSP-07). */
export async function evidenceDtos(client: DbOrTx, viewer: Viewer, d: { id: string; order: OrderRow }, rows: readonly EvidenceRow[]) {
  if (!rows.length) return [];
  const [sides, names, files] = await Promise.all([
    recordedSides(client, d.id),
    userNames(client, rows.map((r) => r.uploadedById)),
    tradeAttachments(client, rows.map((r) => r.fileObjectId).filter((x): x is string => !!x)),
  ]);
  const members = await membershipSides(client, d.order, rows.filter((r) => !sides.evidence.has(r.id)).map((r) => r.uploadedById));
  const n: Names = { users: names, ...companyNames(d.order) };
  return rows.map((r) => {
    const side: DisputeSideKind = sides.evidence.get(r.id) ?? members.get(r.uploadedById) ?? "staff";
    return {
      id: r.id,
      side,
      uploadedBy: actor(viewer, side, r.uploadedById, n),
      file: r.fileObjectId ? (files.get(r.fileObjectId) ?? null) : null,
      note: r.note ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  });
}

export async function loadEvidenceDtos(client: DbOrTx, viewer: Viewer, d: { id: string; order: OrderRow }, ids?: readonly string[]) {
  const rows = await client.evidence.findMany({
    where: { disputeId: d.id, ...(ids ? { id: { in: [...ids] } } : {}) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: evidenceSelect,
  });
  return evidenceDtos(client, viewer, d, rows);
}

/** Timeline metadata a party may see (public ids and outcomes only). */
const PARTY_METADATA_KEYS = ["action", "decision", "from", "side"] as const;

async function timelineDtos(client: DbOrTx, viewer: Viewer, d: { id: string; order: OrderRow }) {
  const rows = await client.disputeEvent.findMany({
    where: disputeEventsWhere(d.id, viewer),
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    take: viewer === "staff" ? undefined : PARTY_THREAD_LIMIT,
    select: { id: true, kind: true, fromStatus: true, toStatus: true, actorKind: true, actorId: true, note: true, metadata: true, visibility: true, occurredAt: true },
  });
  const n: Names = { users: await userNames(client, rows.map((r) => r.actorId)), ...companyNames(d.order) };
  return rows.map((r) => {
    const meta = (r.metadata ?? {}) as Record<string, unknown>;
    const staffish = r.actorKind === "staff" || r.actorKind === "system";
    return {
      id: r.id,
      kind: r.kind as DisputeEventKind,
      fromStatus: (r.fromStatus as DisputeStatus | null) ?? null,
      toStatus: (r.toStatus as DisputeStatus | null) ?? null,
      actor: actor(viewer, r.actorKind as "buyer" | "supplier" | "staff" | "system", r.actorId, n),
      // Staff notes on status changes stay staff-side; the parties read the thread and the resolution notes.
      note: viewer === "staff" || !staffish ? (r.note ?? null) : null,
      metadata: viewer === "staff" ? meta : Object.fromEntries(PARTY_METADATA_KEYS.filter((k) => k in meta).map((k) => [k, meta[k]])),
      visibility: r.visibility as "parties" | "staff",
      occurredAt: r.occurredAt.toISOString(),
    };
  });
}

// ---- Party view (DSP-03 / DSP-04 and the party write responses) -------------------------------------------------------
export async function partyDisputeDto(client: DbOrTx, ctx: SessionContext, side: DisputeParty, d: DisputeDetailRow, flags: MachineFlags, at: Date) {
  const visible = mayViewFinanceAmounts(ctx, d.order);
  const messages = await client.message.findMany({
    where: disputeMessagesWhere(d.id, side),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PARTY_THREAD_LIMIT,
    select: messageSelect,
  });
  messages.reverse();
  const writer = disputeWriteSide(ctx, d, "respond") === side;
  const appealUntil = flags.FF_DISPUTE_APPEAL === true && d.status === "resolved" && d.resolvedAt ? new Date(d.resolvedAt.getTime() + DISPUTE_APPEAL_DAYS * DAY_MS) : null;
  const names = companyNames(d.order);
  return {
    id: d.publicId,
    order: orderRef(d.order),
    status: d.status as DisputeStatus,
    category: d.category as DisputeCategory,
    description: d.description,
    openedBy: { side: d.openedByKind as DisputeParty, name: d.openedByKind === "buyer" ? names.buyerName : names.supplierName },
    openedAt: d.createdAt.toISOString(),
    amountClaimed: money(visible, d.amountClaimedMinor, d.currency),
    masked: !visible,
    decision: (d.decision as DisputeDecision | null) ?? null,
    resolutionNotes: d.resolutionNotes ?? null,
    refundAmount: money(visible, d.refundAmountMinor, d.currency),
    infoRequestedFrom: (d.infoRequestedFrom as DisputeParty | null) ?? null,
    infoRequestedAt: iso(d.infoRequestedAt),
    resolvedAt: iso(d.resolvedAt),
    closedAt: iso(d.closedAt),
    appealUntil: iso(appealUntil),
    messages: await messageDtos(client, side, d, messages),
    evidence: await loadEvidenceDtos(client, side, d),
    timeline: await timelineDtos(client, side, d),
    actions: {
      reply: writer && d.status !== "closed",
      addEvidence: writer && d.status !== "resolved" && d.status !== "closed",
      appeal: writer && appealUntil !== null && at.getTime() <= appealUntil.getTime(),
    },
  };
}

// ---- Admin views (ADSP-01 / ADSP-02 and the admin write responses) ----------------------------------------------------
const OPEN = DISPUTE_OPEN_STATUSES as readonly string[];

/**
 * BR-DSP-14 (B-31, approved D-31, ungated): priority set by Disputes staff (ADSP-14) and the 48 h first-response target.
 * FF_DISPUTE_MEDIATION keeps gating only the private mediation channels and shared proposals (WF-108, ADSP-13).
 */
function triageFields(d: { priority: string; firstResponseDue: Date | null }) {
  return { priority: d.priority as "low" | "medium" | "high", firstResponseDue: iso(d.firstResponseDue) };
}

/** components/schemas/AdminDisputeSummary. Amount at stake = the claimed amount, else the order total. */
export function adminSummaryDto(d: DisputeDetailRow, visible: boolean, _flags: MachineFlags) {
  const stake = d.amountClaimedMinor ?? (d.currency === d.order.currency ? d.order.totalMinor : null);
  return {
    id: d.publicId,
    order: { id: d.order.publicId, status: d.order.status as OrderStatus },
    ...companyRefs(d.order),
    category: d.category as DisputeCategory,
    amountAtStake: money(visible, stake, d.currency),
    masked: !visible,
    status: d.status as DisputeStatus,
    owner: staffRef(d.owner),
    openedBy: d.openedByKind as DisputeParty,
    openedAt: d.createdAt.toISOString(),
    escalated: d.escalatedAt !== null,
    ...triageFields(d),
    updatedAt: d.updatedAt.toISOString(),
  };
}

export const mayViewDisputeAmounts = (ctx: SessionContext) => mayViewStaffFinanceAmounts(ctx);

/** The actions the caller may take on this dispute now (all false for view-only roles). */
export function adminActions(ctx: SessionContext, d: { status: string; escalatedAt: Date | null }) {
  const m = can(ctx.principal, "admin.disputes.manage");
  const s = d.status;
  return {
    assign: m && OPEN.includes(s),
    startInvestigation: m && s === "open",
    requestInfo: m && s === "investigating",
    resume: m && s === "waiting_info",
    escalate: m && OPEN.includes(s) && d.escalatedAt === null,
    resolve: m && (s === "investigating" || s === "waiting_info"),
    close: m && s === "resolved",
    message: m && s !== "closed",
    addEvidence: m && s !== "resolved" && s !== "closed",
  };
}

const paymentSelect = {
  id: true,
  status: true,
  amountMinor: true,
  currency: true,
  createdReason: true,
  createdAt: true,
  holdSource: true,
  onHoldFromStatus: true,
  holdReason: true,
  heldAt: true,
  heldBy: { select: { id: true, name: true } },
} as const satisfies Prisma.PaymentSelect;

/** components/schemas/AdminDispute */
export async function adminDisputeDto(client: DbOrTx, ctx: SessionContext, d: DisputeDetailRow, flags: MachineFlags) {
  const visible = mayViewDisputeAmounts(ctx);
  const [payments, others] = await Promise.all([
    client.payment.findMany({ where: { orderId: d.orderId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: paymentSelect }),
    client.dispute.findMany({
      where: { orderId: d.orderId, status: { in: [...DISPUTE_OPEN_STATUSES] } },
      orderBy: { createdAt: "asc" },
      select: { id: true, publicId: true },
    }),
  ]);
  const primary = payments.find((p) => p.createdReason === "order_accepted") ?? payments[0] ?? null;
  const disputeHeld = payments.filter((p) => p.status === "on_hold" && p.holdSource === "dispute" && p.currency === d.currency);
  const heldMinor = disputeHeld.reduce((s, p) => s + p.amountMinor, 0n);
  const openIds = others.map((o) => o.publicId);
  const hold =
    primary && primary.status === "on_hold" && primary.holdSource && primary.onHoldFromStatus && primary.heldAt
      ? {
          source: primary.holdSource as "finance" | "dispute",
          fromStatus: primary.onHoldFromStatus as PaymentStatus,
          reason: primary.holdReason ?? null,
          heldBy: staffRef(primary.heldBy),
          heldAt: primary.heldAt.toISOString(),
          ...(primary.holdSource === "dispute" ? { disputeIds: openIds } : {}),
        }
      : null;
  return {
    ...adminSummaryDto(d, visible, flags),
    description: d.description,
    orderContext: orderRef(d.order),
    payment: primary
      ? {
          id: primary.id,
          status: primary.status as PaymentStatus,
          amount: money(visible, primary.amountMinor, primary.currency),
          masked: !visible,
          hold,
        }
      : null,
    clearanceHeld: disputeHeld.length ? money(visible, heldMinor, d.currency) : null,
    decision: (d.decision as DisputeDecision | null) ?? null,
    resolutionNotes: d.resolutionNotes ?? null,
    refundAmount: money(visible, d.refundAmountMinor, d.currency),
    decidedBy: staffRef(d.decidedBy),
    resolvedAt: iso(d.resolvedAt),
    closedAt: iso(d.closedAt),
    infoRequestedFrom: (d.infoRequestedFrom as DisputeParty | null) ?? null,
    infoRequestedAt: iso(d.infoRequestedAt),
    assignedAt: iso(d.assignedAt),
    investigationStartedAt: iso(d.investigationStartedAt),
    escalation: d.escalatedAt
      ? { at: d.escalatedAt.toISOString(), by: staffRef(d.escalatedBy), reason: d.escalationReason ?? "", to: staffRef(d.escalatedTo) }
      : null,
    evidence: await loadEvidenceDtos(client, "staff", d),
    timeline: await timelineDtos(client, "staff", d),
    actions: adminActions(ctx, d),
    otherOpenDisputeIds: others.filter((o) => o.id !== d.id).map((o) => o.publicId),
    version: d.version,
  };
}
