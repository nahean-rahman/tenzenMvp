import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { BUYER_BUSINESS_TYPES } from "./m0";
import { VERIFICATION_LEVELS } from "./m1";
import { tradePageQuerySchema, supplierInquiryAssigneeListSchema, inquiryParamsSchema } from "./m3";
import { cronQuerySchema, noteCreateSchema, reasonRequestSchema } from "./m1";
import {
  DISPUTE_STATUSES,
  INQUIRY_STATUSES,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  RFQ_STATUSES,
  SHIPMENT_STATUSES,
  SUPPLIER_STATUSES,
  TICKET_STATUSES,
} from "../status-machines";
import {
  ROLE_PERMISSION_KEYS,
  isPermissionKey,
  roleGrants,
  type PermissionKey,
  type RoleCode,
} from "../permissions";
import { parseContractYaml } from "./contract-yaml";
import * as m4 from "./m4";

// The contract is the source of truth (T4-02 0ff6e25, T4-03 a55bb92). This file compares every M4 schema with it
// structurally: property names, required properties and enum values, recursively through nested objects, arrays,
// `$ref`, `allOf` and nullable `anyOf`. `contract-yaml.ts` parses the file (checked equal to js-yaml on the whole
// contract when it was written).
type Node = Record<string, unknown>;
const SPEC = parseContractYaml(
  readFileSync(new URL("../../../../docs/api/openapi.yaml", import.meta.url), "utf8"),
) as {
  paths: Record<string, Record<string, Node>>;
  components: { schemas: Record<string, Node>; parameters: Record<string, Node> };
};
const COMPONENTS = SPEC.components.schemas;
const refName = (ref: string) => ref.split("/").pop()!;

type Op = { id: string; method: string; path: string; op: Node; pathParams: Node[] };
const M4_OPS: Op[] = Object.entries(SPEC.paths).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([, op]) => op && typeof op === "object" && (op as Node)["x-milestone"] === "M4")
    .map(([method, op]) => ({
      id: op["x-api-id"] as string,
      method,
      path,
      op,
      pathParams: (item.parameters as Node[] | undefined) ?? [],
    })),
);

// ---- contract side -------------------------------------------------------------------------------------------------
/** Resolves `$ref`, merges `allOf`, drops the null branch of `anyOf` and `type: [x, "null"]`. */
function resolve(node: Node): Node {
  if (typeof node.$ref === "string") return resolve(COMPONENTS[refName(node.$ref)]!);
  if (Array.isArray(node.allOf)) {
    const parts = (node.allOf as Node[]).map(resolve);
    return {
      type: "object",
      properties: Object.assign({}, ...parts.map((p) => p.properties ?? {})),
      required: parts.flatMap((p) => (p.required as string[] | undefined) ?? []),
      additionalProperties: parts.find((p) => p.additionalProperties !== undefined)
        ?.additionalProperties,
    };
  }
  if (Array.isArray(node.anyOf)) {
    const real = (node.anyOf as Node[]).filter((b) => b.type !== "null");
    if (real.length === 1) return resolve(real[0]!);
  }
  return node;
}
const typeOf = (n: Node) =>
  Array.isArray(n.type) ? (n.type as string[]).find((t) => t !== "null") : n.type;

// ---- zod side --------------------------------------------------------------------------------------------------------
type Def = {
  type: string;
  innerType?: unknown;
  element?: unknown;
  shape?: Record<string, unknown>;
  in?: unknown;
  entries?: Record<string, string>;
  options?: unknown[];
  valueType?: unknown;
};
const defOf = (s: unknown) => (s as { _zod: { def: Def } })._zod.def;
/** Peels optional / nullable / default / pipe (preprocess) wrappers. */
function unwrap(s: unknown): unknown {
  for (;;) {
    const d = defOf(s);
    if (
      d.type === "optional" ||
      d.type === "nullable" ||
      d.type === "default" ||
      d.type === "prefault"
    )
      s = d.innerType;
    else if (d.type === "pipe")
      s = defOf(d.in).type === "transform" ? (defOf(s) as unknown as { out: unknown }).out : d.in;
    else return s;
  }
}
const accepts = (s: unknown, v: unknown) => (s as z.ZodType).safeParse(v).success;

