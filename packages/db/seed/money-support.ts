// M5 money, trust and support seed (T5-05; scope §6 "Seed", ADR-011, CTO D2–D9; data in seed/data/money-support.ts).
// FICTIONAL. Writes, for the orders of seed/data/money-support.ts (created with every other order by fulfilment.ts):
// - payments in every status with their history on the order timeline (`payment_status`) and audit rows, including the
//   spec 11 payments' history; holds by Finance and by disputes (S1), refunds linked to the deciding dispute;
// - settlements Scheduled (USD above $50,000 with one approval; BDT at the FX-03 rate) and Failed (S2), next to the
//   spec 11 Processing / Paid rows; Finance invoice records with their own `invoice_document` files (D6);
// - disputes in every status and with every decision, evidence from both sides (`dispute_evidence` files), the 3-way
//   thread with internal notes and the `dispute_events` timeline (D9) of every dispute;
// - tickets in every status and priority (at risk, breached, Pending, Resolved 6 days ago, merged, escalated, internal
//   channel), their messages, `ticket_events` (D9) and `ticket_escalations` (BR-TKT-07);
// - KB drafts, canned responses, notification templates per event and channel (S7), SLA policies (BR-TKT-02, read-only),
//   flag-only escalation rules and agent profiles (D-10).
// Repairs (guarded, idempotent) converge rows of earlier seeds and the migration backfill: DSP-0108 category, DSP-0107
// workflow stamps, the ORD-23871 hold time, TKT-8745 SLA pause.
// Idempotent: deterministic ids, ON CONFLICT DO NOTHING, updates only while a row still holds the old seed value.
import type { Prisma } from "../src/generated/client";
import {
  CANNED_RESPONSES,
  DISPUTES,
  KB_DRAFTS,
  M5_INVOICES,
  M5_ORDERS,
  M5_SETTLEMENTS,
  NOTIFICATION_EVENT_KEYS,
  PAYMENT_HISTORY,
  TICKETS,
  type DisputeDef,
  type PayStep,
  type TicketDef,
  type TicketPriority,
} from "./data/money-support";
import { seedSupplierBankAccounts } from "./bank-accounts";
import { M4_ORDERS } from "./data/fulfilment";
import { DRAFT_NOTE } from "./data/help";
import { publicIds, pid, seedFiles, takenIds, type FileSpec } from "./fulfilment";
import { addDays, d, insertMany, log, raiseCounterAbove, uid, type Db } from "./helpers";
import { userId } from "./identity";
import { buyerUser, ORDERS as SPEC11_ORDERS, supplierUser } from "./trade";

const u = (email: string) => userId(`${email}@example.test`);
const nusrat = u("nusrat.jahan");
const sabbir = u("sabbir.rahman");
const mitu = u("mitu.chowdhury");
const arif = u("arif.hossain");
const superAdmin = u("super.admin");

const SEED_META = { seed: true, fictional: true } as const;
type Json = Prisma.InputJsonValue;

const orderDef = (id: string) => {
  const m5 = [...M5_ORDERS, ...M4_ORDERS].find((o) => o.id === id);
  if (m5) return { buyer: m5.buyer, supplier: m5.supplier, amount: BigInt(m5.qty) * BigInt(m5.price), currency: m5.cur ?? "USD" };
  const s = SPEC11_ORDERS.find((o) => o.id === id)!;
  return { buyer: s.buyer, supplier: s.supplier, amount: BigInt(s.qty) * BigInt(s.price), currency: s.cur ?? "USD" };
};
const partyUser = (order: string, party: "buyer" | "supplier") =>
  party === "buyer" ? buyerUser(orderDef(order).buyer) : supplierUser(orderDef(order).supplier);
const partyCompany = (order: string, party: "buyer" | "supplier") => uid(party === "buyer" ? orderDef(order).buyer : orderDef(order).supplier);

// ---- BR-TKT-02 due times (copy of apps/web/src/server/services/ticket-sla.ts; B-30 calendar) ----------------------------

const HOUR = 3_600_000;
const DHAKA = 6 * HOUR;
const SLA: Record<TicketPriority, { first: number; resolution: { hours: number } | { businessDays: number } }> = {
  urgent: { first: 1, resolution: { hours: 8 } },
  high: { first: 4, resolution: { hours: 24 } },
  medium: { first: 8, resolution: { businessDays: 3 } },
  low: { first: 24, resolution: { businessDays: 5 } },
};
function addBusinessHours(from: Date, hours: number): Date {
  let remaining = hours * HOUR;
  let t = from.getTime();
  for (let guard = 0; guard < 3660; guard += 1) {
    const local = new Date(t + DHAKA);
    const [y, m, day] = [local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()];
    const open = Date.UTC(y, m, day, 9) - DHAKA;
    const close = Date.UTC(y, m, day, 18) - DHAKA;
    if (local.getUTCDay() <= 4 && t < close) {
      const start = Math.max(t, open);
      if (remaining <= close - start) return new Date(start + remaining);
      remaining -= close - start;
    }
    t = Date.UTC(y, m, day + 1, 9) - DHAKA;
  }
  throw new Error("seed: business-hours target too far");
}
export function seedSlaDue(priority: TicketPriority, from: Date): { firstResponseDue: Date; resolutionDue: Date } {
  const t = SLA[priority];
  const r = t.resolution;
  return {
    firstResponseDue: new Date(from.getTime() + t.first * HOUR),
    resolutionDue: "hours" in r ? new Date(from.getTime() + r.hours * HOUR) : addBusinessHours(from, r.businessDays * 9),
  };
}

// ---- helpers ------------------------------------------------------------------------------------------------------------

/** Status a payment held in `steps[i]` came from (the status before the hold). */
const priorOf = (steps: PayStep[], i: number) => steps[i - 1]!.to;
const finalStatus = <T extends { to: string }>(steps: T[], initial: T["to"]): T["to"] => steps.at(-1)?.to ?? initial;

const PAYMENT_ACTION = (prev: string | null, to: string) =>
  prev === null ? "payment.created" : prev === "on_hold" ? "payment.released" : `payment.${to}`;

