"use client";
// Browser client for the supplier order screens (WF-049 list, WF-050 detail): SORD-01 list, SORD-02 detail, SORD-03
// accept, SORD-04 reject, SORD-05 request changes, SORD-06 start processing, SORD-07 progress note, SORD-08 document,
// SORD-09 mark ready, SORD-10 remind buyer, SORD-11/12 order messages, SORD-13/14 delete / replace an unlocked
// document (FF_ORDER_DOCUMENT_LOCKS), SSHP-02 create shipment, CARR-01 carriers;
// files go through UPL-01/02 (purposes `order_document`, `shipment_document`, `order_message_attachment`). Mirrors docs/api/openapi.yaml;
// the response types are the shared Zod schemas of packages/shared/src/schemas/m4.ts. Same-origin, cookie session.
// Never throws: callers render the loading / error / permission / session-expired states from the result.
import type { z } from "zod";
import type {
  OrderDocumentKind,
  ShipmentCreateInput,
  ShipmentMethod,
  carrierListSchema,
  orderDocumentSchema,
  orderEventSchema,
  orderMessagePageSchema,
  orderMessageResultSchema,
  orderMessageSchema,
  reminderResultSchema,
  shipmentSummarySchema,
  supplierOrderAcceptResultSchema,
  supplierOrderPageSchema,
  supplierOrderSchema,
  supplierOrderSummarySchema,
} from "@tenzen/shared";
import type { UploadContext } from "@tenzen/ui";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import {
  uploadFile,
  type ApiFailure,
  type ApiResult,
  type FieldIssue,
} from "@/components/supplier/api";

export type { ApiFailure, ApiResult };

export type SupplierOrder = z.infer<typeof supplierOrderSchema>;
export type SupplierOrderSummary = z.infer<typeof supplierOrderSummarySchema>;
export type SupplierOrderPage = z.infer<typeof supplierOrderPageSchema>;
export type OrderMessage = z.infer<typeof orderMessageSchema>;
export type OrderMessagePage = z.infer<typeof orderMessagePageSchema>;
export type OrderDocument = z.infer<typeof orderDocumentSchema>;
export type OrderEvent = z.infer<typeof orderEventSchema>;
export type Carrier = z.infer<typeof carrierListSchema>["items"][number];
export type ShipmentSummary = z.infer<typeof shipmentSummarySchema>;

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
    return failure(0);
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

function failure(status: number): ApiFailure {
  return {
    ok: false,
    status,
    code: null,
    reason: null,
    message: null,
    issues: [],
    requestId: null,
    details: {},
  };
}

const enc = encodeURIComponent;
const P = (id: string, tail = "") => `/api/v1/supplier/orders/${enc(id)}${tail}`;
const key = () => crypto.randomUUID();

// ---- SORD-01 / SORD-02 ---------------------------------------------------------------------------------------------

export function listOrders(q: {
  status: readonly string[];
  q: string;
  sort: "created_desc" | "deadline_asc";
  cursor?: string | null;
  limit: number;
}) {
  const sp = new URLSearchParams();
  for (const s of q.status) sp.append("status", s);
  if (q.q) sp.set("q", q.q);
  if (q.sort !== "created_desc") sp.set("sort", q.sort);
  if (q.cursor) sp.set("cursor", q.cursor);
  sp.set("limit", String(q.limit));
  return request<SupplierOrderPage>(`/api/v1/supplier/orders?${sp.toString()}`);
}

export const getOrder = (id: string) => request<SupplierOrder>(P(id));

// ---- Decisions and progress (SORD-03…10) ---------------------------------------------------------------------------

/** SORD-03: Idempotency-Key required; one key per confirm attempt. */
export const acceptOrder = (id: string) =>
  request<z.infer<typeof supplierOrderAcceptResultSchema>>(P(id, "/accept"), {
    body: {},
    idempotencyKey: key(),
  });

