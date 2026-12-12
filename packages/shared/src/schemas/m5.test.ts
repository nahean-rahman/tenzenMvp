// T5-07: the M5 shared schemas (m5-finance.ts, m5-disputes.ts, m5-support.ts, m5-admin.ts) mirror the contract
// (T5-02 f3cdbc5, T5-03 9f61dc6). Same structural comparer as m4.test.ts (contract-compare.ts): property names, required
// properties, nullability and enums, recursively. Every request body, 2xx JSON body, path and query parameter of every
// M5 operation has a shared schema; every audit action is listed; IDs, error reasons and status enums match.
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { CLEARANCE_BLOCKERS } from "../clearance";
import { SLA_INDICATORS } from "../sla";
import {
  DISPUTE_STATUSES,
  PAYMENT_STATUSES,
  SETTLEMENT_STATUSES,
  TICKET_STATUSES,
} from "../status-machines";
import { COMPONENTS, compare, defOf, opsOf, paramsOf, refName, SPEC, unwrap, type Node, type Op } from "./contract-compare";
import * as m0 from "./m0";
import * as m1 from "./m1";
import * as m2 from "./m2";
import * as m4 from "./m4";
import * as fin from "./m5-finance";
import * as dsp from "./m5-disputes";
import * as sup from "./m5-support";
import * as adm from "./m5-admin";

const M5 = { ...fin, ...dsp, ...sup, ...adm } as Record<string, unknown>;
const M5_OPS = opsOf("M5");

/** Components that M5 reuses from earlier milestones (their own tests compare them). */
const EARLIER: Record<string, unknown> = {
  ActorRef: m4.actorRefSchema,
  CronResult: m4.cronResultSchema,
  Money: m4.moneyResponseSchema,
  OrderActor: m4.orderActorSchema,
  ReasonRequest: m1.reasonRequestSchema,
};
/** The shared schema of a component: `<lowerCamel>Schema` in the M5 modules, or an earlier one. */
function schemaFor(name: string): unknown {
  return EARLIER[name] ?? M5[`${name[0]!.toLowerCase()}${name.slice(1)}Schema`];
}