export async function seedMoneySupport(db: Db): Promise<void> {
  await repairEarlierSeeds(db);
  const orderIds = [...new Set([...PAYMENT_HISTORY.map((p) => p.order), ...DISPUTES.map((x) => x.order)])];
  const ord = await publicIds(db, "orders", orderIds);
  const present = (order: string) => ord.has(order);

  await seedDisputes(db, present);
  await seedPayments(db, present);
  await seedPaymentTimeline(db, ord);
  await seedSettlements(db, present);
  await seedSupplierBankAccounts(db); // UX-4: the account the settlements' last 4 point at
  await seedInvoices(db, present);
  await seedDisputeTimeline(db, ord);
  await seedTickets(db);
  await seedSupportContent(db);
}

// ---- repairs ------------------------------------------------------------------------------------------------------------

async function repairEarlierSeeds(db: Db): Promise<void> {
  let n = 0;
  // BR-DSP-06 label (the M4 seed wrote "Damaged goods").
  n += (await db.dispute.updateMany({ where: { id: uid("DSP-0108"), category: "Damaged goods" }, data: { category: "Damaged" } })).count;
  // The migration backfill stamps DSP-0107 with its last update; the spec 11 assignment and investigation was 15 Nov.
  const at0107 = d("2026-11-15T10:00:00Z");
  const old0107 = d("2026-11-18T10:00:00Z");
  for (const col of ["assignedAt", "investigationStartedAt"] as const)
    n += (await db.dispute.updateMany({ where: { id: uid("DSP-0107"), OR: [{ [col]: null }, { [col]: old0107 }] }, data: { [col]: at0107 } })).count;
  // The migration backfill sets held_at = updated_at; the DSP-0107 hold started when the dispute opened (13 Nov).
  n += await db.$executeRaw`UPDATE payments SET held_at = ${d("2026-11-13T09:00:00Z")}
    WHERE id = ${uid("pay:ORD-23871")}::uuid AND status = 'on_hold' AND hold_source = 'dispute' AND held_at = updated_at`;
  // BR-TKT-03: TKT-8745 is Pending since the agent's reply (25 Nov 11:00), so its SLA is paused from then.
  n += (await db.ticket.updateMany({ where: { id: uid("TKT-8745"), status: "pending", slaPausedAt: null }, data: { slaPausedAt: d("2026-11-25T11:00:00Z") } })).count;
  if (n) log("M5 repairs (earlier seeds)", n);
}

// ---- disputes -----------------------------------------------------------------------------------------------------------

async function seedDisputes(db: Db, present: (order: string) => boolean): Promise<void> {
  const fresh = DISPUTES.filter((x) => !x.existing && present(x.order));
  const taken = await takenIds(db, "DSP", fresh.map((x) => x.id));
  await insertMany("disputes (M5)", fresh, (rows) =>
    db.dispute.createMany({
      skipDuplicates: true,
      data: rows.map((x) => {
        const status = finalStatus(x.steps, "open");
        const first = (to: string) => x.steps.find((s) => s.to === to);
        const waiting = status === "waiting_info" ? x.steps.at(-1)! : null;
        const resolved = first("resolved");
        const last = [x.at, ...x.steps.map((s) => s.at), x.escalation?.at ?? ""].sort().at(-1)!;
        return {
          id: uid(x.id),
          ...pid(taken, x.id),
          orderId: uid(x.order),
          openedById: partyUser(x.order, x.openedBy),
          openedByKind: x.openedBy,
          category: x.category,
          description: x.description,
          amountClaimedMinor: x.claimedMinor,
          currency: orderDef(x.order).currency,
          priority: x.priority,
          status,
          ownerId: x.assignedAt ? sabbir : null,
          assignedAt: x.assignedAt ? d(x.assignedAt) : null,
          investigationStartedAt: first("investigating") ? d(first("investigating")!.at) : null,
          infoRequestedFrom: waiting?.from ?? null,
          infoRequestedAt: waiting ? d(waiting.at) : null,
          escalatedAt: x.escalation ? d(x.escalation.at) : null,
          escalatedById: x.escalation ? sabbir : null,
          escalationReason: x.escalation?.reason ?? null,
          decision: x.decision?.decision ?? null,
          resolutionNotes: x.decision?.notes ?? null,
          refundAmountMinor: x.decision?.refundMinor ?? null,
          decidedById: x.decision ? sabbir : null,
          firstResponseDue: addDays(d(x.at), 2), // B-31 proposed default (48 h), as the M4 seed
          resolvedAt: resolved ? d(resolved.at) : null,
          closedAt: first("closed") ? d(first("closed")!.at) : null,
          createdAt: d(x.at),
          updatedAt: d(last),
        };
      }),
    }),
  );
  const live = new Set((await db.dispute.findMany({ where: { id: { in: DISPUTES.map((x) => uid(x.id)) } }, select: { id: true } })).map((r) => r.id));
  const withRows = DISPUTES.filter((x) => live.has(uid(x.id)));

  // Evidence from both sides, each with its own private `dispute_evidence` file (D15).
  const ev = withRows.flatMap((x) => x.evidence.map((e) => ({ x, e, key: `evid:${x.id}:m5:${e.k}` })));
  const files: FileSpec[] = ev.map(({ x, e, key }) => ({
    key,
    purpose: "dispute_evidence",
    png: e.photo ?? false,
    name: e.photo ? "dispute-photo" : "dispute-document",
    owner: partyUser(x.order, e.by),
    company: { kind: e.by, id: partyCompany(x.order, e.by) },
    attachedType: "Evidence",
    attachedId: uid(key),
    at: d(e.at),
  }));
  await seedFiles(db, files, "dispute evidence files");
  await insertMany("dispute evidence (M5)", ev, (rows) =>
    db.evidence.createMany({
      skipDuplicates: true,
      data: rows.map(({ x, e, key }) => ({
        id: uid(key),
        disputeId: uid(x.id),
        uploadedById: partyUser(x.order, e.by),
        fileObjectId: uid(`file:${key}`),
        note: e.note,
        createdAt: d(e.at),
        updatedAt: d(e.at),
      })),
    }),
  );
  // The 3-way thread (BR-DSP-07): buyer, supplier and the dispute manager; internal notes hidden from the parties.
  const msgs = withRows.flatMap((x) => x.messages.map((m) => ({ x, m })));
  await insertMany("dispute messages (M5)", msgs, (rows) =>
    db.message.createMany({
      skipDuplicates: true,
      data: rows.map(({ x, m }) => ({
        id: uid(`msg:${x.id}:m5:${m.k}`),
        threadType: "dispute" as const,
        threadId: uid(x.id),
        senderId: m.by === "staff" ? sabbir : partyUser(x.order, m.by),
        body: m.body,
        isInternal: m.internal ?? false,
        attachmentFileIds: [],
        createdAt: d(m.at),
        updatedAt: d(m.at),
      })),
    }),
  );
}