/** Compares a zod schema with a contract node; returns human-readable mismatches. */
function compare(schema: unknown, node: Node, path: string, out: string[] = []): string[] {
  const n = resolve(node);
  const s = unwrap(schema);
  const d = defOf(s);
  const t = typeOf(n);
  if (Array.isArray(n.enum)) {
    if (d.type !== "enum") out.push(`${path}: contract enum, zod ${d.type}`);
    else if (
      [...Object.values(d.entries!)].sort().join() !== [...(n.enum as string[])].sort().join()
    )
      out.push(
        `${path}: enum ${Object.values(d.entries!).join()} ≠ ${(n.enum as string[]).join()}`,
      );
    return out;
  }
  if (t === "array") {
    if (d.type !== "array") out.push(`${path}: contract array, zod ${d.type}`);
    else compare(d.element, n.items as Node, `${path}[]`, out);
    return out;
  }
  if (t === "object" && n.properties && Object.keys(n.properties as Node).length > 0) {
    if (d.type !== "object") return (out.push(`${path}: contract object, zod ${d.type}`), out);
    const props = n.properties as Record<string, Node>;
    const shape = d.shape!;
    const want = Object.keys(props).sort();
    const have = Object.keys(shape).sort();
    if (want.join() !== have.join())
      out.push(`${path}: keys ${have.join()} ≠ contract ${want.join()}`);
    const required = new Set((n.required as string[] | undefined) ?? []);
    for (const k of want) {
      if (!(k in shape)) continue;
      const optional = accepts(shape[k], undefined);
      if (required.has(k) === optional)
        out.push(`${path}.${k}: ${required.has(k) ? "required" : "optional"} in the contract`);
      const pk =
        typeof props[k]!.$ref === "string"
          ? COMPONENTS[refName(props[k]!.$ref as string)]!
          : props[k]!;
      const nullableInContract =
        (Array.isArray(pk.type) && (pk.type as string[]).includes("null")) ||
        (Array.isArray(pk.anyOf) && (pk.anyOf as Node[]).some((b) => b.type === "null"));
      const nullableInZod = (() => {
        let x: unknown = shape[k];
        for (;;) {
          const dd = defOf(x);
          if (dd.type === "nullable") return true;
          if (dd.type === "optional" || dd.type === "default") x = dd.innerType;
          else return false;
        }
      })();
      if (nullableInContract !== nullableInZod)
        out.push(`${path}.${k}: nullable ${nullableInContract} in the contract`);
      compare(shape[k], props[k]!, `${path}.${k}`, out);
    }
    if (n.additionalProperties === false && accepts(s, { __extra: 1 }))
      out.push(`${path}: accepts unknown keys`);
  }
  return out;
}

