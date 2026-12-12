"use client";
// Browser client for the M4 order and shipment operations screens (spec 06 §9 / §10): WF-068 `/admin/orders`
// (AORD-01), WF-091 `/admin/orders/lifecycle` (AORD-03), WF-069 `/admin/orders/:id` (AORD-02, AORD-04…08, AORD-10,
// AORD-11, AORD-13), WF-070 `/admin/shipments` (ASHP-01, CARR-01) and WF-098 `/admin/shipments/:id` (ASHP-02…05; the
// order hold from there is AORD-06). Mirrors docs/api/openapi.yaml; response types are the strict contract schemas of
// @tenzen/shared (z.infer), request bodies their input types. Same-origin, cookie session. Never throws: callers render
// loading / error / permission / session-expired states from the result.
import type { z } from "zod";
import type {
  adminOrderLifecycleSchema,
  adminOrderPageSchema,
  adminOrderSummarySchema,
  AdminOrder,
  carrierListSchema,
  OrderFlagType,
  OrderSignal,
  OrderStatus,
  orderFlagSchema,
  orderNoteResultSchema,
  reminderResultSchema,
  Shipment,
  shipmentExceptionSchema,
  SHIPMENT_EXCEPTION_SEVERITIES,
  SHIPMENT_EXCEPTION_TYPES,
  shipmentEventResultSchema,
  adminShipmentPageSchema,
  shipmentSummarySchema,
  ADMIN_ORDER_SORTS,
  ADMIN_SHIPMENT_TABS,
} from "@tenzen/shared";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import type { ApiFailure, ApiResult, FieldIssue } from "../common/api";

export type { AdminOrder, ApiFailure, ApiResult, Shipment };
export type AdminOrderSummary = z.infer<typeof adminOrderSummarySchema>;
export type AdminOrderPage = z.infer<typeof adminOrderPageSchema>;
export type AdminOrderLifecycle = z.infer<typeof adminOrderLifecycleSchema>;
export type OrderFlag = z.infer<typeof orderFlagSchema>;
export type ShipmentSummary = z.infer<typeof shipmentSummarySchema>;
export type ShipmentPage = z.infer<typeof adminShipmentPageSchema>;
export type ShipmentEventResult = z.infer<typeof shipmentEventResultSchema>;
export type CarrierList = z.infer<typeof carrierListSchema>;
export type AdminOrderSort = (typeof ADMIN_ORDER_SORTS)[number];
export type AdminShipmentTab = (typeof ADMIN_SHIPMENT_TABS)[number];

type Json = Record<string, unknown>;
type QueryValue = string | number | boolean | null | undefined | readonly string[];

/** Query string with repeatable keys (`status=a&status=b`); empty values are left out. */
export function query(q: Record<string, QueryValue>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) for (const x of v) p.append(k, x);
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