// ---- payments -----------------------------------------------------------------------------------------------------------

async function seedPayments(db: Db, present: (order: string) => boolean): Promise<void> {
  const defs = PAYMENT_HISTORY.filter((p) => !p.spec11 && present(p.order));
  await insertMany("payments (M5)", defs, (rows) =>
    db.payment.createMany({
      skipDuplicates: true,
      data: rows.map((p) => {
        const o = orderDef(p.order);
        const m5 = M5_ORDERS.find((x) => x.id === p.order)!;
        const steps = p.steps;
        const status = steps.at(-1)!.to;
        const holdIdx = status === "on_hold" ? steps.length - 1 : -1;
        const hold = holdIdx >= 0 ? steps[holdIdx]! : null;
        const cleared = steps.find((s) => s.to === "cleared");
        const refund = steps.find((s) => s.to === "refunded" || s.to === "partially_refunded");
        const received = steps.some((s) => s.to === "received");
        return {
          id: uid(`pay:${p.order}`),
          orderId: uid(p.order),
          amountMinor: o.amount,
          receivedAmountMinor: received ? (p.receivedMinor ?? o.amount) : 0n,
          refundedAmountMinor: p.refundedMinor ?? 0n,
          currency: o.currency,
          status,
          createdReason: "order_accepted" as const,
          methodNote: `${m5.terms} (tracking only, D-24)`,
          receivedAt: p.receivedAt ? d(p.receivedAt) : null,
          receivedReference: p.receivedReference ?? null,
          recordedById: received ? nusrat : null,
          clearanceEligibleAt: m5.confirm ? addDays(d(m5.confirm.at), 3) : null,
          clearedAt: cleared ? d(cleared.at) : null,
          clearedById: cleared ? nusrat : null,
          onHoldFromStatus: hold ? priorOf(steps, holdIdx) : null,
          holdSource: hold ? (hold.dispute ? ("dispute" as const) : ("finance" as const)) : null,
          holdReason: hold && !hold.dispute ? hold.note! : null,
          heldById: hold && !hold.dispute ? nusrat : null,
          heldAt: hold ? d(hold.at) : null,
          refundDisputeId: refund?.dispute ? uid(refund.dispute) : null,
          createdAt: d(steps[0]!.at),
          updatedAt: d(steps.at(-1)!.at),
        };
      }),
    }),
  );
}

/** Payment moves on the order timeline (`payment_status`, ADR-010 item 5) and in the audit log, spec 11 included. */
async function seedPaymentTimeline(db: Db, ord: Map<string, string>): Promise<void> {
  const dsp = await publicIds(db, "disputes", DISPUTES.map((x) => x.id));
  const stl = await publicIds(db, "settlements", ["STL-0409", ...M5_SETTLEMENTS.map((s) => s.id)]);
  const events: Prisma.OrderEventCreateManyInput[] = [];
  const audits: Prisma.AuditLogCreateManyInput[] = [];
  for (const p of PAYMENT_HISTORY) {
    if (!ord.has(p.order)) continue;
    p.steps.forEach((s, i) => {
      const prev = i === 0 ? null : p.steps[i - 1]!.to;
      const fin = s.who === "finance";
      const financeHold = s.to === "on_hold" && !s.dispute;
      const releaseOfFinance = prev === "on_hold" && !p.steps[i - 1]!.dispute;
      const meta: Record<string, unknown> = { paymentStatus: s.to };
      if (s.dispute) meta.disputeId = dsp.get(s.dispute) ?? s.dispute;
      if (s.settlement) meta.settlementId = stl.get(s.settlement) ?? s.settlement;
      if (s.to === "on_hold") meta.holdSource = s.dispute ? "dispute" : "finance";
      const at = d(s.at);
      // A Finance hold and its reason are staff-only; parties see the payment status on the order (D6).
      events.push({
        id: uid(`oev:${p.order}:payment:m5:${i}`),
        orderId: uid(p.order),
        kind: "payment_status",
        actorKind: fin ? "staff" : "system",
        actorId: fin ? nusrat : null,
        actorCompanyId: null,
        visibility: financeHold || releaseOfFinance ? "staff" : "parties",
        note: financeHold ? s.note! : null,
        metadata: meta as Json,
        occurredAt: at,
        createdAt: at,
      });
      audits.push({
        id: uid(`audit:m5:pay:${p.order}:${i}`),
        actorId: fin ? nusrat : null,
        actorRole: fin ? "finance" : "system",
        action: PAYMENT_ACTION(prev, s.to),
        entityType: "Payment",
        entityId: uid(`pay:${p.order}`),
        entityPublicId: null,
        before: prev ? ({ status: prev } as Json) : undefined,
        after: { status: s.to, ...(financeHold ? { holdSource: "finance", reason: s.note } : {}) } as Json,
        metadata: { ...SEED_META, orderPublicId: ord.get(p.order), ...(s.dispute ? { disputePublicId: dsp.get(s.dispute) ?? s.dispute } : {}), ...(s.settlement ? { settlementPublicId: stl.get(s.settlement) ?? s.settlement } : {}) } as Json,
        createdAt: at,
      });
    });
  }
  await insertMany("payment timeline events", events, (rows) => db.orderEvent.createMany({ skipDuplicates: true, data: rows }));
  await insertMany("audit log rows (M5 payments)", audits, (rows) => db.auditLog.createMany({ skipDuplicates: true, data: rows }));
}

// ---- settlements --------------------------------------------------------------------------------------------------------

/** Exact BDT → USD minor units at `bdtPerUsd` (fixed 8 decimals), rounded half away from zero (ADR-011 item 5). */
function bdtToUsdMinor(bdtMinor: bigint, bdtPerUsd: string): bigint {
  const scaled = BigInt(bdtPerUsd.replace(".", "")); // rate × 10^8
  const num = bdtMinor * 100_000_000n;
  const q = num / scaled;
  return (num % scaled) * 2n >= scaled ? q + 1n : q;
}
/** USD per BDT, 8 decimals, rounded half up (the stored `fx_rate_to_usd`). */
function usdPerBdt(bdtPerUsd: string): string {
  const scaled = BigInt(bdtPerUsd.replace(".", ""));
  const num = 10n ** 16n; // 1 × 10^8 (result scale) × 10^8 (rate scale)
  const q = num / scaled + ((num % scaled) * 2n >= scaled ? 1n : 0n);
  return `0.${q.toString().padStart(8, "0")}`;
}