// ---- the registry: every M4 component the operations use, and its shared schema ------------------------------------
const SCHEMAS: Record<string, unknown> = {
  CronResult: m4.cronResultSchema,
  SupplierInquiryAssigneeList: supplierInquiryAssigneeListSchema,
  InquiryConvertToOrderRequest: m4.inquiryConvertToOrderSchema,
  InquiryConvertToOrderResult: m4.inquiryConvertToOrderResultSchema,
  OrderDraftCreate: m4.orderDraftCreateSchema,
  OrderCreateResult: m4.orderCreateResultSchema,
  BuyerOrderPage: m4.buyerOrderPageSchema,
  BuyerOrder: m4.buyerOrderSchema,
  OrderDraftUpdate: m4.orderDraftUpdateSchema,
  OrderSubmitRequest: m4.orderSubmitRequestSchema,
  ReasonRequest: reasonRequestSchema,
  DocumentUnlock: m4.documentUnlockRequestSchema,
  ConfirmDeliveryRequest: m4.confirmDeliveryRequestSchema,
  ConfirmDeliveryResult: m4.confirmDeliveryResultSchema,
  OrderMessagePage: m4.orderMessagePageSchema,
  OrderMessageCreate: m4.orderMessageCreateSchema,
  OrderMessageResult: m4.orderMessageResultSchema,
  OrderDocumentList: m4.orderDocumentListSchema,
  ReorderResult: m4.reorderResultSchema,
  SupplierReviewCreate: m4.supplierReviewCreateSchema,
  SupplierReview: m4.supplierReviewSchema,
  BuyerDashboard: m4.buyerDashboardSchema,
  ShipmentPage: m4.shipmentPageSchema,
  AdminShipmentPage: m4.adminShipmentPageSchema,
  Shipment: m4.shipmentSchema,
  ReminderResult: m4.reminderResultSchema,
  CarrierList: m4.carrierListSchema,
  SupplierOrderPage: m4.supplierOrderPageSchema,
  SupplierOrder: m4.supplierOrderSchema,
  SupplierOrderAcceptResult: m4.supplierOrderAcceptResultSchema,
  OrderChangeRequestCreate: m4.orderChangeRequestCreateSchema,
  StartProcessingRequest: m4.startProcessingRequestSchema,
  ProgressNoteCreate: m4.progressNoteCreateSchema,
  OrderEvent: m4.orderEventSchema,
  OrderDocumentCreate: m4.orderDocumentCreateSchema,
  OrderDocumentReplace: m4.orderDocumentReplaceSchema,
  OrderDocument: m4.orderDocumentSchema,
  SupplierShipmentPage: m4.supplierShipmentPageSchema,
  ShipmentCreate: m4.shipmentCreateSchema,
  ShipmentUpdate: m4.shipmentUpdateSchema,
  ShipmentEventCreate: m4.shipmentEventCreateSchema,
  ShipmentEventResult: m4.shipmentEventResultSchema,
  ShipmentDelayCreate: m4.shipmentDelayCreateSchema,
  AdminOrderPage: m4.adminOrderPageSchema,
  AdminOrderLifecycle: m4.adminOrderLifecycleSchema,
  AdminOrder: m4.adminOrderSchema,
  ForceStatusRequest: m4.forceStatusRequestSchema,
  ExtendDeadlineRequest: m4.extendDeadlineRequestSchema,
  ReleaseHoldRequest: m4.releaseHoldRequestSchema,
  OrderFlagCreate: m4.orderFlagCreateSchema,
  OrderFlag: m4.orderFlagSchema,
  OrderFlagClearRequest: m4.orderFlagClearRequestSchema,
  NoteCreate: noteCreateSchema,
  OrderNoteResult: m4.orderNoteResultSchema,
  ShipmentReassignRequest: m4.shipmentReassignRequestSchema,
  NudgeRequest: m4.nudgeRequestSchema,
  MarkDeliveredRequest: m4.markDeliveredRequestSchema,
  ShipmentExceptionCreate: m4.shipmentExceptionCreateSchema,
  ShipmentException: m4.shipmentExceptionSchema,
  ShipmentExceptionUpdate: m4.shipmentExceptionUpdateSchema,
  // building blocks also exported on their own
  OrderSummary: m4.orderSummarySchema,
  BuyerOrderSummary: m4.buyerOrderSummarySchema,
  SupplierOrderSummary: m4.supplierOrderSummarySchema,
  AdminOrderSummary: m4.adminOrderSummarySchema,
  OrderCore: m4.orderCoreSchema,
  OrderLine: m4.orderLineSchema,
  OrderPayment: m4.orderPaymentSchema,
  OrderDelivery: m4.orderDeliverySchema,
  OrderBuyerInfo: m4.orderBuyerInfoSchema,
  OrderShipmentRef: m4.orderShipmentRefSchema,
  OrderMessage: m4.orderMessageSchema,
  ShipmentSummary: m4.shipmentSummarySchema,
  SupplierShipmentRow: m4.supplierShipmentRowSchema,
  Carrier: m4.carrierSchema,
  BuyerDashboardAttentionItem: m4.buyerDashboardAttentionItemSchema,
  TradeSupplierRef: m4.tradeSupplierRefSchema,
  TradeBuyerRef: m4.tradeBuyerRefSchema,
  TradeProductRef: m4.tradeProductRefSchema,
  TradeAttachment: m4.tradeAttachmentSchema,
  ActorRef: m4.actorRefSchema,
  InternalNote: m4.internalNoteSchema,
  OrderActor: m4.orderActorSchema,
  OrderShipTo: m4.orderShipToSchema,
  OrderSource: m4.orderSourceSchema,
  Money: m4.moneyResponseSchema,
};

/** Path and query parameter schemas per operation (`null`: the operation takes none). */
const PARAMS: Record<string, { path?: unknown; query?: unknown }> = {
  "CRON-04": { query: cronQuerySchema },
  "CRON-05": { query: cronQuerySchema },
  "SINQ-13": {},
  "SINQ-08": { path: inquiryParamsSchema },
  "ORD-01": {},
  "ORD-05": { query: m4.buyerOrdersQuerySchema },
  "ORD-09": { path: m4.orderParamsSchema, query: m4.orderMessagesQuerySchema },
  "SORD-11": { path: m4.orderParamsSchema, query: m4.orderMessagesQuerySchema },
  "BDASH-01": {},
  "BSHP-03": { query: m4.buyerShipmentsQuerySchema },
  "CARR-01": { query: m4.carriersQuerySchema },
  "SORD-01": { query: m4.supplierOrdersQuerySchema },
  "SSHP-01": { query: m4.supplierShipmentsQuerySchema },
  "AORD-01": { query: m4.adminOrdersQuerySchema },
  "AORD-03": {},
  "AORD-13": { path: m4.orderFlagParamsSchema },
  "SORD-13": { path: m4.orderDocumentParamsSchema },
  "SORD-14": { path: m4.orderDocumentParamsSchema },
  "AORD-12": { path: m4.orderShipmentParamsSchema },
  "ASHP-01": { query: m4.adminShipmentsQuerySchema },
  "ASHP-07": { path: m4.shipmentExceptionParamsSchema },
};
function paramsFor(op: Op): { path?: unknown; query?: unknown } {
  if (PARAMS[op.id]) return PARAMS[op.id]!;
  if (op.path.includes("{shipmentId}")) return { path: m4.shipmentParamsSchema };
  if (op.path.includes("{orderId}")) return { path: m4.orderParamsSchema };
  throw new Error(`no params for ${op.id}`);
}

