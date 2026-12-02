"use client";
// Browser client for the supplier shipping screens (WF-051 dashboard, WF-052 detail; spec 05 §11; D-02 manual
// tracking): SSHP-01 list, SSHP-02 create shipment, SSHP-03 detail, SSHP-04 tracking / field edits (ADR-005 `version`),
// SSHP-05 events ("Mark shipped" = Picked Up, CTO D4), SSHP-06 report delay, SSHP-07 shipment documents, SORD-09 mark
// ready, CARR-01 carriers; uploads go through UPL-01/02 (`shipment_document`, shared helper). Response types are the
// shared contract schemas (docs/api/openapi.yaml). Same-origin, cookie session. Never throws: callers render the
// loading / error / conflict / permission / session-expired states from the result.
import type { z } from "zod";
import type {
  OrderStatus,
  Shipment,
  ShipmentCreateInput,
  ShipmentUpdateInput,
  carrierSchema,
  orderDocumentSchema,
  shipmentEventResultSchema,
  shipmentSummarySchema,
  supplierShipmentPageSchema,
  supplierShipmentRowSchema,
  SUPPLIER_SHIPMENT_TABS,
} from "@tenzen/shared";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import {
  describeFailure,
  uploadFile,
  type ApiFailure,
  type ApiResult,
  type FieldIssue,
} from "@/components/supplier/api";

export type { ApiFailure, ApiResult, FieldIssue, Shipment };
export { describeFailure, uploadFile };

export type SupplierShipmentTab = (typeof SUPPLIER_SHIPMENT_TABS)[number];
export type ShipmentSummary = z.infer<typeof shipmentSummarySchema>;
export type ShipmentRow = z.infer<typeof supplierShipmentRowSchema>;
export type ShipmentPage = z.infer<typeof supplierShipmentPageSchema>;
export type Carrier = z.infer<typeof carrierSchema>;
export type ShipmentEventResult = z.infer<typeof shipmentEventResultSchema>;
export type ShipmentDocument = z.infer<typeof orderDocumentSchema>;

type Json = Record<string, unknown>;

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotent?: boolean } = {},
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
        ...(init.idempotent ? { "idempotency-key": crypto.randomUUID() } : {}),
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

/** SSHP-01 GET /api/v1/supplier/shipments */
export function listShipments(p: {
  tab: SupplierShipmentTab;
  q: string;
  cursor: string | null;
  limit: number;
}) {
  const s = new URLSearchParams({ tab: p.tab, limit: String(p.limit) });
  if (p.q) s.set("q", p.q);
  if (p.cursor) s.set("cursor", p.cursor);
  return request<ShipmentPage>(`/api/v1/supplier/shipments?${s.toString()}`);
}

/** SSHP-03 GET /api/v1/supplier/shipments/{shipmentId} */
export const getShipment = (id: string) =>
  request<Shipment>(`/api/v1/supplier/shipments/${enc(id)}`);

/** CARR-01 GET /api/v1/carriers (active carriers, sorted by name). */
export const listCarriers = () => request<{ items: Carrier[] }>("/api/v1/carriers");

/** SSHP-02 POST /api/v1/supplier/orders/{orderId}/shipments (idempotency key required; created in `ready`, D4). */
export const createShipment = (orderId: string, body: ShipmentCreateInput) =>
  request<Shipment>(`/api/v1/supplier/orders/${enc(orderId)}/shipments`, {
    body,
    idempotent: true,
  });

/** SSHP-04 PATCH /api/v1/supplier/shipments/{shipmentId} (versioned; 409 `stale_version`). */
export const updateShipment = (id: string, body: ShipmentUpdateInput) =>
  request<Shipment>(`/api/v1/supplier/shipments/${enc(id)}`, {
    method: "PATCH",
    body,
    idempotent: true,
  });

/** SSHP-05 POST …/events: one shipment event; the order follows BR-ORD-13. */
export const addShipmentEvent = (
  id: string,
  body: { status: string; occurredAt: string; location?: string; note?: string },
) =>
  request<ShipmentEventResult>(`/api/v1/supplier/shipments/${enc(id)}/events`, {
    body,
    idempotent: true,
  });

/** SSHP-06 POST …/delay (BR-SHP-03 reason + new ETA). */
export const reportShipmentDelay = (
  id: string,
  body: { reason: string; newEta: string; note?: string },
) => request<Shipment>(`/api/v1/supplier/shipments/${enc(id)}/delay`, { body });

/** SSHP-07 POST …/documents (`shipment_document` upload; PDF ≤ 20 MB, BR-FILE-02). */
export const addShipmentDocument = (
  id: string,
  body: { uploadId: string; kind: string; label?: string },
) =>
  request<ShipmentDocument>(`/api/v1/supplier/shipments/${enc(id)}/documents`, {
    body,
    idempotent: true,
  });

/** SORD-09 POST /api/v1/supplier/orders/{orderId}/mark-ready (Processing → Ready for Shipment; no shipment, D4). */
export const markOrderReady = (orderId: string) =>
  request<{ id: string; status: OrderStatus }>(
    `/api/v1/supplier/orders/${enc(orderId)}/mark-ready`,
    { method: "POST", idempotent: true },
  );