async function seedSettlements(db: Db, present: (order: string) => boolean): Promise<void> {
  // STL-0415 (above USD 50,000) has Nusrat Jahan's first approval and waits for a different Finance user (Shirin
  // Sultana, seed/data/parties.ts) to give the second (BR-FIN-04, B-15).
  const defs = M5_SETTLEMENTS.filter((s) => s.orders.every(present));
  const taken = await takenIds(db, "STL", defs.map((s) => s.id));
  await insertMany("settlements (M5)", defs, (rows) =>
    db.settlement.createMany({
      skipDuplicates: true,
      data: rows.map((s) => {
        const gross = s.orders.reduce((sum, o) => sum + orderDef(o).amount, 0n);
        const usd = s.currency === "USD" ? gross : bdtToUsdMinor(gross, s.fx!.bdtPerUsd);
        const last = [s.createdAt, s.firstApprovedAt ?? "", s.failedAt ?? ""].sort().at(-1)!;
        return {
          id: uid(s.id),
          ...pid(taken, s.id),
          supplierId: uid(s.supplier),
          periodStart: d(s.period[0]),
          periodEnd: d(s.period[1]),
          grossMinor: gross,
          feesMinor: 0n, // B-17
          netMinor: gross,
          currency: s.currency,
          netUsdMinor: usd,
          fxRateToUsd: s.currency === "USD" ? "1" : usdPerBdt(s.fx!.bdtPerUsd),
          fxRateEffectiveAt: s.fx ? d(s.fx.effectiveAt) : null,
          bankLast4: s.bankLast4,
          status: s.status,
          requiresSecondApproval: usd > 5_000_000n, // B-15: strictly above USD 50,000, frozen at creation
          createdById: nusrat,
          firstApprovedById: s.firstApprovedAt ? nusrat : null,
          firstApprovedAt: s.firstApprovedAt ? d(s.firstApprovedAt) : null,
          failedAt: s.failedAt ? d(s.failedAt) : null,
          failedReason: s.failedReason ?? null,
          createdAt: d(s.createdAt),
          updatedAt: d(last),
        };
      }),
    }),
  );
  const live = new Set((await db.settlement.findMany({ where: { id: { in: defs.map((s) => uid(s.id)) } }, select: { id: true } })).map((r) => r.id));
  const items = defs.filter((s) => live.has(uid(s.id))).flatMap((s) => s.orders.map((o) => ({ s, o })));
  await insertMany("settlement items (M5)", items, (rows) =>
    db.settlementItem.createMany({
      skipDuplicates: true,
      data: rows.map(({ s, o }) => ({
        id: uid(`stlitem:${s.id}:${o}`),
        settlementId: uid(s.id),
        orderId: uid(o),
        paymentId: uid(`pay:${o}`),
        grossMinor: orderDef(o).amount,
        feeMinor: 0n,
        netMinor: orderDef(o).amount,
      })),
    }),
  );

  // Audit (BR-GEN-06): creation and every state change; STL-0409's approvals and payment are spec 11 rows (ops.ts).
  const stl = await publicIds(db, "settlements", ["STL-0409", "STL-0412", ...defs.map((s) => s.id)]);
  const audits: Prisma.AuditLogCreateManyInput[] = [];
  const add = (key: string, s: string, action: string, at: string, before: unknown, after: unknown) =>
    stl.has(s) &&
    audits.push({
      id: uid(`audit:m5:stl:${key}`),
      actorId: nusrat,
      actorRole: "finance",
      action,
      entityType: "Settlement",
      entityId: uid(s),
      entityPublicId: stl.get(s)!,
      before: (before ?? undefined) as Json | undefined,
      after: after as Json,
      metadata: SEED_META,
      createdAt: d(at),
    });
  add("0409:created", "STL-0409", "settlement.created", "2026-11-17T08:00:00Z", null, { status: "scheduled", requiresSecondApproval: true });
  add("0412:created", "STL-0412", "settlement.created", "2026-11-03T08:00:00Z", null, { status: "scheduled", requiresSecondApproval: false });
  add("0412:approved", "STL-0412", "settlement.approved", "2026-11-03T09:00:00Z", { status: "scheduled" }, { status: "processing" });
  for (const s of defs) {
    const k = s.id.slice(4);
    add(`${k}:created`, s.id, "settlement.created", s.createdAt, null, { status: "scheduled", currency: s.currency });
    if (s.status === "scheduled" && s.firstApprovedAt)
      add(`${k}:first`, s.id, "settlement.first_approved", s.firstApprovedAt, { status: "scheduled" }, { status: "scheduled", firstApproved: true });
    if (s.status !== "scheduled" && s.firstApprovedAt)
      add(`${k}:approved`, s.id, "settlement.approved", s.firstApprovedAt, { status: "scheduled" }, { status: "processing" });
    if (s.failedAt) add(`${k}:failed`, s.id, "settlement.failed", s.failedAt, { status: "processing" }, { status: "failed", reason: s.failedReason });
  }
  await insertMany("audit log rows (M5 settlements)", audits, (rows) => db.auditLog.createMany({ skipDuplicates: true, data: rows }));
}

// ---- invoices -----------------------------------------------------------------------------------------------------------

