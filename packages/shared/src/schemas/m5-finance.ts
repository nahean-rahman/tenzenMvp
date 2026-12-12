// Zod schemas for the M5 money API (docs/api/openapi.yaml, x-milestone M5; T5-02 commit f3cdbc5): payments and
// clearance (PAY-01…09), settlements (STL-01…10), invoices (INV-01…10), supplier finance (SFIN-01…05), FX (FX-02/03) and
// CRON-06. Owned by backend package A (T5-09) after T5-07; shared by the server (validation at the API boundary,
// BR-GEN-11) and the frontend. `m5.test.ts` compares every schema here with the contract (keys, required, nullability,
// enums; recursive), so the two cannot drift.
//
// Requests are strict (`additionalProperties: false`); responses are strict too, so a DTO that leaks a field the
// contract does not list fails the shared parser (m3/m4 precedent). Money is minor units (`amountMinor`, safe integers
// in JSON); the services convert to bigint. Business preconditions (clearance predicate, two-person rule, holds, flags,
// masking) live in the server modules of ADR-011, not here.
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "../zod-config";
import { z } from "zod";
import { CLEARANCE_BLOCKERS } from "../clearance";
import { publicIdSchema } from "../ids";
import { currencySchema } from "../money";
import {
  DISPUTE_STATUSES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  SETTLEMENT_STATUSES,
} from "../status-machines";
import { countryCodeSchema, cursorSchema, limitSchema, uuidSchema } from "./m0";
import { supplierIdSchema } from "./m1";
import { orderIdSchema, queryArray, queryBool, queryInt } from "./m2";
import { RFQ_PAYMENT_PREFERENCES } from "./m3";
import { actorRefSchema, buyerIdSchema, disputeIdSchema, moneyResponseSchema } from "./m4";

const isoDateTime = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();
const q = z.string().min(1).max(200);
const unique = (a: readonly unknown[]) => new Set(a).size === a.length;

// ---- IDs ---------------------------------------------------------------------------------------------------------
/** components/schemas/SettlementId (STL-, BR-GEN-02). */
export const settlementIdSchema = publicIdSchema("STL");
/** components/schemas/InvoiceId (INV-, BR-GEN-02). */
export const invoiceIdSchema = publicIdSchema("INV");
/** components/schemas/AdjustmentId (ADJ-, BR-GEN-20, approved D-31). */
export const adjustmentIdSchema = z.string().regex(/^ADJ-[0-9]{4,8}$/);

/** components/schemas/FxPair: D-07: the only stored pair; BDT→USD is its exact inverse (`packages/shared/src/fx.ts` FxTable) */
export const FX_PAIR_VALUES = ["USD-BDT"] as const;
export type FxPair = (typeof FX_PAIR_VALUES)[number];
export const fxPairSchema = z.enum(FX_PAIR_VALUES);

/** components/schemas/AdminFxRate */
export const adminFxRateSchema = z.strictObject({
  pair: z.enum(FX_PAIR_VALUES),
  base: currencySchema,
  quote: currencySchema,
  rate: z.string().regex(/^[0-9]{1,12}(\.[0-9]{1,8})?$/),
  effectiveAt: isoDateTime,
  source: z.string(),
  setBy: actorRefSchema.nullable(),
});
export type AdminFxRate = z.infer<typeof adminFxRateSchema>;

/** components/schemas/AdminFxRates */
export const adminFxRatesSchema = z.strictObject({
  items: z.array(adminFxRateSchema),
  history: z.array(adminFxRateSchema).max(20),
  paymentMethods: z.array(z.enum(RFQ_PAYMENT_PREFERENCES)),
});
export type AdminFxRates = z.infer<typeof adminFxRatesSchema>;

/** components/schemas/InvoiceType: BR-FIN-08. `platform_fee` only with FF_PLATFORM_FEE on (B-17) */
export const INVOICE_TYPE_VALUES = ["proforma", "commercial", "platform_fee"] as const;
export type InvoiceType = (typeof INVOICE_TYPE_VALUES)[number];
export const invoiceTypeSchema = z.enum(INVOICE_TYPE_VALUES);

/** components/schemas/FinanceCompanyRef */
export const financeCompanyRefSchema = z.strictObject({
  id: z.string().regex(/^(BUY|SUP)-[0-9]{4,8}$/),
  name: z.string(),
  country: countryCodeSchema.nullable().optional(),
});
export type FinanceCompanyRef = z.infer<typeof financeCompanyRefSchema>;

/** components/schemas/FinanceFile */
export const financeFileSchema = z.strictObject({
  uploadId: uuidSchema,
  fileName: z.string(),
  sizeBytes: z.number().int().nullable().optional(),
  contentUrl: z.string(),
});
export type FinanceFile = z.infer<typeof financeFileSchema>;

/** components/schemas/InvoiceStatus: BR-FIN-23 proposed (B-98, FF_INVOICE_STATUS); never returned while the flag is off */
export const INVOICE_STATUS_VALUES = ["unpaid", "partially_paid", "paid", "overdue"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUS_VALUES)[number];
export const invoiceStatusSchema = z.enum(INVOICE_STATUS_VALUES);