describe("M4 operations are all covered (64, incl. SINQ-13 and SORD-13/14)", () => {
  it("the contract has 64 M4 operations", () => {
    expect(M4_OPS).toHaveLength(64);
    expect(M4_OPS.map((o) => o.id)).toContain("SINQ-13");
  });

  it.each(M4_OPS.map((o) => [o.id, o] as const))(
    "%s: request and 2xx bodies have a shared schema",
    (_id, o) => {
      const body = o.op.requestBody as Node | undefined;
      if (body) {
        const ref = ((body.content as Node)["application/json"] as Node).schema as Node;
        expect(SCHEMAS[refName(ref.$ref as string)], `request ${String(ref.$ref)}`).toBeDefined();
      }
      for (const [code, res] of Object.entries(o.op.responses as Record<string, Node>)) {
        if (!code.startsWith("2")) continue;
        const json = (res.content as Node | undefined)?.["application/json"] as Node | undefined;
        if (!json) continue; // 204, ZIP archive, redirects
        const ref = (json.schema as Node).$ref as string;
        expect(SCHEMAS[refName(ref)], `${code} ${ref}`).toBeDefined();
      }
    },
  );

  it.each(M4_OPS.map((o) => [o.id, o] as const))(
    "%s: path and query parameters match",
    (_id, o) => {
      const all = [...o.pathParams, ...((o.op.parameters as Node[] | undefined) ?? [])].map((p) =>
        typeof p.$ref === "string" ? SPEC.components.parameters[refName(p.$ref)]! : p,
      );
      const { path, query } = paramsFor(o);
      for (const [where, schema] of [
        ["path", path],
        ["query", query],
      ] as const) {
        const want = all
          .filter((p) => p.in === where)
          .map((p) => p.name as string)
          .sort();
        const have = schema ? Object.keys(defOf(unwrap(schema)).shape!).sort() : [];
        expect(have, `${o.id} ${where}`).toEqual(want);
        for (const p of all.filter((x) => x.in === where)) {
          const field = defOf(unwrap(schema)).shape![p.name as string];
          if (field && where === "query")
            expect(compare(field, p.schema as Node, `${o.id}?${String(p.name)}`)).toEqual([]);
        }
      }
    },
  );
});

describe("M4 schemas mirror their components (keys, required, nullability, enums; recursive)", () => {
  it.each(Object.entries(SCHEMAS))("%s", (name, schema) => {
    expect(COMPONENTS[name], name).toBeDefined();
    expect(compare(schema, { $ref: `#/components/schemas/${name}` }, name)).toEqual([]);
  });

  it.each([
    ["OrderStatus", ORDER_STATUSES],
    ["PaymentStatus", PAYMENT_STATUSES],
    ["ShipmentStatus", SHIPMENT_STATUSES],
    ["OrderEventKind", m4.ORDER_EVENT_KINDS],
    ["OrderFlagType", m4.ORDER_FLAG_TYPES],
    ["OrderSignal", m4.ORDER_SIGNALS],
    ["OrderDocumentKind", m4.ORDER_DOCUMENT_KINDS],
    ["DeliveryCondition", m4.DELIVERY_CONDITIONS],
    ["ShipmentMethod", m4.SHIPMENT_METHODS],
    ["ShipmentDelayReason", m4.SHIPMENT_DELAY_REASONS],
    ["ShipmentExceptionType", m4.SHIPMENT_EXCEPTION_TYPES],
    ["OrderSourceKind", m4.ORDER_SOURCE_KINDS],
    ["BuyerBusinessType", BUYER_BUSINESS_TYPES],
    ["VerificationLevel", VERIFICATION_LEVELS],
    ["SupplierStatus", SUPPLIER_STATUSES],
    ["DisputeStatus", DISPUTE_STATUSES],
    ["TicketStatus", TICKET_STATUSES],
    ["InquiryStatus", INQUIRY_STATUSES],
    ["RfqStatus", RFQ_STATUSES],
  ] as const)("enum %s", (name, values) => {
    expect([...values]).toEqual(COMPONENTS[name]!.enum);
  });

  it("the comparer catches drift (self-test)", () => {
    expect(
      compare(reasonRequestSchema, { $ref: "#/components/schemas/NoteCreate" }, "x"),
    ).not.toEqual([]);
    expect(
      compare(m4.orderPaymentSchema, { $ref: "#/components/schemas/OrderDelivery" }, "x"),
    ).not.toEqual([]);
    expect(
      compare(
        m4.shipmentCreateSchema.omit({ eta: true }),
        { $ref: "#/components/schemas/ShipmentCreate" },
        "x",
      ),
    ).toEqual([
      "x: keys carrier,carrierId,containerNo,destination,etd,method,origin,pickupDate,trackingNumber,vessel ≠ contract carrier,carrierId,containerNo,destination,eta,etd,method,origin,pickupDate,trackingNumber,vessel",
    ]);
  });
});