async function seedInvoices(db: Db, present: (order: string) => boolean): Promise<void> {
  const defs = M5_INVOICES.filter((i) => present(i.order));
  const taken = await takenIds(db, "INV", defs.map((i) => i.id));
  const files: FileSpec[] = defs.map((i) => ({
    key: `inv:${i.id}`,
    purpose: "invoice_document",
    name: i.number.toLowerCase(),
    owner: nusrat,
    company: null,
    attachedType: "Invoice",
    attachedId: uid(i.id),
    at: d(i.at),
  }));
  await seedFiles(db, files, "invoice files");
  await insertMany("invoices (M5)", defs, (rows) =>
    db.invoice.createMany({
      skipDuplicates: true,
      data: rows.map((i) => ({
        id: uid(i.id),
        ...pid(taken, i.id),
        orderId: uid(i.order),
        type: i.type,
        number: i.number,
        amountMinor: orderDef(i.order).amount,
        currency: orderDef(i.order).currency,
        fileObjectId: uid(`file:inv:${i.id}`),
        issuedAt: d(i.at),
        issuedById: nusrat, // D6: Finance records the supplier's invoice (INV-04)
        createdAt: d(i.at),
        updatedAt: d(i.at),
      })),
    }),
  );
  const inv = await publicIds(db, "invoices", defs.map((i) => i.id));
  const ord = await publicIds(db, "orders", defs.map((i) => i.order));
  await insertMany(
    "audit log rows (M5 invoices)",
    defs.filter((i) => inv.has(i.id)),
    (rows) =>
      db.auditLog.createMany({
        skipDuplicates: true,
        data: rows.map((i) => ({
          id: uid(`audit:m5:inv:${i.id}`),
          actorId: nusrat,
          actorRole: "finance",
          action: "invoice.created",
          entityType: "Invoice",
          entityId: uid(i.id),
          entityPublicId: inv.get(i.id)!,
          after: { type: i.type, number: i.number, orderPublicId: ord.get(i.order) ?? i.order } as Json,
          metadata: SEED_META,
          createdAt: d(i.at),
        })),
      }),
  );
}

// ---- dispute timeline (D9) + audit ----------------------------------------------------------------------------------------

async function seedDisputeTimeline(db: Db, ord: Map<string, string>): Promise<void> {
  const dsp = await publicIds(db, "disputes", DISPUTES.map((x) => x.id));
  const events: Prisma.DisputeEventCreateManyInput[] = [];
  const audits: Prisma.AuditLogCreateManyInput[] = [];
  const ev = (x: DisputeDef, key: string, e: Omit<Prisma.DisputeEventCreateManyInput, "id" | "disputeId" | "createdAt">) =>
    events.push({ id: uid(`dev:${x.id}:${key}`), disputeId: uid(x.id), createdAt: e.occurredAt, ...e });
  const audit = (x: DisputeDef, key: string, actor: string | null, role: string, action: string, at: string, before: unknown, after: unknown) =>
    audits.push({
      id: uid(`audit:m5:dsp:${x.id}:${key}`),
      actorId: actor,
      actorRole: role,
      action,
      entityType: "Dispute",
      entityId: uid(x.id),
      entityPublicId: dsp.get(x.id)!,
      before: (before ?? undefined) as Json | undefined,
      after: after as Json,
      metadata: { ...SEED_META, orderPublicId: ord.get(x.order) ?? x.order },
      createdAt: d(at),
    });
  const party = (x: DisputeDef, p: "buyer" | "supplier") => ({ actorKind: p, actorId: partyUser(x.order, p), actorCompanyId: partyCompany(x.order, p) });
  const staff = { actorKind: "staff" as const, actorId: sabbir, actorCompanyId: null };
  const system = { actorKind: "system" as const, actorId: null, actorCompanyId: null };

  for (const x of DISPUTES) {
    if (!dsp.has(x.id)) continue;
    ev(x, "opened", { kind: "status_changed", fromStatus: null, toStatus: "open", ...party(x, x.openedBy), visibility: "parties", metadata: { category: x.category }, occurredAt: d(x.at) });
    // DSP-0108's opening is audited by the M4 seed (audit:m4:DSP-0108:opened).
    if (x.id !== "DSP-0108")
      audit(x, "opened", partyUser(x.order, x.openedBy), `${x.openedBy}:owner`, "dispute.opened", x.at, null, { status: "open", orderPublicId: ord.get(x.order) ?? x.order });
    if (x.assignedAt) {
      ev(x, "assigned", { kind: "assigned", ...staff, visibility: "staff", metadata: { ownerId: sabbir }, occurredAt: d(x.assignedAt) });
      audit(x, "assigned", sabbir, "disputes", "dispute.assigned", x.assignedAt, { ownerId: null }, { ownerId: sabbir });
    }
    let cur = "open";
    x.steps.forEach((s, i) => {
      const who = s.who === "system" ? system : staff;
      const meta: Record<string, unknown> = {};
      if (s.to === "waiting_info") meta.infoRequestedFrom = s.from;
      if (s.to === "resolved" && x.decision) {
        meta.decision = x.decision.decision;
        if (x.decision.refundMinor) meta.refundAmountMinor = x.decision.refundMinor.toString();
      }
      ev(x, `status:${i}`, {
        kind: "status_changed",
        fromStatus: cur as DisputeDef["steps"][number]["to"],
        toStatus: s.to,
        ...who,
        visibility: "parties",
        note: s.to === "waiting_info" ? s.note! : s.to === "resolved" ? (x.decision?.notes ?? null) : null,
        metadata: meta as Json,
        occurredAt: d(s.at),
      });
      // DSP-0107's start of investigation is audited by the spec 11 seed (audit:dsp0107).
      if (!(x.id === "DSP-0107" && s.to === "investigating")) {
        const action =
          s.to === "investigating"
            ? cur === "waiting_info"
              ? "dispute.resumed"
              : "dispute.investigation_started"
            : s.to === "waiting_info"
              ? "dispute.info_requested"
              : `dispute.${s.to}`;
        audit(x, `status:${i}`, s.who === "system" ? null : sabbir, s.who === "system" ? "system" : "disputes", action, s.at, { status: cur }, { status: s.to, ...meta });
      }
      cur = s.to;
    });
    if (x.escalation) {
      ev(x, "escalated", { kind: "escalated", ...staff, visibility: "staff", note: x.escalation.reason, occurredAt: d(x.escalation.at) });
      audit(x, "escalated", sabbir, "disputes", "dispute.escalated", x.escalation.at, { escalated: false }, { escalated: true, reason: x.escalation.reason });
    }
    for (const e of x.evidence)
      ev(x, `evidence:${e.k}`, { kind: "evidence_added", ...party(x, e.by), visibility: "parties", metadata: { evidenceId: uid(`evid:${x.id}:m5:${e.k}`) }, occurredAt: d(e.at) });
    for (const m of x.messages) {
      const actor = m.by === "staff" ? staff : party(x, m.by);
      ev(x, `message:${m.k}`, {
        kind: m.internal ? "internal_note" : "message_posted",
        ...actor,
        visibility: m.internal ? "staff" : "parties",
        note: m.internal ? m.body : null,
        metadata: { messageId: uid(`msg:${x.id}:m5:${m.k}`) },
        occurredAt: d(m.at),
      });
    }
    // Refund recorded by Finance (PAY-08) after a refund decision.
    const refund = PAYMENT_HISTORY.find((p) => p.order === x.order)?.steps.find((s) => s.dispute === x.id && (s.to === "refunded" || s.to === "partially_refunded"));
    if (refund)
      ev(x, "refund", {
        kind: "refund_recorded",
        actorKind: "staff",
        actorId: nusrat,
        actorCompanyId: null,
        visibility: "parties",
        metadata: { amountMinor: (x.decision?.refundMinor ?? 0n).toString(), currency: orderDef(x.order).currency, paymentStatus: refund.to },
        occurredAt: d(refund.at),
      });
  }
  // The spec 11 thread of DSP-0107 (trade.ts msg:DSP-0107:11..14) and its evidence (ops.ts evid:0107:1/2).
  const x107 = DISPUTES.find((x) => x.id === "DSP-0107")!;
  if (dsp.has(x107.id)) {
    const spec: [string, "buyer" | "supplier" | "staff", string, boolean][] = [
      ["11", "buyer", "2026-11-13T09:00:00Z", false],
      ["12", "supplier", "2026-11-14T08:00:00Z", false],
      ["13", "staff", "2026-11-15T10:00:00Z", false],
      ["14", "staff", "2026-11-18T10:00:00Z", true],
    ];
    for (const [k, by, at, internal] of spec)
      ev(x107, `message:${k}`, {
        kind: internal ? "internal_note" : "message_posted",
        ...(by === "staff" ? staff : party(x107, by)),
        visibility: internal ? "staff" : "parties",
        note: internal ? "Internal: forwarder confirms one pallet was left at the origin warehouse. Ask supplier for proof of dispatch." : null,
        metadata: { messageId: uid(`msg:DSP-0107:${k}`) },
        occurredAt: d(at),
      });
    ev(x107, "evidence:1", { kind: "evidence_added", ...party(x107, "buyer"), visibility: "parties", metadata: { evidenceId: uid("evid:0107:1") }, occurredAt: d("2026-11-13T09:05:00Z") });
    ev(x107, "evidence:2", { kind: "evidence_added", ...party(x107, "supplier"), visibility: "parties", metadata: { evidenceId: uid("evid:0107:2") }, occurredAt: d("2026-11-14T08:10:00Z") });
  }
  await insertMany("dispute events (timeline)", events, (rows) => db.disputeEvent.createMany({ skipDuplicates: true, data: rows }));
  await insertMany("audit log rows (M5 disputes)", audits, (rows) => db.auditLog.createMany({ skipDuplicates: true, data: rows }));
}