const PARAMS: Record<string, { path?: unknown; query?: unknown }> = {
  "CRON-06": { query: m1.cronQuerySchema },
  "CRON-07": { query: m1.cronQuerySchema },
  "CRON-08": { query: m1.cronQuerySchema },
  "ORD-15": { query: M5.getBuyerOrderFacetsQuerySchema },
  "PAY-01": { query: M5.adminGetFinanceDashboardQuerySchema },
  "PAY-02": { query: M5.adminListPaymentsQuerySchema },
  "PAY-09": { path: M5.paymentParamsSchema },
  "PAY-03": { path: M5.paymentParamsSchema },
  "PAY-04": { query: M5.adminListClearanceQueueQuerySchema },
  "PAY-05": { path: M5.paymentParamsSchema },
  "PAY-06": { path: M5.paymentParamsSchema },
  "PAY-07": { path: M5.paymentParamsSchema },
  "PAY-08": { path: M5.paymentParamsSchema },
  "PAY-10": { path: M5.paymentParamsSchema },
  "PAY-11": { path: M5.paymentParamsSchema },
  "STL-01": { query: M5.adminListSettlementsQuerySchema },
  "STL-02": {  },
  "STL-03": { path: M5.settlementParamsSchema },
  "STL-04": { path: M5.settlementParamsSchema },
  "STL-05": { path: M5.settlementParamsSchema },
  "STL-06": { path: M5.settlementParamsSchema },
  "STL-07": { path: M5.settlementParamsSchema },
  "STL-08": { path: M5.settlementParamsSchema },
  "STL-09": { query: M5.adminListFinanceExceptionsQuerySchema },
  "STL-10": { query: M5.adminExportFinanceReportQuerySchema },
  "STL-11": { query: M5.adminListAdjustmentsQuerySchema },
  "STL-12": {  },
  "STL-13": {  },
  "STL-14": { query: M5.adminListBankLinesQuerySchema },
  "STL-15": { path: M5.bankLineParamsSchema },
  "STL-16": { path: M5.bankLineParamsSchema },
  "INV-01": { query: M5.adminListInvoicesQuerySchema },
  "INV-04": {  },
  "INV-02": { path: M5.invoiceParamsSchema },
  "INV-03": { path: M5.invoiceParamsSchema },
  "INV-05": { query: M5.listBuyerInvoicesQuerySchema },
  "INV-06": { path: M5.invoiceParamsSchema },
  "INV-09": { query: M5.listBuyerPaymentReceiptsQuerySchema },
  "INV-10": {  },
  "INV-07": { query: M5.listSupplierInvoicesQuerySchema },
  "INV-08": { path: M5.invoiceParamsSchema },
  "SFIN-01": {  },
  "SFIN-02": { query: M5.listSupplierPaymentsQuerySchema },
  "SFIN-03": { query: M5.listSupplierSettlementsQuerySchema },
  "SFIN-04": { path: M5.settlementParamsSchema },
  "SFIN-05": { query: M5.exportSupplierFinanceQuerySchema },
  "SFIN-06": { query: M5.listSupplierLedgerQuerySchema },
  "FX-02": {  },
  "FX-03": { path: M5.fxPairParamsSchema },
  "DSP-01": { path: m4.orderParamsSchema },
  "DSP-02": { path: m4.orderParamsSchema },
  "DSP-03": { path: M5.disputeParamsSchema },
  "DSP-04": { path: M5.disputeParamsSchema },
  "DSP-05": { path: M5.disputeParamsSchema },
  "DSP-06": { path: M5.disputeParamsSchema },
  "DSP-07": { path: M5.disputeParamsSchema },
  "DSP-09": { path: M5.disputeParamsSchema },
  "DSP-08": { path: M5.disputeParamsSchema },
  "DSP-10": { path: M5.disputeParamsSchema },
  "ADSP-01": { query: M5.adminListDisputesQuerySchema },
  "ADSP-02": { path: M5.disputeParamsSchema },
  "ADSP-03": { path: M5.disputeParamsSchema },
  "ADSP-04": { path: M5.disputeParamsSchema },
  "ADSP-05": { path: M5.disputeParamsSchema },
  "ADSP-06": { path: M5.disputeParamsSchema },
  "ADSP-07": { path: M5.disputeParamsSchema },
  "ADSP-08": { path: M5.disputeParamsSchema },
  "ADSP-09": { path: M5.disputeParamsSchema },
  "ADSP-10": { path: M5.disputeParamsSchema, query: M5.adminListDisputeMessagesQuerySchema },
  "ADSP-11": { path: M5.disputeParamsSchema },
  "ADSP-12": { path: M5.disputeParamsSchema },
  "ADSP-13": { path: M5.disputeParamsSchema },
  "ADSP-14": { path: M5.disputeParamsSchema },
  "NTPL-01": { query: M5.adminListNotificationTemplatesQuerySchema },
  "NTPL-02": { path: M5.templateParamsSchema },
  "TKT-01": { query: M5.supportGetDashboardQuerySchema },
  "TKT-02": { query: M5.supportListTicketsQuerySchema },
  "TKT-03": {  },
  "TKT-04": { path: M5.ticketParamsSchema },
  "TKT-05": { path: M5.ticketParamsSchema },
  "TKT-06": { path: M5.ticketParamsSchema },
  "TKT-07": { path: M5.ticketParamsSchema },
  "TKT-08": { path: M5.ticketParamsSchema, query: M5.supportListTicketMessagesQuerySchema },
  "TKT-09": { path: M5.ticketParamsSchema },
  "TKT-10": { path: M5.ticketParamsSchema },
  "TKT-11": { path: M5.ticketParamsSchema },
  "TKT-12": { path: M5.ticketParamsSchema },
  "TKT-13": {  },
  "TKT-14": { query: M5.supportLookupQuerySchema },
  "TKT-15": { query: M5.supportListEscalationsQuerySchema },
  "TKT-16": { path: M5.escalationParamsSchema },
  "TKT-17": { path: M5.ticketParamsSchema },
  "SLA-01": { query: M5.supportGetSlaDashboardQuerySchema },
  "SLA-02": {  },
  "SLA-03": { path: M5.priorityParamsSchema },
  "SLA-04": {  },
  "SLA-05": {  },
  "SLA-06": { path: M5.ruleParamsSchema },
  "SLA-07": { path: M5.ruleParamsSchema },
  "KB-01": { query: M5.supportListKbArticlesQuerySchema },
  "KB-03": {  },
  "KB-02": { path: M5.articleParamsSchema },
  "KB-04": { path: M5.articleParamsSchema },
  "KB-05": { path: M5.articleParamsSchema },
  "KB-06": { path: M5.articleParamsSchema },
  "KB-07": { query: M5.supportSuggestKbArticlesQuerySchema },
  "KB-08": { query: M5.supportListCannedResponsesQuerySchema },
  "KB-09": {  },
  "KB-10": { path: M5.responseParamsSchema },
  "KB-11": { path: M5.responseParamsSchema },
  "SSET-01": {  },
  "SSET-02": { path: M5.userParamsSchema },
  "SSET-03": {  },
  "SSET-04": {  },
  "ADASH-01": { query: M5.adminGetDashboardQuerySchema },
  "AUD-01": { query: M5.adminListAuditLogsQuerySchema },
  "AUD-02": { path: M5.auditLogParamsSchema },
  "AUD-03": { query: M5.adminExportAuditLogsQuerySchema },
  "ROLE-01": {  },
  "ROLE-02": {  },
  "ROLE-03": { path: M5.roleParamsSchema },
  "ROLE-04": { path: M5.roleParamsSchema },
  "SET-01": { path: M5.sectionParamsSchema },
  "SET-02": { path: M5.sectionParamsSchema },
};