describe("M4 audit actions mirror x-audit-event (ADR-010 item 2)", () => {
  const used = new Set(
    M4_OPS.flatMap((o) => (o.op["x-audit-event"] as string[] | undefined) ?? []),
  );
  it("every M4 operation's audit action is listed, and every listed action is written by an M4 operation", () => {
    for (const e of used) expect(m4.ORDER_AUDIT_EVENTS as readonly string[], e).toContain(e);
    for (const e of m4.ORDER_AUDIT_EVENTS) expect(used.has(e), e).toBe(true);
  });
  it("transition and write lists are disjoint and unique; names are <entity>.<past tense>", () => {
    expect(new Set(m4.ORDER_AUDIT_EVENTS).size).toBe(m4.ORDER_AUDIT_EVENTS.length);
    for (const e of m4.ORDER_AUDIT_EVENTS)
      expect(e).toMatch(/^(order|shipment|payment|inquiry|rfq)\.[a-z_]+$/);
  });
});

// ---- round trips --------------------------------------------------------------------------------------------------
const UUID = "0190f3a4-5b6c-7d8e-9f01-23456789abcd";
const AT = "2026-12-02T09:00:00.000Z";
const usd = (amountMinor: number) => ({ amountMinor, currency: "USD" });
const supplier = {
  id: "SUP-1001",
  slug: "dhaka-jute",
  name: "Dhaka Jute Works",
  verificationLevel: "verified_exporter",
  logoUrl: null,
  country: "BD",
};
const actor = {
  kind: "supplier",
  name: "Rahim Uddin",
  companyName: "Dhaka Jute Works",
  role: null,
};
const core = {
  id: "ORD-24018",
  status: "processing",
  effectiveStatus: "processing",
  hasOpenDispute: false,
  source: {
    kind: "quotation",
    quotationId: "QT-4410",
    rfqId: "RFQ-8821",
    inquiryId: null,
    reorderedFromId: null,
  },
  currency: "USD",
  subtotal: usd(590000),
  shippingCost: usd(0),
  total: usd(590000),
  fxRateToUsd: "1",
  incoterm: "FOB",
  paymentTerms: "30% advance, 70% against BL",
  paymentTermsCode: "tt_30_70",
  shipTo: { line1: "12 Harbour Rd", city: "Newark", country: "US", addressId: UUID },
  lines: [
    {
      id: UUID,
      product: {
        id: "PRD-5101",
        name: "Jute tote",
        slug: "jute-tote",
        imageUrl: null,
        public: true,
      },
      name: "Jute tote",
      specs: null,
      quantity: 5000,
      unit: "pcs",
      unitPrice: usd(118),
      lineTotal: usd(590000),
      moq: 1000,
      belowMoq: false,
    },
  ],
  version: 3,
  acceptanceDeadline: null,
  acceptedAt: AT,
  onHold: null,
  createdAt: AT,
  updatedAt: AT,
  statusChangedAt: AT,
};
const party = {
  payment: { id: UUID, status: "awaiting", amount: null, masked: true, createdAt: AT },
  delivery: { deliveredAt: null, autoConfirmAt: null, confirmedAt: null, autoConfirmed: false },
  shipments: [],
  timeline: [
    {
      id: UUID,
      kind: "status_changed",
      fromStatus: "accepted",
      toStatus: "processing",
      actor,
      visibility: "parties",
      occurredAt: AT,
    },
  ],
  documentCount: 0,
  // T5-19: the order's cases the caller may read (ORD-06 / SORD-02).
  disputes: [{ id: "DSP-1001", status: "investigating" as const }],
};
const buyerOrder = {
  ...core,
  supplier,
  ...party,
  actions: {
    edit: false,
    submit: false,
    delete: false,
    cancel: false,
    confirmDelivery: false,
    message: true,
    reorder: false,
    review: false,
    reportProblem: false,
  },
};