// ---- tickets ------------------------------------------------------------------------------------------------------------

const requesterOf = (t: TicketDef) => {
  const r = t.requester;
  if (r.kind === "staff") return { id: u(r.email), kind: "staff" as const, company: null, companyKind: null };
  const company = uid(r.company);
  return {
    id: r.kind === "buyer" ? buyerUser(r.company) : supplierUser(r.company),
    kind: r.kind,
    company,
    companyKind: r.kind,
  };
};

async function seedTickets(db: Db): Promise<void> {
  const fresh = TICKETS.filter((t) => !t.existing);
  const taken = await takenIds(db, "TKT", fresh.map((t) => t.id));
  await insertMany("tickets (M5)", fresh, (rows) =>
    db.ticket.createMany({
      skipDuplicates: true,
      data: rows.map((t) => {
        const r = requesterOf(t);
        const status = finalStatus(t.steps, "open");
        const due = seedSlaDue(t.priority, d(t.at));
        const step = (to: string) => t.steps.find((s) => s.to === to);
        const last = [t.at, t.firstRespondedAt ?? "", ...t.steps.map((s) => s.at), ...t.messages.map((m) => m.at), t.escalation?.at ?? ""].sort().at(-1)!;
        return {
          id: uid(t.id),
          ...pid(taken, t.id),
          requesterId: r.id,
          companyKind: r.companyKind,
          buyerCompanyId: r.kind === "buyer" ? r.company : null,
          supplierCompanyId: r.kind === "supplier" ? r.company : null,
          channel: t.channel,
          category: t.category,
          priority: t.priority,
          status,
          assigneeId: t.agent ? u(t.agent) : null,
          subject: t.subject,
          description: t.description,
          relatedType: t.related?.type ?? null,
          relatedId: t.related ? uid(t.related.id) : null,
          firstResponseDue: due.firstResponseDue,
          resolutionDue: due.resolutionDue,
          firstRespondedAt: t.firstRespondedAt ? d(t.firstRespondedAt) : null,
          resolvedAt: step("resolved") ? d(step("resolved")!.at) : null,
          closedAt: step("closed") ? d(step("closed")!.at) : null,
          resolutionType: t.resolution?.type ?? null,
          resolutionSummary: t.resolution?.summary ?? null,
          slaPausedAt: status === "pending" ? d(step("pending")!.at) : null,
          mergedIntoId: t.mergedInto ? uid(t.mergedInto) : null,
          slaAtRiskAt: t.sla?.atRiskAt ? d(t.sla.atRiskAt) : null,
          slaBreachedAt: t.sla?.breachedAt ? d(t.sla.breachedAt) : null,
          firstResponseBreached: Boolean(t.sla?.firstResponseBreachedAt),
          createdAt: d(t.at),
          updatedAt: d(last),
        };
      }),
    }),
  );
  const live = new Set((await db.ticket.findMany({ where: { id: { in: TICKETS.map((t) => uid(t.id)) } }, select: { id: true } })).map((r) => r.id));
  const rows = TICKETS.filter((t) => live.has(uid(t.id)));
  const tkt = await publicIds(db, "tickets", TICKETS.map((t) => t.id));

  // Messages (the requester's attachment as a private `ticket_attachment` file, D15).
  const msgs = rows.filter((t) => !t.existing).flatMap((t) => t.messages.map((m) => ({ t, m, key: `tm:${t.id}:m5:${m.k}` })));
  const files: FileSpec[] = msgs
    .filter(({ m }) => m.attach)
    .map(({ t, m, key }) => {
      const r = requesterOf(t);
      return {
        key,
        purpose: "ticket_attachment",
        png: true,
        name: "upload-error-screenshot",
        owner: r.id,
        company: r.kind === "staff" ? null : { kind: r.kind, id: r.company! },
        attachedType: "TicketMessage",
        attachedId: uid(key),
        at: d(m.at),
      };
    });
  await seedFiles(db, files, "ticket attachment files");
  await insertMany("ticket messages (M5)", msgs, (batch) =>
    db.ticketMessage.createMany({
      skipDuplicates: true,
      data: batch.map(({ t, m, key }) => ({
        id: uid(key),
        ticketId: uid(t.id),
        senderId: m.by === "agent" ? u(t.agent!) : requesterOf(t).id,
        body: m.body,
        isInternal: m.internal ?? false,
        attachmentFileIds: m.attach ? [uid(`file:${key}`)] : [],
        createdAt: d(m.at),
        updatedAt: d(m.at),
      })),
    }),
  );

  // Escalations (BR-TKT-07; FF_ESCALATION_ROUTING off: recorded and listed for the target role, B-96).
  const esc = rows.filter((t) => t.escalation);
  await insertMany("ticket escalations", esc, (batch) =>
    db.ticketEscalation.createMany({
      skipDuplicates: true,
      data: batch.map((t) => ({
        id: uid(`tesc:${t.id}:1`),
        ticketId: uid(t.id),
        targetTeam: t.escalation!.team,
        reason: t.escalation!.reason,
        status: "open" as const,
        createdById: u(t.agent!),
        createdAt: d(t.escalation!.at),
        updatedAt: d(t.escalation!.at),
      })),
    }),
  );

  // Timeline (D9) and audit (BR-GEN-06) for every ticket, spec 11 included.
  const events: Prisma.TicketEventCreateManyInput[] = [];
  const audits: Prisma.AuditLogCreateManyInput[] = [];
  for (const t of rows) {
    const r = requesterOf(t);
    const requester = { actorKind: r.kind, actorId: r.id, actorCompanyId: r.company };
    const agent = t.agent ? { actorKind: "staff" as const, actorId: u(t.agent), actorCompanyId: null } : null;
    const system = { actorKind: "system" as const, actorId: null, actorCompanyId: null };
    const ev = (key: string, e: Omit<Prisma.TicketEventCreateManyInput, "id" | "ticketId" | "createdAt">) =>
      events.push({ id: uid(`tev:${t.id}:${key}`), ticketId: uid(t.id), createdAt: e.occurredAt, ...e });
    const audit = (key: string, actor: string | null, role: string, action: string, at: string, before: unknown, after: unknown) =>
      audits.push({
        id: uid(`audit:m5:tkt:${t.id}:${key}`),
        actorId: actor,
        actorRole: role,
        action,
        entityType: "Ticket",
        entityId: uid(t.id),
        entityPublicId: tkt.get(t.id)!,
        before: (before ?? undefined) as Json | undefined,
        after: after as Json,
        metadata: SEED_META,
        createdAt: d(at),
      });
    const role = r.kind === "staff" ? "operations" : `${r.kind}:owner`;
    ev("created", { kind: "status_changed", fromStatus: null, toStatus: "open", ...requester, visibility: "parties", metadata: { channel: t.channel, priority: t.priority }, occurredAt: d(t.at) });
    audit("created", r.id, role, "ticket.created", t.at, null, { status: "open", channel: t.channel, priority: t.priority });
    let cur = "open";
    t.steps.forEach((s, i) => {
      const who = s.who === "system" ? system : s.who === "requester" ? requester : agent!;
      const meta: Record<string, unknown> = {};
      if (s.to === "assigned" && cur === "open") meta.assigneeId = u(t.agent!);
      if (s.to === "resolved" && t.resolution) meta.resolutionType = t.resolution.type;
      if (t.mergedInto && s.to === "closed") meta.mergedIntoId = tkt.get(t.mergedInto) ?? t.mergedInto;
      ev(`status:${i}`, {
        kind: "status_changed",
        fromStatus: cur as TicketDef["steps"][number]["to"],
        toStatus: s.to,
        ...who,
        visibility: "parties",
        note: s.to === "resolved" ? (t.resolution?.summary ?? null) : null,
        metadata: meta as Json,
        occurredAt: d(s.at),
      });
      // TKT-8821's assignment is audited by the spec 11 seed (audit:tkt8821).
      const action =
        s.to === "assigned" && cur === "open"
          ? "ticket.assigned"
          : s.to === "pending"
            ? "ticket.pending"
            : s.to === "closed" && t.mergedInto
              ? "ticket.merged"
              : s.to === "closed" && s.who === "system"
                ? "ticket.auto_closed"
                : `ticket.${s.to}`;
      if (!(t.id === "TKT-8821" && action === "ticket.assigned"))
        audit(`status:${i}`, s.who === "system" ? null : (who.actorId ?? null), s.who === "system" ? "system" : "support", action, s.at, { status: cur }, { status: s.to, ...meta });
      cur = s.to;
    });
    if (t.mergedInto && tkt.has(t.mergedInto)) {
      const target = TICKETS.find((x) => x.id === t.mergedInto)!;
      const at = t.steps.find((s) => s.to === "closed")!.at;
      events.push({
        id: uid(`tev:${target.id}:merged-from:${t.id}`),
        ticketId: uid(target.id),
        kind: "merged",
        actorKind: "staff",
        actorId: u(t.agent!),
        actorCompanyId: null,
        visibility: "parties",
        metadata: { mergedTicketId: tkt.get(t.id) ?? t.id },
        occurredAt: d(at),
        createdAt: d(at),
      });
    }
    if (!t.existing)
      for (const m of t.messages) {
        if (m.by === "requester" && m.k === "1") continue; // the opening message is the creation entry
        const actor = m.by === "agent" ? agent! : requester;
        ev(`message:${m.k}`, {
          kind: m.internal ? "internal_note" : "replied",
          ...actor,
          visibility: m.internal ? "staff" : "parties",
          note: m.internal ? m.body : null,
          metadata: { messageId: uid(`tm:${t.id}:m5:${m.k}`) },
          occurredAt: d(m.at),
        });
      }
    if (t.sla?.firstResponseBreachedAt)
      ev("sla:first", { kind: "first_response_breached", ...system, visibility: "staff", occurredAt: d(t.sla.firstResponseBreachedAt) });
    if (t.sla?.atRiskAt) ev("sla:risk", { kind: "sla_at_risk", ...system, visibility: "staff", occurredAt: d(t.sla.atRiskAt) });
    if (t.sla?.breachedAt) ev("sla:breach", { kind: "sla_breached", ...system, visibility: "staff", occurredAt: d(t.sla.breachedAt) });
    if (t.escalation) {
      ev("escalated", { kind: "escalated", ...agent!, visibility: "staff", note: t.escalation.reason, metadata: { targetTeam: t.escalation.team, escalationId: uid(`tesc:${t.id}:1`) }, occurredAt: d(t.escalation.at) });
      audit("escalated", u(t.agent!), "support", "ticket.escalated", t.escalation.at, null, { targetTeam: t.escalation.team, reason: t.escalation.reason });
    }
  }
  await insertMany("ticket events (timeline)", events, (batch) => db.ticketEvent.createMany({ skipDuplicates: true, data: batch }));
  await insertMany("audit log rows (M5 tickets)", audits, (batch) => db.auditLog.createMany({ skipDuplicates: true, data: batch }));
}

