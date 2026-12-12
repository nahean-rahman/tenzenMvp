// D-31 B-18 (BR-FIN-19 approved, F-ADM-28; FF_BANK_RECONCILIATION, the routes 404 while it is off): manual ledger
// adjustments and bank-statement reconciliation (WF-071 "Post Adjustment", WF-102 "Import Bank Statement" / "Match
// Selected" / "Mark as Fee Difference"; WF-053 supplier ledger in supplier-finance.ts).
// - STL-11 / STL-12: ADJ- adjustments for one supplier with a required reason; append-only, audit `ledger_adjustment.posted`.
//   Tracking only (D-24): no money moves and no settlement total changes.
// - STL-13: a CSV statement (header date,amount,currency,reference,description) becomes Unmatched lines; any bad row → 422,
//   nothing stored. No automatic matching (B-18): no suggestions are computed.
// - STL-15 / STL-16: Finance matches a line by hand to one payment (money in) or one settlement (payout), recording a fee
//   difference when the amounts differ; matching a Paid settlement also records its STL-08 reconciliation. A payment or
//   settlement is matched by one line at most (partial unique indexes → 409 `already_matched`). Lines are updated with a
//   status + version guard; no payment or settlement status changes here.
// Staff-only (`admin.finance.view` reads, `admin.finance.settle` writes; the route checks the key); write gate first.
import { Prisma, type DbOrTx } from "@tenzen/db";
import { CURRENCIES, type Currency } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../../audit";
import { db } from "../../db";
import { conflict, notFound, validationFailed, type ValidationIssue } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import { mayViewStaffFinanceAmounts } from "../finance-access";
import { lockSettlements } from "../order-state";
import { offsetCursor, readOffset } from "../paging";
import { parseCsv } from "../product-imports";
import { runTradeTransaction } from "../trade-state";
import { shown, staffRef, supplierRef, supplierRefSelect, utcDay, type Ctx } from "./common";
import { recordSettlementReconciliation } from "./settlements";

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

// ---- STL-11 / STL-12 adjustments ---------------------------------------------------------------------------------------
const adjustmentSelect = {
  publicId: true,
  direction: true,
  amountMinor: true,
  currency: true,
  reason: true,
  createdAt: true,
  supplier: { select: supplierRefSelect },
  order: { select: { publicId: true } },
  settlement: { select: { publicId: true } },
  postedBy: { select: { id: true, name: true } },
} as const satisfies Prisma.LedgerAdjustmentSelect;
type AdjustmentRow = Prisma.LedgerAdjustmentGetPayload<{ select: typeof adjustmentSelect }>;

function adjustmentDto(ctx: Ctx, a: AdjustmentRow) {
  const visible = mayViewStaffFinanceAmounts(ctx);
  return {
    id: a.publicId,
    supplier: supplierRef(a.supplier),
    orderId: a.order?.publicId ?? null,
    settlementId: a.settlement?.publicId ?? null,
    direction: a.direction,
    amount: shown(visible, a.amountMinor, a.currency),
    masked: !visible,
    reason: a.reason,
    postedBy: staffRef(a.postedBy),
    createdAt: a.createdAt.toISOString(),
  };
}