describe("M4 round trips (AC: schema round-trips)", () => {
  it("a BuyerOrder parses to itself; an extra field or a staff-only kind of data is refused", () => {
    expect(m4.buyerOrderSchema.parse(buyerOrder)).toEqual(buyerOrder);
    expect(m4.buyerOrderSchema.safeParse({ ...buyerOrder, staffNotes: [] }).success).toBe(false);
    expect(m4.buyerOrderSchema.safeParse({ ...buyerOrder, status: "disputed" }).success).toBe(
      false,
    );
    expect(
      m4.buyerOrderSchema.safeParse({ ...buyerOrder, total: { amountMinor: 1.5, currency: "USD" } })
        .success,
    ).toBe(false);
  });

  it("a SupplierOrder carries the D5 buyer identity; masked payment amounts are null, never 0", () => {
    const o = {
      ...core,
      buyer: {
        company: { id: "BUY-2001", name: "Hudson Home Goods", country: "US" },
        contact: { name: "Emma Clarke", email: "emma@example.test" },
      },
      ...party,
      documents: [],
      actions: {
        accept: false,
        reject: false,
        requestChanges: false,
        startProcessing: false,
        addProgressNote: true,
        uploadDocument: true,
        uploadableKinds: ["pi", "ci"],
        markReady: true,
        createShipment: false,
        remindBuyer: false,
        message: true,
        reportIssue: true,
      },
    };
    expect(m4.supplierOrderSchema.parse(o)).toEqual(o);
    // T5-19: `disputes` and `actions.reportIssue` are part of SORD-02; a malformed case id is refused.
    expect(m4.supplierOrderSchema.safeParse({ ...o, disputes: [{ id: "ORD-1", status: "open" }] }).success).toBe(false);
    expect(m4.supplierOrderSchema.safeParse({ ...o, actions: { ...o.actions, reportIssue: undefined } }).success).toBe(false);
    // T4-35b: SORD-02 carries the document list (WF-050), not only the count.
    const { documents: _documents, ...noDocuments } = o;
    void _documents;
    expect(m4.supplierOrderSchema.safeParse(noDocuments).success).toBe(false);
    expect(m4.orderPaymentSchema.parse(party.payment).amount).toBeNull();
    expect(
      m4.supplierOrderSchema.safeParse({ ...o, buyer: { company: { id: "SUP-1", name: "x" } } })
        .success,
    ).toBe(false);
  });

  it("list pages, shipment and event result", () => {
    const shipment = {
      id: "SHP-7731",
      version: 2,
      orderId: "ORD-24018",
      status: "picked_up",
      method: "sea_fcl",
      delayed: false,
      missingTracking: true,
      createdAt: AT,
      updatedAt: AT,
      events: [
        { id: UUID, status: "picked_up", occurredAt: AT, source: "supplier", recordedAt: AT },
      ],
      documents: [],
      delivery: party.delivery,
      actions: {
        update: true,
        addEvent: true,
        nextStatuses: ["at_origin_port"],
        reportDelay: true,
        uploadDocument: true,
        remindSupplier: false,
        confirmDelivery: false,
        nudge: false,
        nudgeSupplier: false,
        nudgeBuyer: false,
        addNote: false,
        markDelivered: false,
        hold: false,
      },
    };
    const result = { shipment, order: { id: "ORD-24018", status: "shipped", steps: ["shipped"] } };
    expect(m4.shipmentEventResultSchema.parse(result)).toEqual(result);
    const page = {
      items: [
        {
          order: {
            id: "ORD-24011",
            status: "processing",
            buyer: { id: "BUY-2001", companyName: "Hudson" },
          },
          shipment: null,
        },
      ],
      nextCursor: null,
      counts: { to_prepare: 1 },
    };
    expect(m4.supplierShipmentPageSchema.parse(page)).toEqual(page);
    // ASHP-01 (T4-35b): the staff page adds the server-counted Top Exception Causes.
    const adminPage = {
      items: [],
      nextCursor: null,
      counts: { all: 0 },
      exceptionCauses: [{ reason: "customs", count: 2 }],
      onTimePerformance: null,
    };
    expect(m4.adminShipmentPageSchema.parse(adminPage)).toEqual(adminPage);
    // D-31 (B-23, FF_SUPPLIER_METRICS): the WF-070 On-time Performance weeks.
    const weeks = [{ weekStart: "2026-11-16", label: "W47", onTime: 3, delayed: 1 }];
    expect(m4.adminShipmentPageSchema.parse({ ...adminPage, onTimePerformance: weeks }).onTimePerformance).toEqual(weeks);
    expect(
      m4.adminShipmentPageSchema.safeParse({ ...adminPage, onTimePerformance: [{ ...weeks[0], delayed: -1 }] }).success,
    ).toBe(false);
    expect(
      m4.adminShipmentPageSchema.safeParse({ ...adminPage, exceptionCauses: [{ reason: "customs", count: 0 }] })
        .success,
    ).toBe(false);
    expect(
      m4.adminOrderLifecycleSchema.safeParse({
        statusCounts: {},
        disputedCount: 0,
        rules: { autoCancelDays: 6, autoConfirmDays: 7, clearanceDays: 3, editable: false },
      }).success,
    ).toBe(false);
  });
});