// ---- support content, templates, SLA policies, flag-only tables -----------------------------------------------------------

async function seedSupportContent(db: Db): Promise<void> {
  // KB drafts (status draft, never public).
  await raiseCounterAbove(db, "KB", KB_DRAFTS.map((k) => k.id));
  let kb = 0;
  for (const [i, k] of KB_DRAFTS.entries()) {
    if (await db.kbArticle.findUnique({ where: { id: uid(k.id) }, select: { id: true } })) continue;
    const byPublic = await db.kbArticle.findUnique({ where: { publicId: k.id }, select: { id: true } });
    const bySlug = await db.kbArticle.findUnique({ where: { slug: k.slug }, select: { id: true } });
    if (bySlug) continue; // the slug is taken by a non-seed article: leave it
    await db.kbArticle.create({
      data: {
        id: uid(k.id),
        ...(byPublic ? {} : { publicId: k.id }),
        slug: k.slug,
        title: k.title,
        category: k.category,
        body: `${DRAFT_NOTE}\n\n${k.body}`,
        tags: k.tags,
        status: "draft",
        authorId: mitu,
        createdAt: d(`2026-11-2${i + 4}T08:00:00Z`),
        updatedAt: d(`2026-11-2${i + 4}T08:00:00Z`),
      },
    });
    kb += 1;
  }
  log("kb articles (M5 drafts)", kb);

  await insertMany("canned responses", CANNED_RESPONSES, (rows) =>
    db.cannedResponse.createMany({
      skipDuplicates: true,
      data: rows.map((c, i) => ({
        id: uid(`canned:${c.k}`),
        title: c.title,
        body: c.body,
        category: c.category,
        status: c.status,
        authorId: i % 2 ? arif : mitu,
        createdAt: d("2026-11-20T08:00:00Z"),
        updatedAt: d("2026-11-20T08:00:00Z"),
      })),
    }),
  );

  // S7: one row per event and channel. The defaults reproduce the registry rendering (notify/registry.ts title, body,
  // link); NTPL-02 edits them. In-app rows have no subject.
  const templates = NOTIFICATION_EVENT_KEYS.flatMap((key) => [
    { key, channel: "in_app" as const, subject: null, body: "{{body}}" },
    { key, channel: "email" as const, subject: "{{title}}", body: "{{body}}\n\nOpen in Tenzen.shop: {{link}}" },
  ]);
  await insertMany("notification templates", templates, (rows) =>
    db.notificationTemplate.createMany({
      skipDuplicates: true,
      data: rows.map((t) => ({
        id: uid(`ntpl:${t.key}:${t.channel}`),
        eventKey: t.key,
        channel: t.channel,
        subject: t.subject,
        body: t.body,
        updatedById: superAdmin,
        createdAt: d("2026-11-20T08:00:00Z"),
        updatedAt: d("2026-11-20T08:00:00Z"),
      })),
    }),
  );

  // BR-TKT-02 (approved, read-only copy for the SLA settings screen, SLA-01).
  const sla = [
    { priority: "urgent" as const, first: 60, minutes: 480, days: null },
    { priority: "high" as const, first: 240, minutes: 1440, days: null },
    { priority: "medium" as const, first: 480, minutes: null, days: 3 },
    { priority: "low" as const, first: 1440, minutes: null, days: 5 },
  ];
  await insertMany("sla policies (BR-TKT-02)", sla, (rows) =>
    db.slaPolicy.createMany({
      skipDuplicates: true,
      data: rows.map((s) => ({
        id: uid(`sla:${s.priority}`),
        priority: s.priority,
        firstResponseMinutes: s.first,
        resolutionMinutes: s.minutes,
        resolutionBusinessDays: s.days,
      })),
    }),
  );

  // D-10 proposed screens (FF_SLA_ESCALATION_RULES, FF_SUPPORT_SETTINGS; on outside production for review).
  await insertMany("escalation rules (D-10)", [0, 1], () =>
    db.escalationRule.createMany({
      skipDuplicates: true,
      data: [
        {
          id: uid("escrule:at-risk-urgent-high"),
          name: "Notify Support when urgent or high tickets are at risk",
          trigger: "sla_at_risk",
          thresholdPercent: 25,
          priorities: ["urgent", "high"],
          action: "notify",
          notifyRoles: ["support", "super_admin"],
          position: 0,
          createdById: superAdmin,
          updatedById: superAdmin,
        },
        {
          id: uid("escrule:breached-payment"),
          name: "Escalate breached payment tickets to Finance",
          trigger: "sla_breached",
          category: "Payment",
          action: "escalate",
          targetTeam: "finance",
          position: 1,
          createdById: superAdmin,
          updatedById: superAdmin,
        },
      ],
    }),
  );
  await insertMany("support agent profiles (D-10)", [mitu, arif], (rows) =>
    db.supportAgentProfile.createMany({
      skipDuplicates: true,
      data: rows.map((id) => ({
        id: uid(`agent:${id}`),
        userId: id,
        queues: id === mitu ? ["Payment", "Shipment", "Orders"] : ["Verification", "Product listing", "Account", "Technical"],
        maxLoad: 25,
        available: true,
        updatedById: superAdmin,
      })),
    }),
  );
}