export async function listAdjustments(ctx: Ctx, q: { supplierId?: string; cursor?: string; limit: number }) {
  const offset = readOffset(q.cursor);
  const rows = await db().ledgerAdjustment.findMany({
    where: q.supplierId ? { supplier: { publicId: q.supplierId } } : {},
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: q.limit + 1,
    select: adjustmentSelect,
  });
  return {
    items: rows.slice(0, q.limit).map((r) => adjustmentDto(ctx, r)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

export async function postAdjustment(
  ctx: Ctx,
  input: { supplierId: string; direction: "credit" | "debit"; amountMinor: number; currency: string; reason: string; orderId?: string; settlementId?: string },
  meta: RequestMeta,
) {
  assertWriteAllowed(ctx);
  const client = db();
  const supplier = await client.supplierCompany.findUnique({ where: { publicId: input.supplierId }, select: { id: true, publicId: true } });
  if (!supplier) throw validationFailed([{ path: "supplierId", code: "not_found", message: "Supplier not found." }]);
  const issues: ValidationIssue[] = [];
  let orderId: string | null = null;
  let settlementId: string | null = null;
  if (input.orderId) {
    const o = await client.order.findFirst({ where: { publicId: input.orderId, deletedAt: null }, select: { id: true, supplierId: true } });
    if (!o) issues.push({ path: "orderId", code: "not_found", message: "Order not found." });
    else if (o.supplierId !== supplier.id) issues.push({ path: "orderId", code: "other_supplier", message: "The order belongs to another supplier." });
    else orderId = o.id;
  }
  if (input.settlementId) {
    const s = await client.settlement.findUnique({ where: { publicId: input.settlementId }, select: { id: true, supplierId: true } });
    if (!s) issues.push({ path: "settlementId", code: "not_found", message: "Settlement not found." });
    else if (s.supplierId !== supplier.id) issues.push({ path: "settlementId", code: "other_supplier", message: "The settlement belongs to another supplier." });
    else settlementId = s.id;
  }
  if (issues.length) throw validationFailed(issues);
  const created = await client.$transaction(async (tx) => {
    const a = await tx.ledgerAdjustment.create({
      data: {
        supplierId: supplier.id,
        orderId,
        settlementId,
        direction: input.direction,
        amountMinor: BigInt(input.amountMinor),
        currency: input.currency,
        reason: input.reason,
        postedById: ctx.user.id,
      },
      select: { id: true, publicId: true },
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "ledger_adjustment.posted",
      entityType: "LedgerAdjustment",
      entityId: a.id,
      entityPublicId: a.publicId,
      after: {
        supplierId: supplier.publicId,
        direction: input.direction,
        amountMinor: input.amountMinor,
        currency: input.currency,
        orderId: input.orderId ?? null,
        settlementId: input.settlementId ?? null,
      },
      metadata: { reason: input.reason },
      meta,
    });
    return a;
  });
  return adjustmentDto(ctx, await client.ledgerAdjustment.findUniqueOrThrow({ where: { id: created.id }, select: adjustmentSelect }));
}

// ---- STL-13 bank statement import ------------------------------------------------------------------------------------
export const BANK_STATEMENT_MAX_LINES = 5000;
const COLUMNS = ["date", "amount", "currency", "reference", "description"] as const;
const REQUIRED = ["date", "amount", "currency", "reference"] as const;

/** "1,234.50" / "-20000" → minor units (sign kept); null when not a decimal with at most two places. */
export function parseStatementAmount(v: string): bigint | null {
  const s = v.trim().replace(/,/g, "");
  const m = /^(-|\+)?(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const minor = BigInt(m[2]!) * 100n + BigInt((m[3] ?? "").padEnd(2, "0") || "0");
  return m[1] === "-" ? -minor : minor;
}

interface ParsedLine {
  lineNo: number;
  valueDate: Date;
  direction: "credit" | "debit";
  amountMinor: bigint;
  currency: Currency;
  reference: string;
  description: string | null;
}

/** Parses and validates the statement; every problem is a `csv.<row>` issue (row 1 is the header). */
export function parseBankStatement(csv: string): { lines: ParsedLine[]; issues: ValidationIssue[] } {
  const rows = parseCsv(csv);
  const issues: ValidationIssue[] = [];
  if (!rows.length) return { lines: [], issues: [{ path: "csv", code: "empty", message: "The file has no rows." }] };
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const index = Object.fromEntries(COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<(typeof COLUMNS)[number], number>;
  const missing = REQUIRED.filter((c) => index[c] < 0);
  if (missing.length)
    return { lines: [], issues: [{ path: "csv", code: "missing_columns", message: `Add the column(s) ${missing.join(", ")} to the header row.` }] };
  const body = rows.slice(1);
  if (!body.length) return { lines: [], issues: [{ path: "csv", code: "empty", message: "The file has no statement lines." }] };
  if (body.length > BANK_STATEMENT_MAX_LINES)
    return { lines: [], issues: [{ path: "csv", code: "too_many_rows", message: `At most ${BANK_STATEMENT_MAX_LINES} lines per statement.` }] };
  const lines: ParsedLine[] = [];
  body.forEach((r, i) => {
    const row = i + 2;
    const cell = (c: (typeof COLUMNS)[number]) => (index[c] >= 0 ? (r[index[c]] ?? "").trim() : "");
    const problems: string[] = [];
    const date = cell("date");
    const valueDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
    if (!valueDate || Number.isNaN(valueDate.getTime()) || utcDay(valueDate) !== date) problems.push("date must be YYYY-MM-DD");
    const amount = parseStatementAmount(cell("amount"));
    if (amount === null || amount === 0n) problems.push("amount must be a non-zero number with at most two decimals");
    const currency = cell("currency").toUpperCase();
    if (!(CURRENCIES as readonly string[]).includes(currency)) problems.push(`currency must be ${CURRENCIES.join(" or ")}`);
    const reference = cell("reference");
    if (!reference || reference.length > 200) problems.push("reference must have 1 to 200 characters");
    const description = cell("description");
    if (description.length > 500) problems.push("description must have at most 500 characters");
    if (problems.length) {
      issues.push({ path: `csv.${row}`, code: "invalid_row", message: `Row ${row}: ${problems.join("; ")}.` });
      return;
    }
    lines.push({
      lineNo: i + 1,
      valueDate: valueDate!,
      direction: amount! < 0n ? "debit" : "credit",
      amountMinor: amount! < 0n ? -amount! : amount!,
      currency: currency as Currency,
      reference,
      description: description || null,
    });
  });
  return { lines, issues: issues.slice(0, 100) };
}

export async function importBankStatement(ctx: Ctx, input: { fileName: string; csv: string }, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const { lines, issues } = parseBankStatement(input.csv);
  if (issues.length) throw validationFailed(issues);
  const created = await db().$transaction(async (tx) => {
    const imp = await tx.bankStatementImport.create({
      data: { fileName: input.fileName, lineCount: lines.length, importedById: ctx.user.id },
      select: { id: true, fileName: true, lineCount: true, createdAt: true },
    });
    await tx.bankStatementLine.createMany({ data: lines.map((l) => ({ ...l, importId: imp.id })) });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "bank_statement.imported",
      entityType: "BankStatementImport",
      entityId: imp.id,
      after: { fileName: imp.fileName, lineCount: imp.lineCount },
      meta,
    });
    return imp;
  });
  return {
    id: created.id,
    fileName: created.fileName,
    lineCount: created.lineCount,
    importedBy: staffRef({ id: ctx.user.id, name: ctx.user.name ?? "" }),
    createdAt: created.createdAt.toISOString(),
  };
}

// ---- STL-14 list ------------------------------------------------------------------------------------------------------
const lineSelect = {
  id: true,
  importId: true,
  lineNo: true,
  valueDate: true,
  direction: true,
  amountMinor: true,
  currency: true,
  reference: true,
  description: true,
  status: true,
  feeDifferenceMinor: true,
  matchNote: true,
  matchedAt: true,
  version: true,
  matchedBy: { select: { id: true, name: true } },
  matchedPayment: { select: { id: true, amountMinor: true, refundedAmountMinor: true, currency: true, order: { select: { publicId: true } } } },
  matchedSettlement: { select: { publicId: true, netMinor: true, currency: true } },
} as const satisfies Prisma.BankStatementLineSelect;
type LineRow = Prisma.BankStatementLineGetPayload<{ select: typeof lineSelect }>;

function lineDto(ctx: Ctx, l: LineRow) {
  const visible = mayViewStaffFinanceAmounts(ctx);
  const p = l.matchedPayment;
  const s = l.matchedSettlement;
  const expected = p ? p.amountMinor - p.refundedAmountMinor : s ? s.netMinor : null;
  return {
    id: l.id,
    importId: l.importId,
    lineNo: l.lineNo,
    valueDate: utcDay(l.valueDate),
    direction: l.direction,
    amount: shown(visible, l.amountMinor, l.currency),
    masked: !visible,
    reference: l.reference,
    description: l.description ?? null,
    status: l.status,
    match:
      l.status === "matched" && l.matchedAt && (p || s)
        ? {
            kind: p ? ("payment" as const) : ("settlement" as const),
            paymentId: p?.id ?? null,
            settlementId: s?.publicId ?? null,
            orderId: p?.order.publicId ?? null,
            expected: expected === null ? null : shown(visible, expected, l.currency),
            feeDifference: shown(visible, l.feeDifferenceMinor, l.currency),
            note: l.matchNote ?? null,
            matchedBy: staffRef(l.matchedBy),
            matchedAt: l.matchedAt.toISOString(),
          }
        : null,
    version: l.version,
  };
}

export async function listBankLines(ctx: Ctx, q: { status?: "unmatched" | "matched"; importId?: string; cursor?: string; limit: number }) {
  const offset = readOffset(q.cursor);
  const base: Prisma.BankStatementLineWhereInput = q.importId ? { importId: q.importId } : {};
  const where: Prisma.BankStatementLineWhereInput = { ...base, ...(q.status ? { status: q.status } : {}) };
  const [rows, counts] = await Promise.all([
    db().bankStatementLine.findMany({
      where,
      orderBy: [{ status: "asc" }, { valueDate: "asc" }, { lineNo: "asc" }, { id: "asc" }],
      skip: offset,
      take: q.limit + 1,
      select: lineSelect,
    }),
    db().bankStatementLine.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
  ]);
  const n = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0;
  return {
    items: rows.slice(0, q.limit).map((r) => lineDto(ctx, r)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    counts: { unmatched: n("unmatched"), matched: n("matched") },
  };
}

async function lineView(ctx: Ctx, client: DbOrTx, id: string) {
  return lineDto(ctx, await client.bankStatementLine.findUniqueOrThrow({ where: { id }, select: lineSelect }));
}

// ---- STL-15 / STL-16 --------------------------------------------------------------------------------------------------
const lineConflict = (status: string, attemptedAction: string) =>
  conflict("invalid_state_transition", status === "matched" ? "This bank line is already matched." : "This bank line is not matched.", {
    entity: "bank_line",
    currentStatus: status,
    attemptedAction,
  });

export async function matchBankLine(
  ctx: Ctx,
  lineId: string,
  input: { paymentId?: string; settlementId?: string; feeDifference?: boolean; note?: string },
  meta: RequestMeta,
) {
  assertWriteAllowed(ctx);
  const line = await db().bankStatementLine.findUnique({ where: { id: lineId }, select: { id: true } });
  if (!line) throw notFound("Bank line");
  // A settlement target is looked up first so it can be locked (settlements are locked last in the global order).
  const target = input.settlementId
    ? await db().settlement.findUnique({ where: { publicId: input.settlementId }, select: { id: true, publicId: true } })
    : null;
  if (input.settlementId && !target) throw validationFailed([{ path: "settlementId", code: "not_found", message: "Settlement not found." }]);
  await runTradeTransaction(async (t) => {
    const l = await t.tx.bankStatementLine.findUniqueOrThrow({
      where: { id: lineId },
      select: { id: true, status: true, version: true, direction: true, amountMinor: true, currency: true, reference: true },
    });
    if (l.status !== "unmatched") throw lineConflict(l.status, "match");
    let expected: bigint;
    let settlementPaid = false;
    let settlement: { id: string; publicId: string } | null = null;
    if (input.paymentId) {
      const p = await t.tx.payment.findFirst({
        where: { id: input.paymentId, order: { deletedAt: null } },
        select: { id: true, amountMinor: true, refundedAmountMinor: true, currency: true },
      });
      if (!p) throw validationFailed([{ path: "paymentId", code: "not_found", message: "Payment not found." }]);
      if (l.direction !== "credit")
        throw validationFailed([{ path: "paymentId", code: "direction_mismatch", message: "Money out can be matched to a settlement payout only." }]);
      if (p.currency !== l.currency) throw validationFailed([{ path: "paymentId", code: "currency_mismatch", message: "The payment has another currency." }]);
      expected = p.amountMinor - p.refundedAmountMinor;
    } else {
      const [s] = await lockSettlements(t, [target!.id]);
      if (!s) throw notFound("Settlement");
      const row = await t.tx.settlement.findUniqueOrThrow({ where: { id: s.id }, select: { netMinor: true, currency: true, status: true } });
      if (l.direction !== "debit")
        throw validationFailed([{ path: "settlementId", code: "direction_mismatch", message: "Money in can be matched to a buyer payment only." }]);
      if (row.currency !== l.currency) throw validationFailed([{ path: "settlementId", code: "currency_mismatch", message: "The settlement has another currency." }]);
      if (row.status !== "processing" && row.status !== "paid")
        throw conflict("invalid_state_transition", "Only an approved (Processing) or Paid settlement can be matched to a payout line.", {
          entity: "settlement",
          currentStatus: row.status,
          attemptedAction: "match",
        });
      expected = row.netMinor;
      settlementPaid = row.status === "paid";
      settlement = { id: s.id, publicId: s.publicId };
    }
    const difference = l.amountMinor - expected;
    if (difference !== 0n && input.feeDifference !== true)
      throw validationFailed([
        { path: "feeDifference", code: "amount_mismatch", message: "The line amount differs from the expected amount. Mark it as a fee difference to match it." },
      ]);
    const { count } = await t.tx.bankStatementLine
      .updateMany({
        where: { id: l.id, status: "unmatched", version: l.version },
        data: {
          status: "matched",
          matchedPaymentId: input.paymentId ?? null,
          matchedSettlementId: settlement?.id ?? null,
          feeDifferenceMinor: difference,
          matchedById: ctx.user.id,
          matchedAt: t.at,
          matchNote: input.note ?? null,
          version: { increment: 1 },
        },
      })
      .catch((e: unknown) => {
        if (isUnique(e)) throw conflict("already_matched", "This payment or settlement is already matched to another bank line.");
        throw e;
      });
    if (count !== 1) throw lineConflict("matched", "match");
    await audit(t.tx, {
      actor: actorOf(ctx),
      action: "bank_line.matched",
      entityType: "BankStatementLine",
      entityId: l.id,
      before: { status: "unmatched" },
      after: {
        status: "matched",
        paymentId: input.paymentId ?? null,
        settlementId: settlement?.publicId ?? null,
        feeDifferenceMinor: Number(difference),
      },
      metadata: { reference: l.reference, ...(input.note ? { note: input.note } : {}) },
      meta,
    });
    if (settlement && settlementPaid)
      await recordSettlementReconciliation(t.tx, ctx, settlement, { reference: l.reference, amountMinor: l.amountMinor, note: input.note ?? null, bankLineId: l.id }, meta);
  }, { flags: {} }).catch((e: unknown) => {
    if (isUnique(e)) throw conflict("already_matched", "This payment or settlement is already matched to another bank line.");
    throw e;
  });
  return lineView(ctx, db(), lineId);
}

export async function unmatchBankLine(ctx: Ctx, lineId: string, input: { note?: string }, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  await db().$transaction(async (tx) => {
    const l = await tx.bankStatementLine.findUnique({
      where: { id: lineId },
      select: { id: true, status: true, version: true, matchedPaymentId: true, feeDifferenceMinor: true, matchedSettlement: { select: { publicId: true } } },
    });
    if (!l) throw notFound("Bank line");
    if (l.status !== "matched") throw lineConflict(l.status, "unmatch");
    const { count } = await tx.bankStatementLine.updateMany({
      where: { id: l.id, status: "matched", version: l.version },
      data: { status: "unmatched", matchedPaymentId: null, matchedSettlementId: null, feeDifferenceMinor: 0n, matchedById: null, matchedAt: null, matchNote: null, version: { increment: 1 } },
    });
    if (count !== 1) throw lineConflict("unmatched", "unmatch");
    await audit(tx, {
      actor: actorOf(ctx),
      action: "bank_line.unmatched",
      entityType: "BankStatementLine",
      entityId: l.id,
      before: { status: "matched", paymentId: l.matchedPaymentId, settlementId: l.matchedSettlement?.publicId ?? null, feeDifferenceMinor: Number(l.feeDifferenceMinor) },
      after: { status: "unmatched" },
      metadata: input.note ? { note: input.note } : {},
      meta,
    });
  });
  return lineView(ctx, db(), lineId);
}