describe("M5 operations are all covered", () => {
  // D-31: finance PAY-10/11, STL-11…16, SFIN-06 (+9), TKT-17 unassign (B-30) and ADSP-14 priority (B-31) (+2).
  it("the contract has 124 M5 operations, split over the four packages (D-31)", () => {
    expect(M5_OPS).toHaveLength(124);
    expect(Object.keys(PARAMS).sort()).toEqual(M5_OPS.map((o) => o.id).sort());
  });

  it.each(M5_OPS.map((o) => [o.id, o] as const))("%s: request and 2xx JSON bodies have a shared schema that matches", (_id, o: Op) => {
    const body = o.op.requestBody as Node | undefined;
    if (body) {
      const ref = ((body.content as Node)["application/json"] as Node).schema as Node;
      const name = refName(ref.$ref as string);
      expect(schemaFor(name), `request ${name}`).toBeDefined();
      expect(compare(schemaFor(name), ref, name)).toEqual([]);
    }
    for (const [code, res] of Object.entries(o.op.responses as Record<string, Node>)) {
      if (!code.startsWith("2")) continue;
      const json = (res.content as Node | undefined)?.["application/json"] as Node | undefined;
      if (!json) continue; // 204, CSV / XLSX / PDF downloads, redirects
      const name = refName((json.schema as Node).$ref as string);
      expect(schemaFor(name), `${code} ${name}`).toBeDefined();
      expect(compare(schemaFor(name), json.schema as Node, name)).toEqual([]);
    }
  });

  it.each(M5_OPS.map((o) => [o.id, o] as const))("%s: path and query parameters match", (_id, o: Op) => {
    const all = paramsOf(o);
    const { path, query } = PARAMS[o.id]!;
    for (const [where, schema] of [
      ["path", path],
      ["query", query],
    ] as const) {
      const want = all.filter((p) => p.in === where).map((p) => p.name as string).sort();
      const have = schema ? Object.keys(defOf(unwrap(schema)).shape!).sort() : [];
      expect(have, `${o.id} ${where}`).toEqual(want);
      for (const p of all.filter((x) => x.in === where)) {
        const field = defOf(unwrap(schema)).shape![p.name as string];
        if (field) expect(compare(field, p.schema as Node, `${o.id} ${where} ${String(p.name)}`)).toEqual([]);
        if (field && where === "query" && p.required !== true)
          expect((field as z.ZodType).safeParse(undefined).success, `${o.id}?${String(p.name)} optional`).toBe(true);
      }
    }
  });
});