/** components/schemas/InvoiceSummary */
export const invoiceSummarySchema = z.strictObject({
  id: invoiceIdSchema,
  type: z.enum(INVOICE_TYPE_VALUES),
  number: z.string().max(60),
  order: z.strictObject({
    id: orderIdSchema,
    status: z.enum(ORDER_STATUSES),
  }),
  buyer: financeCompanyRefSchema.optional(),
  supplier: financeCompanyRefSchema.optional(),
  amount: moneyResponseSchema.nullable(),
  masked: z.boolean(),
  issuedAt: isoDateTime,
  file: financeFileSchema.nullable(),
  paymentStatus: z.enum(PAYMENT_STATUSES).nullable(),
  status: z.enum(INVOICE_STATUS_VALUES).nullable(),
  dueAt: isoDateTime.nullable(),
  createdAt: isoDateTime.optional(),
});
export type InvoiceSummary = z.infer<typeof invoiceSummarySchema>;

/** components/schemas/FinanceOrderRef */
export const financeOrderRefSchema = z.strictObject({
  id: orderIdSchema,
  status: z.enum(ORDER_STATUSES),
  hasOpenDispute: z.boolean(),
  total: moneyResponseSchema,
  buyer: financeCompanyRefSchema,
  supplier: financeCompanyRefSchema,
  deliveredAt: isoDateTime.nullable().optional(),
  deliveryConfirmedAt: isoDateTime.nullable().optional(),
});
export type FinanceOrderRef = z.infer<typeof financeOrderRefSchema>;

/** components/schemas/ClearanceState — Clearance eligibility of a payment (`packages/shared/src/clearance.ts`, ADR-011 item 2). The UI shows "Eligible", "Eligible on 27 Nov 2026" or "Held: dispute" from it */
export const clearanceStateSchema = z.strictObject({
  eligible: z.boolean(),
  eligibleAt: isoDateTime.nullable(),
  blockedBy: z.enum(CLEARANCE_BLOCKERS).nullable(),
});
// Type: `ClearanceState` from ../clearance.ts (the pure predicate returns it).

/** components/schemas/PaymentHoldSource: `payments.hold_source` (ADR-011 item 3, CTO D3): a dispute hold is released only by the dispute flow, a Finance hold only by Finance (PAY-07) */
export const PAYMENT_HOLD_SOURCE_VALUES = ["finance", "dispute"] as const;
export type PaymentHoldSource = (typeof PAYMENT_HOLD_SOURCE_VALUES)[number];
export const paymentHoldSourceSchema = z.enum(PAYMENT_HOLD_SOURCE_VALUES);

/** components/schemas/PaymentHold */
export const paymentHoldSchema = z.strictObject({
  source: z.enum(PAYMENT_HOLD_SOURCE_VALUES),
  fromStatus: z.enum(PAYMENT_STATUSES),
  reason: z.string().nullable().optional(),
  heldBy: actorRefSchema.nullable().optional(),
  heldAt: isoDateTime,
  disputeIds: z.array(disputeIdSchema).optional(),
});
export type PaymentHold = z.infer<typeof paymentHoldSchema>;

/** components/schemas/PaymentCreatedReason: `payments.created_reason` (M4 S3; `instalment` with FF_PAYMENT_INSTALMENTS, B-13) */
export const PAYMENT_CREATED_REASON_VALUES = ["order_accepted", "instalment", "finance_manual"] as const;
export type PaymentCreatedReason = (typeof PAYMENT_CREATED_REASON_VALUES)[number];

/** components/schemas/PaymentSettlementRef */
export const paymentSettlementRefSchema = z.strictObject({
  id: settlementIdSchema,
  status: z.enum(SETTLEMENT_STATUSES),
});
export type PaymentSettlementRef = z.infer<typeof paymentSettlementRefSchema>;

/** components/schemas/AdminPayment — One order payment tracking record in the Finance console (06 §11, D-24 tracking only) */
export const adminPaymentSchema = z.strictObject({
  id: uuidSchema,
  order: financeOrderRefSchema,
  status: z.enum(PAYMENT_STATUSES),
  amount: moneyResponseSchema.nullable(),
  receivedAmount: moneyResponseSchema.nullable(),
  refundedAmount: moneyResponseSchema.nullable(),
  masked: z.boolean(),
  receivedAt: isoDateTime.nullable().optional(),
  receivedReference: z.string().max(120).nullable().optional(),
  receiptRecorded: z.boolean(),
  clearance: clearanceStateSchema,
  hold: paymentHoldSchema.nullable(),
  clearedAt: isoDateTime.nullable().optional(),
  clearedBy: actorRefSchema.nullable().optional(),
  refundDisputeId: disputeIdSchema.nullable().optional(),
  settlement: paymentSettlementRefSchema.nullable(),
  /** B-13 (FF_PAYMENT_INSTALMENTS): why the row exists and its instalment label ("Advance (30%)"). */
  createdReason: z.enum(PAYMENT_CREATED_REASON_VALUES).optional(),
  label: z.string().max(120).nullable().optional(),
  /** B-97 (FF_REFUND_OUTCOMES, PAY-11): Finance closed the row of a cancelled or rejected order. */
  closedAt: isoDateTime.nullable().optional(),
  closeReason: z.string().nullable().optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  version: z.number().int().min(1),
});
export type AdminPayment = z.infer<typeof adminPaymentSchema>;