export const rejectOrder = (id: string, reason: string) =>
  request<SupplierOrder>(P(id, "/reject"), { body: { reason }, idempotencyKey: key() });

/** SORD-05: an order message of kind `change_request` while FF_ORDER_CHANGE_REQUESTS is off (B-10). */
export const requestChanges = (id: string, message: string) =>
  request<z.infer<typeof orderMessageResultSchema>>(P(id, "/request-changes"), {
    body: { message },
    idempotencyKey: key(),
  });

export const startProcessing = (id: string) =>
  request<SupplierOrder>(P(id, "/start-processing"), { body: {}, idempotencyKey: key() });

export const addProgressNote = (id: string, note: string) =>
  request<unknown>(P(id, "/progress-notes"), { body: { note }, idempotencyKey: key() });

export const addOrderDocument = (
  id: string,
  body: { uploadId: string; kind: OrderDocumentKind; label?: string },
) => request<OrderDocument>(P(id, "/documents"), { body, idempotencyKey: key() });

/** SORD-13 (FF_ORDER_DOCUMENT_LOCKS): deletes a document Operations unlocked; 204. */
export const deleteOrderDocument = (id: string, documentId: string) =>
  request<null>(P(id, `/documents/${enc(documentId)}`), { method: "DELETE" });

/** SORD-14 (FF_ORDER_DOCUMENT_LOCKS): replaces a document Operations unlocked with a new upload. */
export const replaceOrderDocument = (id: string, documentId: string, uploadId: string) =>
  request<OrderDocument>(P(id, `/documents/${enc(documentId)}/replace`), {
    body: { uploadId },
    idempotencyKey: key(),
  });

export const markReady = (id: string) =>
  request<SupplierOrder>(P(id, "/mark-ready"), { body: {}, idempotencyKey: key() });

export const remindBuyer = (id: string) =>
  request<z.infer<typeof reminderResultSchema>>(P(id, "/remind-buyer"), { body: {} });

// ---- Messages (SORD-11 / SORD-12) ----------------------------------------------------------------------------------

export function listOrderMessages(id: string, cursor: string | null = null, limit = 30) {
  const sp = new URLSearchParams({ limit: String(limit) });
  if (cursor) sp.set("cursor", cursor);
  return request<OrderMessagePage>(P(id, `/messages?${sp.toString()}`));
}

/** SORD-12: one key per send attempt (a retry of the same text never posts twice). */
export const postOrderMessage = (
  id: string,
  body: { body: string; attachmentUploadIds: string[] },
  idempotencyKey: string,
) =>
  request<z.infer<typeof orderMessageResultSchema>>(P(id, "/messages"), {
    body,
    idempotencyKey,
  });

// ---- Shipment (SSHP-02, CARR-01) -----------------------------------------------------------------------------------

export const listCarriers = (mode: ShipmentMethod | null) =>
  request<z.infer<typeof carrierListSchema>>(`/api/v1/carriers${mode ? `?mode=${enc(mode)}` : ""}`);

/** SSHP-02: Idempotency-Key required (it creates a shipment); the caller keeps one key per form submission. */
export const createShipment = (id: string, body: ShipmentCreateInput, idempotencyKey: string) =>
  request<ShipmentSummary>(P(id, "/shipments"), { body, idempotencyKey });

// ---- Uploads (UPL-01/02) -------------------------------------------------------------------------------------------

export const uploadOrderDocument = (file: File, ctx: UploadContext, workspaceKey: string | null) =>
  uploadFile(file, "order_document", ctx, workspaceKey);

/** SORD-14 replacing a shipment's document takes a `shipment_document` upload. */
export const uploadShipmentDocument = (
  file: File,
  ctx: UploadContext,
  workspaceKey: string | null,
) => uploadFile(file, "shipment_document", ctx, workspaceKey);

export const uploadOrderMessageFile = (
  file: File,
  ctx: UploadContext,
  workspaceKey: string | null,
) => uploadFile(file, "order_message_attachment", ctx, workspaceKey);