describe("M5 enums mirror their components", () => {
  it.each([
    ["PaymentStatus", PAYMENT_STATUSES],
    ["SettlementStatus", SETTLEMENT_STATUSES],
    ["DisputeStatus", DISPUTE_STATUSES],
    ["TicketStatus", TICKET_STATUSES],
    ["ClearanceBlockedBy", CLEARANCE_BLOCKERS],
    ["SlaIndicator", SLA_INDICATORS],
    ["PaymentHoldSource", fin.PAYMENT_HOLD_SOURCE_VALUES],
    ["PaymentCreatedReason", fin.PAYMENT_CREATED_REASON_VALUES],
    ["LedgerDirection", fin.LEDGER_DIRECTION_VALUES],
    ["BankLineStatus", fin.BANK_LINE_STATUS_VALUES],
    ["InvoiceType", fin.INVOICE_TYPE_VALUES],
    ["DisputeCategory", dsp.DISPUTE_CATEGORY_VALUES],
    ["DisputeDecision", dsp.DISPUTE_DECISION_VALUES],
    ["DisputeEventKind", dsp.DISPUTE_EVENT_KIND_VALUES],
    ["TicketChannel", sup.TICKET_CHANNEL_VALUES],
    ["TicketPriority", sup.TICKET_PRIORITY_VALUES],
    ["TicketResolutionType", sup.TICKET_RESOLUTION_TYPE_VALUES],
    ["TicketEventKind", sup.TICKET_EVENT_KIND_VALUES],
    ["TicketEscalationTarget", sup.TICKET_ESCALATION_TARGET_VALUES],
    ["NotificationEventKey", m2.NOTIFICATION_EVENT_KEYS],
  ] as const)("enum %s", (name, values) => {
    expect([...values].sort()).toEqual([...(COMPONENTS[name]!.enum as string[])].sort());
  });

  it("the comparer catches drift (self-test)", () => {
    expect(compare(fin.adminPaymentSchema.omit({ masked: true }), { $ref: "#/components/schemas/AdminPayment" }, "x")).not.toEqual([]);
    expect(compare(dsp.disputeCreateSchema, { $ref: "#/components/schemas/DisputeResolveRequest" }, "x")).not.toEqual([]);
  });
});

describe("M5 IDs (BR-GEN-02: STL-, DSP-, TKT-, INV-)", () => {
  it("public ID schemas take only their own prefix", () => {
    expect(fin.settlementIdSchema.safeParse("STL-3310").success).toBe(true);
    expect(fin.settlementIdSchema.safeParse("INV-3310").success).toBe(false);
    expect(fin.invoiceIdSchema.safeParse("INV-10264").success).toBe(true);
    expect(m4.disputeIdSchema.safeParse("DSP-1001").success).toBe(true);
    expect(m2.ticketIdSchema.safeParse("TKT-8821").success).toBe(true);
    expect(m2.ticketIdSchema.safeParse("DSP-8821").success).toBe(false);
  });
});

describe("M5 audit actions mirror x-audit-event (ADR-011 items 1 and 12; scope §5 M10; C5-2)", () => {
  const PKG = (id: string) =>
    /^(PAY|STL|INV|SFIN|FX)-|^CRON-06$/.test(id)
      ? "finance"
      : /^(DSP|ADSP)-|^CRON-08$/.test(id)
        ? "disputes"
        : /^(TKT|SLA|SSET|KB)-|^CRON-07$/.test(id)
          ? "support"
          : "admin";
  const LISTS = {
    finance: fin.FINANCE_AUDIT_EVENTS,
    disputes: dsp.DISPUTE_AUDIT_EVENTS,
    support: sup.SUPPORT_AUDIT_EVENTS,
    admin: adm.ADMIN_PLATFORM_AUDIT_EVENTS,
  } as const;
  it.each(Object.keys(LISTS) as (keyof typeof LISTS)[])("%s: the list equals the union of its operations' x-audit-event", (pk) => {
    const used = new Set(M5_OPS.filter((o) => PKG(o.id) === pk).flatMap((o) => (o.op["x-audit-event"] as string[] | undefined) ?? []));
    expect([...LISTS[pk]].sort()).toEqual([...used].sort());
    for (const e of LISTS[pk]) expect(e).toMatch(/^[a-z_]+\.[a-z_]+$/);
  });
  it("C5-2: info.x-machine-audit-events names order.payment_cleared / order.completed (written by PAY-05) and the unreached shipment.ready", () => {
    const machine = SPEC.info["x-machine-audit-events"] as { name: string; writtenBy: string[] }[];
    expect(machine.map((m) => m.name).sort()).toEqual(["order.completed", "order.payment_cleared", "shipment.ready"]);
    for (const m of machine) {
      if (m.writtenBy.length === 0) expect(m4.UNREACHED_MACHINE_AUDIT_EVENTS as readonly string[]).toContain(m.name);
      else {
        expect(m.writtenBy).toContain("PAY-05");
        expect(fin.FINANCE_AUDIT_EVENTS as readonly string[]).toContain(m.name);
      }
    }
  });
});