describe("M4 request bodies and queries", () => {
  const ok = (s: z.ZodType, v: unknown) =>
    expect(s.safeParse(v).success, JSON.stringify(v)).toBe(true);
  const bad = (s: z.ZodType, v: unknown) =>
    expect(s.safeParse(v).success, JSON.stringify(v)).toBe(false);

  it("direct order request and Draft edit (D6, ADR-005)", () => {
    ok(m4.orderDraftCreateSchema, {
      supplierId: "SUP-1001",
      lines: [{ productId: "PRD-5101", quantity: 500 }],
    });
    bad(m4.orderDraftCreateSchema, { supplierId: "SUP-1001", lines: [] });
    bad(m4.orderDraftCreateSchema, {
      supplierId: "SUP-1001",
      lines: [{ productId: "PRD-5101", quantity: 0 }],
    });
    bad(m4.orderDraftCreateSchema, {
      supplierId: "SUP-1001",
      lines: [{ productId: "PRD-5101", quantity: 1, unitPrice: usd(1) }],
    });
    ok(m4.orderDraftUpdateSchema, {
      version: 1,
      shipToAddressId: null,
      incoterm: "CIF",
      buyerPoNumber: "PO-77",
    });
    bad(m4.orderDraftUpdateSchema, { incoterm: "CIF" });
    bad(m4.orderDraftUpdateSchema, { version: 1, incoterm: "XYZ" });
  });

  it("convert to order: priced lines in minor units (D7)", () => {
    const r = m4.inquiryConvertToOrderSchema.parse({
      currency: "USD",
      lines: [{ name: "Jute tote", quantity: 500, unit: "pcs", unitPrice: usd(120) }],
      paymentTerms: "tt",
    });
    expect(r.lines[0]!.unitPrice.amountMinor).toBe(120n);
    bad(m4.inquiryConvertToOrderSchema, {
      currency: "EUR",
      lines: [{ name: "x", quantity: 1, unit: "pcs", unitPrice: usd(1) }],
    });
  });

  it("confirm delivery, messages, reasons", () => {
    ok(m4.confirmDeliveryRequestSchema, { condition: "good" });
    bad(m4.confirmDeliveryRequestSchema, { condition: "fine" });
    ok(m4.orderMessageCreateSchema, { body: "Booked the vessel.", attachmentUploadIds: [UUID] });
    bad(m4.orderMessageCreateSchema, { body: "hi", attachmentUploadIds: [UUID, UUID] });
    bad(reasonRequestSchema, { reason: "  " });
    ok(reasonRequestSchema, { reason: "Buyer asked to cancel" });
  });

  it("carriers: the tracking link template carries the stored {tracking} placeholder (CTO ruling, CARR-01)", () => {
    const carrier = { id: UUID, code: "msc", name: "MSC", modes: ["sea_fcl"] };
    ok(m4.carrierSchema, { ...carrier, trackingUrlTemplate: "https://track.example.test/{tracking}" });
    ok(m4.carrierSchema, { ...carrier, trackingUrlTemplate: null });
    bad(m4.carrierSchema, { ...carrier, trackingUrlTemplate: "https://track.example.test/{trackingNumber}" });
    const spec = COMPONENTS.Carrier as { properties: Record<string, { pattern?: string; description?: string }> };
    expect(spec.properties.trackingUrlTemplate!.pattern).toBe("\\{tracking\\}");
    expect(spec.properties.trackingUrlTemplate!.description).not.toContain("{trackingNumber}");
  });

  it("shipments: create, update needs a change, mark delivered needs 1–5 evidence files", () => {
    ok(m4.shipmentCreateSchema, {
      method: "sea_fcl",
      pickupDate: "2026-12-10",
      trackingNumber: null,
    });
    bad(m4.shipmentCreateSchema, { method: "rail", pickupDate: "2026-12-10" });
    bad(m4.shipmentCreateSchema, { method: "air", pickupDate: "2026-12-10", trackingNumber: "AB" });
    ok(m4.shipmentUpdateSchema, { version: 2, trackingNumber: "MSKU1234567" });
    bad(m4.shipmentUpdateSchema, { version: 2 });
    ok(m4.markDeliveredRequestSchema, { evidenceUploadIds: [UUID], reason: "POD signed" });
    bad(m4.markDeliveredRequestSchema, { evidenceUploadIds: [], reason: "POD signed" });
    ok(m4.shipmentExceptionUpdateSchema, { status: "resolved" });
    bad(m4.shipmentExceptionUpdateSchema, {});
    ok(m4.shipmentExceptionParamsSchema, { shipmentId: "SHP-7731", exceptionId: "current" });
    bad(m4.shipmentExceptionParamsSchema, { shipmentId: "SHP-7731", exceptionId: "EXC-1" });
  });

  it("list queries: defaults, repeated status keys, admin value range", () => {
    expect(m4.buyerOrdersQuerySchema.parse({ status: "draft" })).toMatchObject({
      status: ["draft"],
      includeLines: false,
      sort: "created_desc",
      limit: 20,
    });
    bad(m4.buyerOrdersQuerySchema, { status: ["draft", "draft"] });
    expect(
      m4.adminOrdersQuerySchema.parse({ valueMinUsd: "1000", signal: ["disputed", "on_hold"] }),
    ).toMatchObject({ valueMinUsd: 1000, sort: "attention" });
    bad(m4.adminOrdersQuerySchema, { valueMinUsd: "-1" });
    expect(m4.supplierShipmentsQuerySchema.parse({}).tab).toBe("to_prepare");
    expect(m4.orderMessagesQuerySchema.parse({})).toEqual(tradePageQuerySchema.parse({}));
  });
});

