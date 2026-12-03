"use client";
// Typed browser client for the buyer order and shipment screens (WF-025, WF-026, WF-095, WF-027 and the D9
// `/buyer/shipments` list; T4-25..T4-27). Mirrors docs/api/openapi.yaml (x-api-id ORD-05..13, BSHP-01..03, UPL-01/02);
// response types are inferred from the shared Zod schemas (@tenzen/shared, schemas/m4.ts), which m4.test.ts keeps equal
// to the contract. Same-origin, cookie session. Never throws: callers render loading / error / conflict / permission /
// session-expired states from the result. The failure shape and copy are the shared portal ones.
import type { z } from "zod";
import type {
  BUYER_SHIPMENT_TABS,
  ConfirmDeliveryInput,
  OrderDraftCreateInput,
  OrderMessageCreateInput,
  OrderStatus,
  buyerOrderPageSchema,
  buyerOrderSchema,
  buyerOrderSummarySchema,
  confirmDeliveryResultSchema,
  orderCreateResultSchema,
  orderDocumentListSchema,
  orderDocumentSchema,
  orderEventSchema,
  orderMessagePageSchema,
  orderMessageResultSchema,
  orderMessageSchema,
  reminderResultSchema,
  reorderResultSchema,
  shipmentPageSchema,
  shipmentSchema,
  shipmentSummarySchema,
} from "@tenzen/shared";
import type { UploadContext } from "@tenzen/ui";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import { uploadFile, type ApiFailure, type ApiResult, type FieldIssue } from "@/components/supplier/api";

export type { ApiFailure, ApiResult, FieldIssue, OrderStatus };
export { describeFailure } from "@/components/supplier/api";