describe("M5 request bodies (round trips and refusals)", () => {
  const ok = (s: z.ZodType, v: unknown) => expect(s.safeParse(v).success, JSON.stringify(v)).toBe(true);
  const bad = (s: z.ZodType, v: unknown) => expect(s.safeParse(v).success, JSON.stringify(v)).toBe(false);
  const UUID = "0190f3a4-5b6c-7d8e-9f01-23456789abcd";

  it("finance: settlement create, mark paid reference (BR-FIN-03), refund amount", () => {
    ok(fin.settlementCreateSchema, { supplierId: "SUP-1001", paymentIds: [UUID] });
    bad(fin.settlementCreateSchema, { supplierId: "SUP-1001", paymentIds: [] });
    bad(fin.settlementCreateSchema, { supplierId: "SUP-1001", paymentIds: [UUID, UUID] });
    bad(fin.settlementMarkPaidRequestSchema, { reference: "  " });
    ok(fin.settlementMarkPaidRequestSchema, { reference: "BEFTN-77812" });
    bad(fin.recordRefundRequestSchema, { disputeId: "DSP-1001", amountMinor: 0, reference: "REF-1" });
    bad(m1.reasonRequestSchema, { reason: "" });
    ok(fin.fxRateSetSchema, { rate: "121.50" });
    bad(fin.fxRateSetSchema, { rate: "-1" });
  });

  it("disputes: intake, resolve decision (BR-DSP-09), request info names the party", () => {
    ok(dsp.disputeCreateSchema, { category: "damaged", description: "Cartons crushed on arrival." });
    bad(dsp.disputeCreateSchema, { category: "other_thing", description: "Cartons crushed on arrival." });
    bad(dsp.disputeCreateSchema, { category: "damaged", description: "short" });
    ok(dsp.disputeResolveRequestSchema, { decision: "partial_refund", notes: "Agreed 10%", refundAmountMinor: 5000 });
    bad(dsp.disputeResolveRequestSchema, { decision: "refund", notes: "x" });
    ok(dsp.disputeRequestInfoSchema, { from: "supplier", message: "Please upload the packing list." });
    bad(dsp.disputeRequestInfoSchema, { from: "staff", message: "Please upload the packing list." });
  });

  it("support: create on behalf may use the internal channel (BR-TKT-12); resolve needs type + summary (BR-TKT-04)", () => {
    expect(sup.TICKET_CHANNEL_VALUES).toContain("internal");
    expect(sup.TICKET_RESOLUTION_TYPE_VALUES).toContain("duplicate");
    const statusChange = COMPONENTS.TicketStatusChange as Node;
    expect(Object.keys(statusChange.properties as Node)).toEqual(Object.keys(defOf(unwrap(sup.ticketStatusChangeSchema)).shape!));
  });

  it("admin: custom role keys, settings values are JSON", () => {
    ok(adm.settingsUpdateSchema, { values: [{ key: "system.maintenance", value: { enabled: true } }] });
    bad(adm.settingsUpdateSchema, { values: [] });
    expect(m0.uuidSchema.safeParse(UUID).success).toBe(true);
  });
});