async function request<T>(
  path: string,
  init: { body?: unknown; idempotent?: boolean; method?: "PATCH" } = {},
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
  const reason = typeof details.reason === "string" ? details.reason : null;
  if (
    typeof window !== "undefined" &&
    (res.status === 401 || (res.status === 403 && reason === "session_idle_timeout"))
  ) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return {
    ok: false,
    status: res.status,
    code: err?.code ?? null,
    reason,
    message: err?.message ?? null,
    issues: Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [],
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

const enc = encodeURIComponent;

// ---- Orders (AORD) --------------------------------------------------------------------------------------------------

export interface AdminOrdersQuery {
  status?: readonly OrderStatus[];
  signal?: readonly OrderSignal[];
  flagType?: OrderFlagType;
  disputed?: boolean;
  country?: string;
  supplierId?: string;
  buyerId?: string;
  /** USD minor units (AORD-01). */
  valueMinUsd?: number;
  valueMaxUsd?: number;
  sort?: AdminOrderSort;
  q?: string;
  cursor?: string;
  limit?: number;
}

/** AORD-01 */
export const listOrders = (q: AdminOrdersQuery) =>
  request<AdminOrderPage>(`/api/v1/admin/orders${query({ ...q })}`);
/** AORD-03 */
export const getLifecycle = () => request<AdminOrderLifecycle>("/api/v1/admin/orders/lifecycle");
/** AORD-02 */
export const getOrder = (id: string) => request<AdminOrder>(`/api/v1/admin/orders/${enc(id)}`);

const orderPath = (id: string, action: string) => `/api/v1/admin/orders/${enc(id)}/${action}`;
/** AORD-04 */
export const forceStatus = (id: string, body: { toStatus: OrderStatus; reason: string }) =>
  request<AdminOrder>(orderPath(id, "force-status"), { body, idempotent: true });
/** AORD-05 */
export const extendDeadline = (id: string, body: { newDeadline: string; reason: string }) =>
  request<AdminOrder>(orderPath(id, "extend-deadline"), { body, idempotent: true });
/** AORD-06 */
export const holdOrder = (id: string, body: { reason: string }) =>
  request<AdminOrder>(orderPath(id, "hold"), { body, idempotent: true });
/** AORD-07 */
export const releaseHold = (id: string, body: { reason: string }) =>
  request<AdminOrder>(orderPath(id, "release-hold"), { body, idempotent: true });
/** AORD-08 */
export const cancelOrder = (id: string, body: { reason: string }) =>
  request<AdminOrder>(orderPath(id, "cancel"), { body, idempotent: true });
/** AORD-09 (FF_ORDER_DOCUMENT_LOCKS, BR-ORD-34): unlocks the order's locked documents for one replacement. */
export const unlockDocument = (id: string, body: { documentId: string; reason: string }) =>
  request<AdminOrder>(orderPath(id, "unlock-documents"), { body });
/** AORD-12 (FF_SHIPMENT_REASSIGN, BR-SHP-11): moves a shipment to another order of the same buyer and supplier. */
export const reassignShipment = (
  id: string,
  shipmentId: string,
  body: { targetOrderId: string; reason: string },
) => request<AdminOrder>(orderPath(id, `shipments/${enc(shipmentId)}/reassign`), { body });
/** AORD-10 */
export const addFlag = (id: string, body: { type: OrderFlagType; note: string }) =>
  request<OrderFlag>(orderPath(id, "flags"), { body });
/** AORD-13 */
export const clearFlag = (id: string, flagId: string, body: { note?: string }) =>
  request<OrderFlag>(orderPath(id, `flags/${enc(flagId)}/clear`), { body });
/** AORD-11 */
export const addOrderNote = (id: string, body: { body: string }) =>
  request<z.infer<typeof orderNoteResultSchema>>(orderPath(id, "notes"), { body });

// ---- Shipments (ASHP, CARR) -------------------------------------------------------------------------------------------

export interface AdminShipmentsQuery {
  tab?: AdminShipmentTab;
  supplierId?: string;
  buyerId?: string;
  carrierId?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

/** ASHP-01 */
export const listShipments = (q: AdminShipmentsQuery) =>
  request<ShipmentPage>(`/api/v1/admin/shipments${query({ ...q })}`);
/** ASHP-02 */
export const getShipment = (id: string) => request<Shipment>(`/api/v1/admin/shipments/${enc(id)}`);
/** CARR-01 */
export const listCarriers = () => request<CarrierList>("/api/v1/carriers");

const shipmentPath = (id: string, action: string) => `/api/v1/admin/shipments/${enc(id)}/${action}`;
/** ASHP-03 */
export const nudge = (id: string, body: { target: "supplier" | "buyer"; message?: string }) =>
  request<z.infer<typeof reminderResultSchema>>(shipmentPath(id, "nudge"), { body });
/** ASHP-04 */
export const addShipmentNote = (id: string, body: { body: string }) =>
  request<z.infer<typeof orderNoteResultSchema>>(shipmentPath(id, "notes"), { body });
export type ShipmentException = z.infer<typeof shipmentExceptionSchema>;
/** ASHP-06 (FF_ORDER_EXCEPTION_RULES / FF_SHIPMENT_INCIDENTS): set the Exception flag; with incidents, an EXC- record. */
export const openShipmentException = (
  id: string,
  body: {
    type: (typeof SHIPMENT_EXCEPTION_TYPES)[number];
    note: string;
    impact?: string;
    severity?: (typeof SHIPMENT_EXCEPTION_SEVERITIES)[number];
    evidenceUploadIds?: string[];
  },
) => request<ShipmentException>(shipmentPath(id, "exceptions"), { body, idempotent: true });
/** ASHP-07: update (`note`, incident `impact` / `severity` / `comment`) or resolve; `current` = the flag-only form. */
export const updateShipmentException = (
  id: string,
  exceptionId: string,
  body: {
    note?: string;
    impact?: string;
    severity?: (typeof SHIPMENT_EXCEPTION_SEVERITIES)[number];
    comment?: string;
    status?: "resolved";
    resolutionNote?: string;
  },
) => request<ShipmentException>(shipmentPath(id, `exceptions/${enc(exceptionId)}`), { body, method: "PATCH" });
/** ASHP-05 (evidence required, BR-ORD-15) */
export const markDelivered = (
  id: string,
  body: { evidenceUploadIds: string[]; reason: string; deliveredAt?: string },
) => request<ShipmentEventResult>(shipmentPath(id, "mark-delivered"), { body, idempotent: true });
