// Backend package A (T5-09; ADR-011 items 1, 2, 9): DTO builders shared by the finance endpoints (PAY, STL, INV, SFIN).
// Read rules and masking come only from `finance-access` (ADR-011 item 1); the clearance badge only from the shared
// `clearanceState` predicate (item 2). Amounts are `null` + `masked: true` for callers without the amounts right.
import { type Prisma, type DbOrTx } from "@tenzen/db";
import { clearanceState, type PaymentStatus } from "@tenzen/shared";
import { validationFailed } from "../../http/errors";
import type { SessionContext } from "../../session";
import { maskAuditAmounts, mayViewStaffFinanceAmounts, moneyDto, type MoneyDto } from "../finance-access";
import { actorKind, actorNames, auditEventDto } from "../verification";

export type Ctx = SessionContext;

export const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);
export const utcDay = (d: Date): string => d.toISOString().slice(0, 10);
const money = (minor: bigint | number | null | undefined, currency: string): MoneyDto | null =>
  minor === null || minor === undefined ? null : moneyDto(minor, currency);
/** One amount for a caller: the value, or null when masked. */
export const shown = (visible: boolean, minor: bigint | number | null | undefined, currency: string): MoneyDto | null =>
  visible ? money(minor, currency) : null;

/** `name` of a supplier as the consoles show it (brand name when set, else the legal name). */
export const supplierName = (s: { brandName?: string | null; legalName: string }): string => s.brandName?.trim() || s.legalName;

export const supplierRefSelect = { publicId: true, legalName: true, brandName: true, country: true } as const;
export const buyerRefSelect = { publicId: true, name: true, country: true } as const;

export function supplierRef(s: { publicId: string; legalName: string; brandName?: string | null; country?: string | null }) {
  return { id: s.publicId, name: supplierName(s), country: s.country?.trim() || null };
}
export function buyerRef(b: { publicId: string; name: string; country?: string | null }) {
  return { id: b.publicId, name: b.name, country: b.country?.trim() || null };
}

/** components/schemas/ActorRef for a staff user column (null when unset). */
export function staffRef(u: { id: string; name: string } | null | undefined) {
  return u ? { id: u.id, name: u.name, kind: "staff" as const, role: null } : null;
}

// ---- Payments ---------------------------------------------------------------------------------------------------------
export const adminPaymentSelect = {
  id: true,
  status: true,
  amountMinor: true,
  receivedAmountMinor: true,
  refundedAmountMinor: true,
  currency: true,
  receivedAt: true,
  receivedReference: true,
  clearanceEligibleAt: true,
  clearedAt: true,
  clearedBy: { select: { id: true, name: true } },
  onHoldFromStatus: true,
  holdSource: true,
  holdReason: true,
  heldAt: true,
  heldBy: { select: { id: true, name: true } },
  refundDispute: { select: { publicId: true } },
  createdReason: true,
  label: true,
  closedAt: true,
  closeReason: true,
  createdAt: true,
  updatedAt: true,
  version: true,
  order: {
    select: {
      id: true,
      publicId: true,
      status: true,
      hasOpenDispute: true,
      totalMinor: true,
      currency: true,
      fxRateToUsd: true,
      buyerCompanyId: true,
      supplierId: true,
      deliveredAt: true,
      deliveryConfirmedAt: true,
      deletedAt: true,
      buyerCompany: { select: buyerRefSelect },
      supplier: { select: supplierRefSelect },
    },
  },
  settlementItems: { select: { settlement: { select: { publicId: true, status: true } } }, take: 1 },
} as const satisfies Prisma.PaymentSelect;
export type AdminPaymentRow = Prisma.PaymentGetPayload<{ select: typeof adminPaymentSelect }>;

/** The open disputes holding this order's payments (only read for dispute holds). */
export async function openDisputeIds(client: DbOrTx, orderIds: readonly string[]): Promise<Map<string, string[]>> {
  if (!orderIds.length) return new Map();
  const rows = await client.dispute.findMany({
    where: { orderId: { in: [...orderIds] }, status: { in: ["open", "investigating", "waiting_info"] } },
    select: { orderId: true, publicId: true },
    orderBy: { createdAt: "asc" },
  });
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.orderId, [...(out.get(r.orderId) ?? []), r.publicId]);
  return out;
}