/** components/schemas/AuditEvent */
export const auditEventSchema = z.strictObject({
  id: uuidSchema,
  at: isoDateTime,
  actor: actorRefSchema,
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  before: z.record(z.string(), z.unknown()).nullable().optional(),
  after: z.record(z.string(), z.unknown()).nullable().optional(),
  reason: z.string().nullable().optional(),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

/** components/schemas/AdminInvoice */
export const adminInvoiceSchema = invoiceSummarySchema.extend({
  issuedBy: actorRefSchema.nullable(),
  payment: adminPaymentSchema.nullable(),
  history: z.array(auditEventSchema),
});
export type AdminInvoice = z.infer<typeof adminInvoiceSchema>;

/** components/schemas/PaymentReceipt — Buyer payment receipt (BR-FIN-09 proposed, B-19, FF_PAYMENT_RECEIPTS). Always empty while the flag is off */
export const paymentReceiptSchema = z.strictObject({
  id: uuidSchema,
  number: z.string().max(60),
  amount: moneyResponseSchema.nullable(),
  issuedAt: isoDateTime,
  file: financeFileSchema.nullable(),
  createdAt: isoDateTime.optional(),
});
export type PaymentReceipt = z.infer<typeof paymentReceiptSchema>;

/** components/schemas/AdminPaymentDetail — PAY-09 order-level financial detail (06 §11: amount, fees, FX rate used, net to supplier, receipts, holds, refunds) */
export const adminPaymentDetailSchema = adminPaymentSchema.extend({
  currency: currencySchema,
  fxRateToUsd: z.string(),
  amountUsd: moneyResponseSchema.nullable(),
  fees: z.strictObject({
    platformFee: moneyResponseSchema.nullable(),
    platformFeePercent: z.string(),
  }),
  netToSupplier: moneyResponseSchema.nullable(),
  receipts: z.array(paymentReceiptSchema),
  invoices: z.array(invoiceSummarySchema),
  disputes: z.array(
    z.strictObject({
      id: disputeIdSchema,
      status: z.enum(DISPUTE_STATUSES),
    }),
  ),
  history: z.array(auditEventSchema),
});
export type AdminPaymentDetail = z.infer<typeof adminPaymentDetailSchema>;

/** components/schemas/PaymentStatusCounts — Count per PaymentStatus for the current filters except `status` */
export const paymentStatusCountsSchema = z.strictObject({
  awaiting: z.number().int().min(0),
  received: z.number().int().min(0),
  pending_clearance: z.number().int().min(0),
  cleared: z.number().int().min(0),
  settled: z.number().int().min(0),
  on_hold: z.number().int().min(0),
  refunded: z.number().int().min(0),
  partially_refunded: z.number().int().min(0),
});
export type PaymentStatusCounts = z.infer<typeof paymentStatusCountsSchema>;

/** components/schemas/AdminPaymentPage */
export const adminPaymentPageSchema = z.strictObject({
  items: z.array(adminPaymentSchema),
  nextCursor: z.string().nullable(),
  statusCounts: paymentStatusCountsSchema,
});
export type AdminPaymentPage = z.infer<typeof adminPaymentPageSchema>;

/** components/schemas/SettlementSummary */
export const settlementSummarySchema = z.strictObject({
  id: settlementIdSchema,
  supplier: financeCompanyRefSchema,
  status: z.enum(SETTLEMENT_STATUSES),
  periodStart: isoDate,
  periodEnd: isoDate,
  currency: currencySchema,
  gross: moneyResponseSchema.nullable(),
  fees: moneyResponseSchema.nullable(),
  net: moneyResponseSchema.nullable(),
  netUsd: moneyResponseSchema.nullable(),
  masked: z.boolean(),
  paymentCount: z.number().int().min(1),
  requiresSecondApproval: z.boolean(),
  firstApprovedBy: actorRefSchema.nullable(),
  firstApprovedAt: isoDateTime.nullable(),
  secondApprovedBy: actorRefSchema.nullable(),
  secondApprovedAt: isoDateTime.nullable(),
  bankLast4: z
    .string()
    .regex(/^[0-9]{4}$/)
    .nullable(),
  payoutReference: z.string().max(120).nullable().optional(),
  paidAt: isoDateTime.nullable().optional(),
  failedAt: isoDateTime.nullable().optional(),
  failedReason: z.string().nullable().optional(),
  retryCount: z.number().int().min(0).optional(),
  /** STL-08 (B-18, FF_BANK_RECONCILIATION): the bank-statement match of a Paid batch. */
  reconciledAt: isoDateTime.nullable().optional(),
  reconcileReference: z.string().nullable().optional(),
  reconciledAmount: moneyResponseSchema.nullable().optional(),
  createdAt: isoDateTime,
  createdBy: actorRefSchema.nullable().optional(),
  version: z.number().int().min(1),
});
export type SettlementSummary = z.infer<typeof settlementSummarySchema>;

/** components/schemas/SettlementItem */
export const settlementItemSchema = z.strictObject({
  order: z.strictObject({
    id: orderIdSchema,
    status: z.enum(ORDER_STATUSES),
  }),
  paymentId: uuidSchema.nullable(),
  paymentStatus: z.enum(PAYMENT_STATUSES).nullable().optional(),
  buyerName: z.string().nullable().optional(),
  gross: moneyResponseSchema.nullable(),
  fee: moneyResponseSchema.nullable(),
  net: moneyResponseSchema.nullable(),
});
export type SettlementItem = z.infer<typeof settlementItemSchema>;

/** components/schemas/SettlementActions */
export const settlementActionsSchema = z.strictObject({
  approve: z.boolean(),
  markPaid: z.boolean(),
  markFailed: z.boolean(),
  retry: z.boolean(),
  /** STL-08: a Paid batch not yet reconciled, while FF_BANK_RECONCILIATION is on. */
  reconcile: z.boolean().optional(),
});
export type SettlementActions = z.infer<typeof settlementActionsSchema>;

/** components/schemas/AdminSettlement */
export const adminSettlementSchema = settlementSummarySchema.extend({
  fxRateToUsd: z.string(),
  fxRateEffectiveAt: isoDateTime.nullable(),
  items: z.array(settlementItemSchema),
  actions: settlementActionsSchema,
  history: z.array(auditEventSchema),
});
export type AdminSettlement = z.infer<typeof adminSettlementSchema>;

/** components/schemas/SettlementStatusCounts */
export const settlementStatusCountsSchema = z.strictObject({
  scheduled: z.number().int().min(0),
  processing: z.number().int().min(0),
  paid: z.number().int().min(0),
  failed: z.number().int().min(0),
});
export type SettlementStatusCounts = z.infer<typeof settlementStatusCountsSchema>;

/** components/schemas/AdminSettlementPage */
export const adminSettlementPageSchema = z.strictObject({
  items: z.array(settlementSummarySchema),
  nextCursor: z.string().nullable(),
  statusCounts: settlementStatusCountsSchema,
});
export type AdminSettlementPage = z.infer<typeof adminSettlementPageSchema>;

/** components/schemas/ClearPaymentRequest */
export const clearPaymentRequestSchema = z.strictObject({
  note: z.string().trim().max(1000).optional(),
});
export type ClearPaymentRequestInput = z.input<typeof clearPaymentRequestSchema>;

/** components/schemas/ClearPaymentResult */
export const clearPaymentResultSchema = z.strictObject({
  payment: adminPaymentSchema,
  order: z.strictObject({
    id: orderIdSchema,
    status: z.enum(ORDER_STATUSES),
  }),
  receiptRecorded: z.boolean(),
});
export type ClearPaymentResult = z.infer<typeof clearPaymentResultSchema>;

/** components/schemas/ClearanceQueueCounts */
export const clearanceQueueCountsSchema = z.strictObject({
  eligible: z.number().int().min(0),
  upcoming: z.number().int().min(0),
  blocked: z.number().int().min(0),
});
export type ClearanceQueueCounts = z.infer<typeof clearanceQueueCountsSchema>;

/** components/schemas/ClearanceQueuePage */
export const clearanceQueuePageSchema = z.strictObject({
  items: z.array(adminPaymentSchema),
  nextCursor: z.string().nullable(),
  counts: clearanceQueueCountsSchema,
});
export type ClearanceQueuePage = z.infer<typeof clearanceQueuePageSchema>;

/** components/schemas/FinanceDashboard */
export const financeDashboardSchema = z.strictObject({
  asOf: isoDateTime,
  masked: z.boolean(),
  statusTotals: z.array(
    z.strictObject({
      status: z.enum([
        "awaiting",
        "received",
        "pending_clearance",
        "cleared",
        "settled",
        "exceptions",
      ]),
      count: z.number().int().min(0),
      amountUsd: moneyResponseSchema.nullable(),
    }),
  ),
  byMonth: z.array(
    z.strictObject({
      month: z.string().regex(/^[0-9]{4}-[0-9]{2}$/),
      invoicedUsd: moneyResponseSchema.nullable(),
      clearedUsd: moneyResponseSchema.nullable(),
    }),
  ),
  needsAttention: z.strictObject({
    eligibleToClear: z.number().int().min(0),
    awaitingSecondApproval: z.number().int().min(0),
    failedSettlements: z.number().int().min(0),
    exceptions: z.number().int().min(0),
  }),
});
export type FinanceDashboard = z.infer<typeof financeDashboardSchema>;

/** components/schemas/FinanceExceptionKind */
export const FINANCE_EXCEPTION_KIND_VALUES = [
  "payment_on_hold",
  "payment_refunded",
  "payment_partially_refunded",
  "cancelled_order_payment",
  "settlement_failed",
  "settlement_awaiting_second_approval",
] as const;
export type FinanceExceptionKind = (typeof FINANCE_EXCEPTION_KIND_VALUES)[number];
export const financeExceptionKindSchema = z.enum(FINANCE_EXCEPTION_KIND_VALUES);

/** components/schemas/FinanceException */
export const financeExceptionSchema = z.strictObject({
  kind: z.enum(FINANCE_EXCEPTION_KIND_VALUES),
  since: isoDateTime,
  payment: adminPaymentSchema.nullable(),
  settlement: settlementSummarySchema.nullable(),
});
export type FinanceException = z.infer<typeof financeExceptionSchema>;

/** components/schemas/FinanceExceptionPage */
export const financeExceptionPageSchema = z.strictObject({
  items: z.array(financeExceptionSchema),
  nextCursor: z.string().nullable(),
  counts: z.record(z.string(), z.number().int().min(0)),
});
export type FinanceExceptionPage = z.infer<typeof financeExceptionPageSchema>;

/** components/schemas/FxRateSet */
export const fxRateSetSchema = z.strictObject({
  rate: z.string().regex(/^[0-9]{1,12}(\.[0-9]{1,8})?$/),
});
export type FxRateSetInput = z.input<typeof fxRateSetSchema>;

/** components/schemas/InvoiceCreate */
export const invoiceCreateSchema = z.strictObject({
  orderId: orderIdSchema,
  type: z.enum(INVOICE_TYPE_VALUES),
  number: z.string().trim().min(1).max(60),
  amountMinor: z.number().int().safe().min(1),
  currency: currencySchema,
  issuedAt: isoDateTime,
  uploadId: uuidSchema.optional(),
  documentId: uuidSchema.optional(),
  dueAt: isoDateTime.optional(),
});
export type InvoiceCreateInput = z.input<typeof invoiceCreateSchema>;

/** components/schemas/InvoicePage */
export const invoicePageSchema = z.strictObject({
  items: z.array(invoiceSummarySchema),
  nextCursor: z.string().nullable(),
});
export type InvoicePage = z.infer<typeof invoicePageSchema>;

/** components/schemas/PaymentReceiptCreate */
export const paymentReceiptCreateSchema = z.strictObject({
  orderId: orderIdSchema,
  /** B-13: the instalment row the receipt is for; default the order's first payment row. */
  paymentId: uuidSchema.optional(),
  number: z.string().trim().min(1).max(60),
  amountMinor: z.number().int().safe().min(1),
  issuedAt: isoDateTime,
  uploadId: uuidSchema,
});
export type PaymentReceiptCreateInput = z.input<typeof paymentReceiptCreateSchema>;

/** components/schemas/PaymentReceiptPage */
export const paymentReceiptPageSchema = z.strictObject({
  items: z.array(paymentReceiptSchema),
  nextCursor: z.string().nullable(),
});
export type PaymentReceiptPage = z.infer<typeof paymentReceiptPageSchema>;

/** components/schemas/PaymentInstalmentCreate — PAY-10 (B-13, FF_PAYMENT_INSTALMENTS): split `amountMinor` off an Awaiting row into a new instalment row */
export const paymentInstalmentCreateSchema = z.strictObject({
  amountMinor: z.number().int().safe().min(1),
  label: z.string().trim().min(1).max(120),
  sourceLabel: z.string().trim().min(1).max(120).optional(),
  note: z.string().trim().max(1000).optional(),
});
export type PaymentInstalmentCreateInput = z.input<typeof paymentInstalmentCreateSchema>;

/** components/schemas/PaymentCloseRequest — PAY-11 (B-97, FF_REFUND_OUTCOMES): close the payment row of a cancelled or rejected order */
export const paymentCloseRequestSchema = z.strictObject({
  reason: z.string().trim().min(3).max(2000),
  refundReference: z.string().trim().min(3).max(120).optional(),
});
export type PaymentCloseRequestInput = z.input<typeof paymentCloseRequestSchema>;

/** components/schemas/LedgerDirection: credit = owed to the supplier / money in; debit = owed by the supplier / money out */
export const LEDGER_DIRECTION_VALUES = ["credit", "debit"] as const;
export type LedgerDirection = (typeof LEDGER_DIRECTION_VALUES)[number];

/** components/schemas/LedgerAdjustment — STL-11/12 (B-18, BR-FIN-19, FF_BANK_RECONCILIATION): a manual adjustment with its reason */
export const ledgerAdjustmentSchema = z.strictObject({
  id: adjustmentIdSchema,
  supplier: financeCompanyRefSchema,
  orderId: orderIdSchema.nullable(),
  settlementId: settlementIdSchema.nullable(),
  direction: z.enum(LEDGER_DIRECTION_VALUES),
  amount: moneyResponseSchema.nullable(),
  masked: z.boolean(),
  reason: z.string(),
  postedBy: actorRefSchema.nullable(),
  createdAt: isoDateTime,
});
export type LedgerAdjustment = z.infer<typeof ledgerAdjustmentSchema>;

/** components/schemas/LedgerAdjustmentCreate */
export const ledgerAdjustmentCreateSchema = z.strictObject({
  supplierId: supplierIdSchema,
  direction: z.enum(LEDGER_DIRECTION_VALUES),
  amountMinor: z.number().int().safe().min(1),
  currency: currencySchema,
  reason: z.string().trim().min(3).max(2000),
  orderId: orderIdSchema.optional(),
  settlementId: settlementIdSchema.optional(),
});
export type LedgerAdjustmentCreateInput = z.input<typeof ledgerAdjustmentCreateSchema>;

/** components/schemas/LedgerAdjustmentPage */
export const ledgerAdjustmentPageSchema = z.strictObject({
  items: z.array(ledgerAdjustmentSchema),
  nextCursor: z.string().nullable(),
});
export type LedgerAdjustmentPage = z.infer<typeof ledgerAdjustmentPageSchema>;

/** components/schemas/BankStatementImportRequest — STL-13: the CSV text (header `date,amount,currency,reference,description`) */
export const bankStatementImportRequestSchema = z.strictObject({
  fileName: z.string().trim().min(1).max(200),
  csv: z.string().min(1).max(2_000_000),
});
export type BankStatementImportRequestInput = z.input<typeof bankStatementImportRequestSchema>;

/** components/schemas/BankStatementImport */
export const bankStatementImportSchema = z.strictObject({
  id: uuidSchema,
  fileName: z.string(),
  lineCount: z.number().int().min(1),
  importedBy: actorRefSchema.nullable(),
  createdAt: isoDateTime,
});
export type BankStatementImport = z.infer<typeof bankStatementImportSchema>;

/** components/schemas/BankLineStatus */
export const BANK_LINE_STATUS_VALUES = ["unmatched", "matched"] as const;
export type BankLineStatus = (typeof BANK_LINE_STATUS_VALUES)[number];

/** components/schemas/BankLineMatch — the payment (money in) or settlement (payout) a line was matched to by hand */
export const bankLineMatchSchema = z.strictObject({
  kind: z.enum(["payment", "settlement"]),
  paymentId: uuidSchema.nullable(),
  settlementId: settlementIdSchema.nullable(),
  orderId: orderIdSchema.nullable(),
  expected: moneyResponseSchema.nullable(),
  feeDifference: moneyResponseSchema.nullable(),
  note: z.string().nullable(),
  matchedBy: actorRefSchema.nullable(),
  matchedAt: isoDateTime,
});
export type BankLineMatch = z.infer<typeof bankLineMatchSchema>;

/** components/schemas/BankLine — one imported bank-statement line (B-18; no automatic matching) */
export const bankLineSchema = z.strictObject({
  id: uuidSchema,
  importId: uuidSchema,
  lineNo: z.number().int().min(1),
  valueDate: isoDate,
  direction: z.enum(LEDGER_DIRECTION_VALUES),
  amount: moneyResponseSchema.nullable(),
  masked: z.boolean(),
  reference: z.string(),
  description: z.string().nullable(),
  status: z.enum(BANK_LINE_STATUS_VALUES),
  match: bankLineMatchSchema.nullable(),
  version: z.number().int().min(1),
});
export type BankLine = z.infer<typeof bankLineSchema>;

/** components/schemas/BankLinePage */
export const bankLinePageSchema = z.strictObject({
  items: z.array(bankLineSchema),
  nextCursor: z.string().nullable(),
  counts: z.strictObject({
    unmatched: z.number().int().min(0),
    matched: z.number().int().min(0),
  }),
});
export type BankLinePage = z.infer<typeof bankLinePageSchema>;

/** components/schemas/BankLineMatchRequest — exactly one of `paymentId` / `settlementId`; a different amount needs `feeDifference` */
export const bankLineMatchRequestSchema = z
  .strictObject({
    paymentId: uuidSchema.optional(),
    settlementId: settlementIdSchema.optional(),
    feeDifference: z.boolean().optional(),
    note: z.string().trim().min(1).max(1000).optional(),
  })
  .refine((v) => (v.paymentId === undefined) !== (v.settlementId === undefined), {
    message: "Choose one payment or one settlement.",
    path: ["paymentId"],
  });
export type BankLineMatchRequestInput = z.input<typeof bankLineMatchRequestSchema>;

/** components/schemas/BankLineUnmatchRequest */
export const bankLineUnmatchRequestSchema = z.strictObject({
  note: z.string().trim().max(1000).optional(),
});
export type BankLineUnmatchRequestInput = z.input<typeof bankLineUnmatchRequestSchema>;

/** components/schemas/SupplierLedgerEntry — WF-053 ledger row (B-18): Paid settlements (credit), platform fee lines, ADJ- adjustments */
export const supplierLedgerEntrySchema = z.strictObject({
  date: isoDateTime,
  kind: z.enum(["settlement", "fee", "adjustment"]),
  reference: z.string(),
  description: z.string(),
  debit: moneyResponseSchema.nullable(),
  credit: moneyResponseSchema.nullable(),
  balance: moneyResponseSchema.nullable(),
});
export type SupplierLedgerEntry = z.infer<typeof supplierLedgerEntrySchema>;

/** components/schemas/SupplierLedgerPage */
export const supplierLedgerPageSchema = z.strictObject({
  items: z.array(supplierLedgerEntrySchema),
  nextCursor: z.string().nullable(),
  masked: z.boolean(),
});
export type SupplierLedgerPage = z.infer<typeof supplierLedgerPageSchema>;

/** components/schemas/PaymentReleaseRequest */
export const paymentReleaseRequestSchema = z.strictObject({
  note: z.string().trim().max(1000).optional(),
});
export type PaymentReleaseRequestInput = z.input<typeof paymentReleaseRequestSchema>;

/** components/schemas/RecordReceiptRequest */
export const recordReceiptRequestSchema = z.strictObject({
  amountMinor: z.number().int().safe().min(1).optional(),
  receivedAt: isoDateTime,
  reference: z.string().trim().min(3).max(120),
  note: z.string().trim().max(1000).optional(),
});
export type RecordReceiptRequestInput = z.input<typeof recordReceiptRequestSchema>;

/** components/schemas/RecordRefundRequest */
export const recordRefundRequestSchema = z.strictObject({
  disputeId: disputeIdSchema,
  amountMinor: z.number().int().safe().min(1),
  reference: z.string().trim().min(3).max(120),
  note: z.string().trim().max(1000).optional(),
});
export type RecordRefundRequestInput = z.input<typeof recordRefundRequestSchema>;

/** components/schemas/SettlementApproveRequest */
export const settlementApproveRequestSchema = z.strictObject({
  note: z.string().trim().max(1000).optional(),
});
export type SettlementApproveRequestInput = z.input<typeof settlementApproveRequestSchema>;

/** components/schemas/SettlementCreate */
export const settlementCreateSchema = z.strictObject({
  supplierId: supplierIdSchema,
  paymentIds: z.array(uuidSchema).min(1).max(200).refine(unique, "Values must be unique"),
  periodStart: isoDate.optional(),
  periodEnd: isoDate.optional(),
  note: z.string().trim().max(1000).optional(),
});
export type SettlementCreateInput = z.input<typeof settlementCreateSchema>;

/** components/schemas/SettlementMarkPaidRequest */
export const settlementMarkPaidRequestSchema = z.strictObject({
  reference: z.string().trim().min(3).max(120),
  paidAt: isoDateTime.optional(),
});
export type SettlementMarkPaidRequestInput = z.input<typeof settlementMarkPaidRequestSchema>;

/** components/schemas/SettlementReconcileRequest */
export const settlementReconcileRequestSchema = z.strictObject({
  statementReference: z.string().trim().min(3).max(120),
  matchedAmountMinor: z.number().int().safe().min(0),
  note: z.string().trim().max(1000).optional(),
});
export type SettlementReconcileRequestInput = z.input<typeof settlementReconcileRequestSchema>;

/** components/schemas/SettlementRetryRequest */
export const settlementRetryRequestSchema = z.strictObject({
  note: z.string().trim().max(1000).optional(),
});
export type SettlementRetryRequestInput = z.input<typeof settlementRetryRequestSchema>;

/** components/schemas/SupplierFinanceTile */
export const supplierFinanceTileSchema = z.strictObject({
  count: z.number().int().min(0),
  totals: z.array(moneyResponseSchema).nullable(),
  masked: z.boolean(),
});
export type SupplierFinanceTile = z.infer<typeof supplierFinanceTileSchema>;

/** components/schemas/SupplierFinanceSummary */
export const supplierFinanceSummarySchema = z.strictObject({
  pendingClearance: supplierFinanceTileSchema,
  cleared30d: supplierFinanceTileSchema,
  settledYtd: supplierFinanceTileSchema,
  exceptions: supplierFinanceTileSchema,
  clearanceDays: z.number().int(),
  bankLast4: z
    .string()
    .regex(/^[0-9]{4}$/)
    .nullable(),
});
export type SupplierFinanceSummary = z.infer<typeof supplierFinanceSummarySchema>;

/** components/schemas/SupplierPaymentRow */
export const supplierPaymentRowSchema = z.strictObject({
  id: uuidSchema,
  order: z.strictObject({
    id: orderIdSchema,
    status: z.enum(ORDER_STATUSES),
    hasOpenDispute: z.boolean(),
  }),
  buyer: z.strictObject({
    name: z.string(),
    country: countryCodeSchema.nullable().optional(),
  }),
  amount: moneyResponseSchema.nullable(),
  masked: z.boolean(),
  status: z.enum(PAYMENT_STATUSES),
  clearance: clearanceStateSchema,
  clearedAt: isoDateTime.nullable().optional(),
  settlement: paymentSettlementRefSchema.nullable(),
});
export type SupplierPaymentRow = z.infer<typeof supplierPaymentRowSchema>;

/** components/schemas/SupplierPaymentPage */
export const supplierPaymentPageSchema = z.strictObject({
  items: z.array(supplierPaymentRowSchema),
  nextCursor: z.string().nullable(),
});
export type SupplierPaymentPage = z.infer<typeof supplierPaymentPageSchema>;

/** components/schemas/SupplierSettlementSummary */
export const supplierSettlementSummarySchema = z.strictObject({
  id: settlementIdSchema,
  status: z.enum(SETTLEMENT_STATUSES),
  periodStart: isoDate,
  periodEnd: isoDate,
  paymentCount: z.number().int().min(1),
  gross: moneyResponseSchema.nullable(),
  fees: moneyResponseSchema.nullable(),
  net: moneyResponseSchema.nullable(),
  masked: z.boolean(),
  paidAt: isoDateTime.nullable(),
});
export type SupplierSettlementSummary = z.infer<typeof supplierSettlementSummarySchema>;

/** components/schemas/SupplierSettlement — Supplier view: no approver identities, no internal notes, no USD conversion */
export const supplierSettlementSchema = supplierSettlementSummarySchema.extend({
  items: z.array(
    z.strictObject({
      orderId: orderIdSchema,
      buyerName: z.string().nullable().optional(),
      gross: moneyResponseSchema.nullable(),
      fee: moneyResponseSchema.nullable().optional(),
      net: moneyResponseSchema.nullable(),
    }),
  ),
  bankLast4: z
    .string()
    .regex(/^[0-9]{4}$/)
    .nullable(),
  payoutReference: z.string().nullable(),
  failedAt: isoDateTime.nullable().optional(),
});
export type SupplierSettlement = z.infer<typeof supplierSettlementSchema>;

/** components/schemas/SupplierSettlementPage */
export const supplierSettlementPageSchema = z.strictObject({
  items: z.array(supplierSettlementSummarySchema),
  nextCursor: z.string().nullable(),
});
export type SupplierSettlementPage = z.infer<typeof supplierSettlementPageSchema>;

// ---- Path and query parameters ---------------------------------------------------------------------------------
// CRON-06/07/08 take `cronQuerySchema` (m1.ts, components/parameters/CronNow).
/** PAY-01 GET /api/v1/admin/finance/dashboard query. */
export const adminGetFinanceDashboardQuerySchema = z.object({
  months: queryInt(1, 24).default(12),
});
/** PAY-02 GET /api/v1/admin/finance/payments query. */
export const adminListPaymentsQuerySchema = z.object({
  status: queryArray(z.enum(PAYMENT_STATUSES), 8).optional(),
  supplierId: supplierIdSchema.optional(),
  buyerId: buyerIdSchema.optional(),
  orderId: orderIdSchema.optional(),
  currency: currencySchema.optional(),
  eligible: queryBool.optional(),
  held: queryBool.optional(),
  holdSource: z.enum(PAYMENT_HOLD_SOURCE_VALUES).optional(),
  sort: z.enum(["eligible_at_asc", "created_desc", "amount_desc"]).default("created_desc"),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** Path parameters: paymentId. */
export const paymentParamsSchema = z.object({ paymentId: uuidSchema });
/** PAY-04 GET /api/v1/admin/finance/clearance-queue query. */
export const adminListClearanceQueueQuerySchema = z.object({
  view: z.enum(["all", "eligible", "upcoming", "blocked"]).default("all"),
  supplierId: supplierIdSchema.optional(),
  currency: currencySchema.optional(),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** STL-01 GET /api/v1/admin/finance/settlements query. */
export const adminListSettlementsQuerySchema = z.object({
  status: queryArray(z.enum(SETTLEMENT_STATUSES), 4).optional(),
  supplierId: supplierIdSchema.optional(),
  currency: currencySchema.optional(),
  awaitingSecondApproval: queryBool.optional(),
  createdFrom: isoDate.optional(),
  createdTo: isoDate.optional(),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** Path parameters: settlementId. */
export const settlementParamsSchema = z.object({ settlementId: settlementIdSchema });
/** STL-09 GET /api/v1/admin/finance/exceptions query. */
export const adminListFinanceExceptionsQuerySchema = z.object({
  kind: queryArray(z.enum(FINANCE_EXCEPTION_KIND_VALUES), 6).optional(),
  supplierId: supplierIdSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** STL-11 GET /api/v1/admin/finance/adjustments query. */
export const adminListAdjustmentsQuerySchema = z.object({
  supplierId: supplierIdSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** STL-14 GET /api/v1/admin/finance/bank-lines query. */
export const adminListBankLinesQuerySchema = z.object({
  status: z.enum(BANK_LINE_STATUS_VALUES).optional(),
  importId: uuidSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** Path parameters: lineId. */
export const bankLineParamsSchema = z.object({ lineId: uuidSchema });
/** SFIN-06 GET /api/v1/supplier/finance/ledger query. */
export const listSupplierLedgerQuerySchema = z.object({
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** STL-10 GET /api/v1/admin/finance/reports/export query. */
export const adminExportFinanceReportQuerySchema = z.object({
  report: z.enum(["settlements", "clearances", "invoices"]),
  from: isoDate,
  to: isoDate,
  format: z.enum(["csv", "xlsx"]).default("csv"),
});
/** INV-01 GET /api/v1/admin/finance/invoices query. */
export const adminListInvoicesQuerySchema = z.object({
  type: z.enum(INVOICE_TYPE_VALUES).optional(),
  orderId: orderIdSchema.optional(),
  supplierId: supplierIdSchema.optional(),
  buyerId: buyerIdSchema.optional(),
  issuedFrom: isoDate.optional(),
  issuedTo: isoDate.optional(),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** Path parameters: invoiceId. */
export const invoiceParamsSchema = z.object({ invoiceId: invoiceIdSchema });
/** INV-05 GET /api/v1/buyer/invoices query. */
export const listBuyerInvoicesQuerySchema = z.object({
  orderId: orderIdSchema.optional(),
  type: z.enum(INVOICE_TYPE_VALUES).optional(),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** INV-09 GET /api/v1/buyer/payment-receipts query. */
export const listBuyerPaymentReceiptsQuerySchema = z.object({
  orderId: orderIdSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** INV-07 GET /api/v1/supplier/invoices query. */
export const listSupplierInvoicesQuerySchema = z.object({
  orderId: orderIdSchema.optional(),
  type: z.enum(INVOICE_TYPE_VALUES).optional(),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** SFIN-02 GET /api/v1/supplier/finance/payments query. */
export const listSupplierPaymentsQuerySchema = z.object({
  status: queryArray(z.enum(PAYMENT_STATUSES), 8).optional(),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** SFIN-03 GET /api/v1/supplier/finance/settlements query. */
export const listSupplierSettlementsQuerySchema = z.object({
  status: queryArray(z.enum(SETTLEMENT_STATUSES), 4).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** SFIN-05 GET /api/v1/supplier/finance/export query. */
export const exportSupplierFinanceQuerySchema = z.object({
  report: z.enum(["payments", "settlements"]),
  from: isoDate,
  to: isoDate,
});
/** Path parameters: pair. */
export const fxPairParamsSchema = z.object({ pair: z.enum(FX_PAIR_VALUES) });

// ---- Audit actions (x-audit-event of this package's operations; ADR-011 items 1 and 12, scope §5 M10) -----------------
/** Every audit action an operation of this package lists in `x-audit-event` (m5.test.ts keeps it equal to the contract). */
export const FINANCE_AUDIT_EVENTS = [
  "bank_line.matched",
  "bank_line.unmatched",
  "bank_statement.imported",
  "finance.exported",
  "fx_rate.updated",
  "invoice.created",
  "ledger_adjustment.posted",
  "order.completed",
  "order.payment_cleared",
  "payment.cleared",
  "payment.closed",
  "payment.hold_source_changed",
  "payment.instalment_added",
  "payment.on_hold",
  "payment.partially_refunded",
  "payment.pending_clearance",
  "payment.receipt_recorded",
  "payment.received",
  "payment.refund_remainder_resumed",
  "payment.refunded",
  "payment.released",
  "payment.settled",
  "payment_receipt.created",
  "settlement.approved",
  "settlement.created",
  "settlement.failed",
  "settlement.first_approved",
  "settlement.paid",
  "settlement.reconciled",
  "settlement.retried",
  "supplier_finance.exported",
] as const;
export type FinanceAuditEvent = (typeof FINANCE_AUDIT_EVENTS)[number];