describe("M4 permission data (scope §7, contract role fixes T4-02/T4-03)", () => {
  const ROLES = Object.keys(ROLE_PERMISSION_KEYS) as RoleCode[];
  const BUYER = ["buyer.owner", "buyer.manager", "buyer.viewer"];
  const SUPPLIER = [
    "supplier.owner",
    "supplier.manager",
    "supplier.sales",
    "supplier.logistics",
    "supplier.finance",
    "supplier.viewer",
  ];
  const STAFF = [
    "staff.super_admin",
    "staff.verification",
    "staff.moderator",
    "staff.operations",
    "staff.finance",
    "staff.disputes",
    "staff.support",
  ];
  const HOLDERS: Record<string, string[]> = {
    "buyer.orders.view": BUYER,
    "buyer.orders.place": ["buyer.owner", "buyer.manager"],
    "buyer.orders.confirm_delivery": ["buyer.owner", "buyer.manager"],
    "buyer.shipments.view": BUYER,
    "supplier.orders.view": SUPPLIER,
    "supplier.orders.decide": ["supplier.owner", "supplier.manager"],
    "supplier.orders.update": ["supplier.owner", "supplier.manager", "supplier.sales"],
    "supplier.inquiries.write": ["supplier.owner", "supplier.manager", "supplier.sales"],
    "supplier.inquiries.view": SUPPLIER.filter((r) => r !== "supplier.finance"),
    "supplier.shipments.view": SUPPLIER,
    "supplier.shipments.write": ["supplier.owner", "supplier.manager", "supplier.logistics"],
    "admin.orders.view": STAFF,
    "admin.orders.intervene": ["staff.super_admin", "staff.operations"],
    "admin.orders.hold": ["staff.super_admin", "staff.operations", "staff.disputes"],
    "admin.shipments.view": [
      "staff.super_admin",
      "staff.operations",
      "staff.finance",
      "staff.disputes",
      "staff.support",
    ],
    "admin.shipments.manage": ["staff.super_admin", "staff.operations"],
    "buyer.reviews.write": ["buyer.owner", "buyer.manager"],
  };

  it.each(Object.entries(HOLDERS))("%s is held by exactly the scope §7 roles", (key, holders) => {
    expect(isPermissionKey(key), key).toBe(true);
    expect(ROLES.filter((r) => roleGrants(r, key as PermissionKey)).sort()).toEqual(
      [...holders].sort(),
    );
  });

  it("every M4 operation names registered keys (or none) and every key it names is pinned above", () => {
    for (const o of M4_OPS) {
      const perm = String(o.op["x-permission"]);
      if (perm.startsWith("none")) {
        expect(["CRON-04", "CRON-05", "CARR-01"], o.id).toContain(o.id);
        continue;
      }
      for (const key of perm.split("|").map((k) => k.trim())) {
        expect(isPermissionKey(key), `${o.id} ${key}`).toBe(true);
        expect(HOLDERS[key], `${o.id} ${key}`).toBeDefined();
      }
    }
  });

  it("the §7 negative cases hold in the data", () => {
    expect(roleGrants("buyer.viewer", "buyer.orders.confirm_delivery")).toBe(false);
    expect(roleGrants("supplier.logistics", "supplier.orders.decide")).toBe(false);
    expect(roleGrants("supplier.sales", "supplier.shipments.write")).toBe(false);
    for (const r of ["staff.verification", "staff.moderator"] as const)
      expect(roleGrants(r, "admin.shipments.view")).toBe(false);
    expect(roleGrants("staff.disputes", "admin.orders.hold")).toBe(true);
    expect(roleGrants("staff.disputes", "admin.orders.intervene")).toBe(false);
  });
});

describe("BR-ORD-27 directOrderShippingOptions (B-40, D-31)", () => {
  it("common incoterms of the listing products; their union when none is shared; every incoterm when none lists any", () => {
    expect(m4.directOrderShippingOptions([["CIF", "FOB"], ["FOB", "EXW", "CIF"]])).toEqual(["FOB", "CIF"]);
    expect(m4.directOrderShippingOptions([["FOB"], [], ["FOB", "DDP"]])).toEqual(["FOB"]);
    expect(m4.directOrderShippingOptions([["EXW"], ["DDP"]])).toEqual(["EXW", "DDP"]);
    expect(m4.directOrderShippingOptions([[], []])).toEqual(["EXW", "FCA", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"]);
    expect(m4.directOrderShippingOptions([])).toHaveLength(10);
  });
});