/** components/schemas/AdminPayment (staff console). */
export function adminPaymentDto(ctx: Ctx, r: AdminPaymentRow, at: Date, disputes: Map<string, string[]> = new Map()) {
  const visible = mayViewStaffFinanceAmounts(ctx);
  const o = r.order;
  const settlement = r.settlementItems[0]?.settlement ?? null;
  const holdDisputes = r.holdSource === "dispute" ? (disputes.get(o.id) ?? []) : [];
  return {
    id: r.id,
    order: {
      id: o.publicId,
      status: o.status,
      hasOpenDispute: o.hasOpenDispute,
      total: moneyDto(o.totalMinor, o.currency),
      buyer: buyerRef(o.buyerCompany),
      supplier: supplierRef(o.supplier),
      deliveredAt: iso(o.deliveredAt),
      deliveryConfirmedAt: iso(o.deliveryConfirmedAt),
    },
    status: r.status,
    amount: shown(visible, r.amountMinor, r.currency),
    receivedAmount: shown(visible, r.receivedAmountMinor, r.currency),
    refundedAmount: shown(visible, r.refundedAmountMinor, r.currency),
    masked: !visible,
    receivedAt: iso(r.receivedAt),
    receivedReference: r.receivedReference ?? null,
    receiptRecorded: r.receivedAt !== null,
    clearance: clearanceState(
      { status: r.status, clearanceEligibleAt: r.clearanceEligibleAt, holdSource: r.holdSource ?? null },
      { hasOpenDispute: o.hasOpenDispute },
      at,
    ),
    hold:
      r.status === "on_hold" && r.holdSource && r.onHoldFromStatus && r.heldAt
        ? {
            source: r.holdSource,
            fromStatus: r.onHoldFromStatus,
            reason: r.holdReason ?? null,
            heldBy: staffRef(r.heldBy),
            heldAt: r.heldAt.toISOString(),
            ...(r.holdSource === "dispute" ? { disputeIds: holdDisputes } : {}),
          }
        : null,
    clearedAt: iso(r.clearedAt),
    clearedBy: staffRef(r.clearedBy),
    refundDisputeId: r.refundDispute?.publicId ?? null,
    settlement: settlement ? { id: settlement.publicId, status: settlement.status } : null,
    createdReason: r.createdReason,
    label: r.label ?? null,
    closedAt: iso(r.closedAt),
    closeReason: r.closeReason ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    version: r.version,
  };
}

/** Loads payments with the admin select and maps them (keeps the given order). */
export async function adminPaymentsByIds(client: DbOrTx, ctx: Ctx, ids: readonly string[], at: Date) {
  if (!ids.length) return [];
  const rows = await client.payment.findMany({ where: { id: { in: [...ids] } }, select: adminPaymentSelect });
  const disputes = await openDisputeIds(client, rows.filter((r) => r.holdSource === "dispute").map((r) => r.order.id));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => (byId.has(id) ? [adminPaymentDto(ctx, byId.get(id)!, at, disputes)] : []));
}

// ---- Audit history (masked per ADR-011 item 9) -------------------------------------------------------------------------
export async function auditHistory(client: DbOrTx, ctx: Ctx, where: Prisma.AuditLogWhereInput, take = 100) {
  const rows = await client.auditLog.findMany({ where, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take });
  const names = await actorNames(client, rows);
  return rows.map((r) => {
    const e = auditEventDto(r, names);
    const before = maskAuditAmounts(ctx, e.before).value as Record<string, unknown> | null;
    const after = maskAuditAmounts(ctx, e.after).value as Record<string, unknown> | null;
    return { ...e, actor: { ...e.actor, kind: actorKind(r) }, before, after };
  });
}

// ---- Dates ------------------------------------------------------------------------------------------------------------
/** Inclusive UTC date range → [from 00:00, to + 1 day 00:00). `to` before `from` → 422 on `field`. */
export function dayRange(from: string | undefined, to: string | undefined, fields: [string, string]): { gte?: Date; lt?: Date } | undefined {
  if (!from && !to) return undefined;
  const gte = from ? new Date(`${from}T00:00:00.000Z`) : undefined;
  const lt = to ? new Date(new Date(`${to}T00:00:00.000Z`).getTime() + 86_400_000) : undefined;
  if (gte && lt && lt.getTime() <= gte.getTime())
    throw validationFailed([{ path: fields[1], code: "invalid_range", message: "The end date must not be before the start date." }]);
  return { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
}

/** Status counts of every value (0 when absent). */
export function countsOf<S extends string>(values: readonly S[], rows: { key: string; n: number }[]): Record<S, number> {
  const out = Object.fromEntries(values.map((v) => [v, 0])) as Record<S, number>;
  for (const r of rows) if ((values as readonly string[]).includes(r.key)) out[r.key as S] = r.n;
  return out;
}

export const PAYMENT_STATUS_LIST: readonly PaymentStatus[] = [
  "awaiting",
  "received",
  "pending_clearance",
  "cleared",
  "settled",
  "on_hold",
  "refunded",
  "partially_refunded",
];