type Json = Record<string, unknown>;

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotencyKey?: string } = {},
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init.idempotencyKey ? { "idempotency-key": init.idempotencyKey } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      code: null,
      reason: null,
      message: null,
      issues: [],
      requestId: null,
      details: {},
    };
  }
  let json: Json | null = null;
  try {
    const text = await res.text();
    json = text ? (JSON.parse(text) as Json) : null;
  } catch {
    json = null;
  }
  if (res.ok) return { ok: true, data: (json ?? null) as T };
  const err = (json?.error ?? null) as {
    code?: string;
    message?: string;
    requestId?: string;
    details?: Json;
  } | null;
  const details = err?.details ?? {};
  if (res.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return {
    ok: false,
    status: res.status,
    code: err?.code ?? null,
    reason: typeof details.reason === "string" ? details.reason : null,
    message: err?.message ?? null,
    issues: Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [],
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

const enc = encodeURIComponent;

// ---- Response types (OpenAPI components, via the shared schemas) ------------------------------------------------

export type BuyerOrder = z.infer<typeof buyerOrderSchema>;
export type BuyerOrderSummary = z.infer<typeof buyerOrderSummarySchema>;
export type BuyerOrderPage = z.infer<typeof buyerOrderPageSchema>;
export type OrderEvent = z.infer<typeof orderEventSchema>;
export type OrderDocument = z.infer<typeof orderDocumentSchema>;
export type OrderDocumentList = z.infer<typeof orderDocumentListSchema>;
export type OrderMessage = z.infer<typeof orderMessageSchema>;
export type OrderMessagePage = z.infer<typeof orderMessagePageSchema>;
export type OrderMessageResult = z.infer<typeof orderMessageResultSchema>;
export type ConfirmDeliveryResult = z.infer<typeof confirmDeliveryResultSchema>;
export type OrderCreateResult = z.infer<typeof orderCreateResultSchema>;
export type ReorderResult = z.infer<typeof reorderResultSchema>;
export type ReminderResult = z.infer<typeof reminderResultSchema>;
export type Shipment = z.infer<typeof shipmentSchema>;
export type ShipmentSummary = z.infer<typeof shipmentSummarySchema>;
export type ShipmentPage = z.infer<typeof shipmentPageSchema>;
export type BuyerShipmentTab = (typeof BUYER_SHIPMENT_TABS)[number];

// ---- ORD-01 -------------------------------------------------------------------------------------------------------

/** ORD-01 "Request order" (CTO D6): adds the lines to the company's Draft for that supplier, creating it if none. */
export const requestOrder = (body: OrderDraftCreateInput, idempotencyKey: string) =>
  request<OrderCreateResult>(`/api/v1/buyer/orders`, { body, idempotencyKey });

// ---- ORD-05 / ORD-06 ----------------------------------------------------------------------------------------------

export interface OrderListQuery {
  status?: OrderStatus | null;
  supplierId?: string | null;
  createdFrom?: string | null;
  createdTo?: string | null;
  disputed?: boolean;
  q?: string;
  /** ORD-05 sort (default `created_desc`); the WF-024 recent activity reads `updated_desc`. */
  sort?: "created_desc" | "updated_desc" | "total_desc";
  cursor?: string | null;
  limit?: number;
}

export function listOrders(q: OrderListQuery = {}) {
  const p = new URLSearchParams({ limit: String(q.limit ?? 20) });
  if (q.sort && q.sort !== "created_desc") p.set("sort", q.sort);
  if (q.status) p.append("status", q.status);
  if (q.supplierId) p.set("supplierId", q.supplierId);
  if (q.createdFrom) p.set("createdFrom", q.createdFrom);
  if (q.createdTo) p.set("createdTo", q.createdTo);
  if (q.disputed) p.set("disputed", "true");
  if (q.q) p.set("q", q.q);
  if (q.cursor) p.set("cursor", q.cursor);
  return request<BuyerOrderPage>(`/api/v1/buyer/orders?${p.toString()}`);
}

export const getOrder = (orderId: string) =>
  request<BuyerOrder>(`/api/v1/buyer/orders/${enc(orderId)}`);

// ---- ORD-07 / ORD-08 / ORD-13 -------------------------------------------------------------------------------------

export const cancelOrder = (orderId: string, reason: string, idempotencyKey: string) =>
  request<BuyerOrder>(`/api/v1/buyer/orders/${enc(orderId)}/cancel`, {
    body: { reason },
    idempotencyKey,
  });

export const confirmDelivery = (orderId: string, body: ConfirmDeliveryInput, idempotencyKey: string) =>
  request<ConfirmDeliveryResult>(`/api/v1/buyer/orders/${enc(orderId)}/confirm-delivery`, {
    body,
    idempotencyKey,
  });

export const reorder = (orderId: string, idempotencyKey: string) =>
  request<ReorderResult>(`/api/v1/buyer/orders/${enc(orderId)}/reorder`, {
    body: {},
    idempotencyKey,
  });

// ---- ORD-09 / ORD-10 (messages), ORD-11 (documents) ---------------------------------------------------------------

export function listOrderMessages(orderId: string, cursor?: string | null) {
  const p = new URLSearchParams({ limit: "50" });
  if (cursor) p.set("cursor", cursor);
  return request<OrderMessagePage>(`/api/v1/buyer/orders/${enc(orderId)}/messages?${p.toString()}`);
}

export const sendOrderMessage = (orderId: string, body: OrderMessageCreateInput, idempotencyKey: string) =>
  request<OrderMessageResult>(`/api/v1/buyer/orders/${enc(orderId)}/messages`, {
    body,
    idempotencyKey,
  });

export const listOrderDocuments = (orderId: string) =>
  request<OrderDocumentList>(`/api/v1/buyer/orders/${enc(orderId)}/documents`);

/** UPL-01 → storage → UPL-02 with purpose `order_message_attachment` (BR-FILE-03: PDF, images, XLSX). */
export const uploadOrderMessageFile = (file: File, ctx: UploadContext, workspaceKey: string | null) =>
  uploadFile(file, "order_message_attachment", ctx, workspaceKey);

/** UPL-01 → storage → UPL-02 with purpose `delivery_photo` (ORD-08 optional photo; images only). */
export const uploadDeliveryPhoto = (file: File, ctx: UploadContext, workspaceKey: string | null) =>
  uploadFile(file, "delivery_photo", ctx, workspaceKey);

// ---- BSHP-01..03 --------------------------------------------------------------------------------------------------

export function listShipments(q: {
  tab?: BuyerShipmentTab;
  q?: string;
  cursor?: string | null;
  limit?: number;
}) {
  const p = new URLSearchParams({ limit: String(q.limit ?? 20) });
  if (q.tab && q.tab !== "all") p.set("tab", q.tab);
  if (q.q) p.set("q", q.q);
  if (q.cursor) p.set("cursor", q.cursor);
  return request<ShipmentPage>(`/api/v1/buyer/shipments?${p.toString()}`);
}

export const getShipment = (shipmentId: string) =>
  request<Shipment>(`/api/v1/buyer/shipments/${enc(shipmentId)}`);

export const remindSupplier = (shipmentId: string) =>
  request<ReminderResult>(`/api/v1/buyer/shipments/${enc(shipmentId)}/remind-supplier`, {
    body: {},
  });
