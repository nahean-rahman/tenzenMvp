// Labels and pure helpers for the supplier shipping screens (WF-051, WF-052; spec 05 §11; CTO D2, D4).
import {
  SUPPLIER_SHIPMENT_TABS,
  orderStatusForShipment,
  type OrderStatus,
  type ShipmentStatus,
} from "@tenzen/shared";
import type { SupplierShipmentTab } from "./api";

export const LIST_PATH = "/supplier/shipments";

/** 05 §11 tabs, in spec order. */
export const SHIPMENT_TABS: readonly { tab: SupplierShipmentTab; label: string }[] = [
  { tab: "to_prepare", label: "To prepare" },
  { tab: "ready", label: "Ready" },
  { tab: "shipped", label: "Shipped" },
  { tab: "in_transit", label: "In transit" },
  { tab: "delayed", label: "Delayed" },
  { tab: "delivered", label: "Delivered" },
];

/** `?tab=` → a valid tab, else the SSHP-01 default (`to_prepare`). */
export function shipmentTab(raw: string | string[] | undefined): SupplierShipmentTab {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v && (SUPPLIER_SHIPMENT_TABS as readonly string[]).includes(v)
    ? (v as SupplierShipmentTab)
    : "to_prepare";
}

/** `?q=` → trimmed search text (≤ 200, the SSHP-01 limit). */
export function searchText(raw: string | string[] | undefined): string {
  return ((Array.isArray(raw) ? raw[0] : raw) ?? "").trim().slice(0, 200);
}

export function listHref(tab: SupplierShipmentTab, q: string): string {
  const p = new URLSearchParams();
  if (tab !== "to_prepare") p.set("tab", tab);
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `${LIST_PATH}?${s}` : LIST_PATH;
}

export const detailHref = (id: string) => `${LIST_PATH}/${encodeURIComponent(id)}`;
export const orderHref = (id: string) => `/supplier/orders/${encodeURIComponent(id)}`;

/**
 * "Mark shipped" records Picked Up (CTO D4, ADR-010): the only shipmentMachine row from `ready` / `booked` into the
 * Shipped group. Offered while the shipment is still at Ready or Booked.
 */
export const MARK_SHIPPED_STATUS = "picked_up" satisfies ShipmentStatus;
export const canMarkShipped = (status: string) => status === "ready" || status === "booked";

/**
 * BR-ORD-13: the order status a shipment event would lead to, or null when the order stays where it is (`booked`, or
 * the order is already there). The server steps through intermediate statuses; the final one is what the person sees.
 */
export function resultingOrderStatus(
  shipmentStatus: string,
  currentOrderStatus: OrderStatus | string | null | undefined,
): OrderStatus | null {
  const next = orderStatusForShipment(shipmentStatus as ShipmentStatus);
  if (!next || next === currentOrderStatus) return null;
  return next;
}

/** Today in UTC as `YYYY-MM-DD` (dates on the shipment are calendar days, the API compares in UTC). */
export const utcToday = (now: number = Date.now()) => new Date(now).toISOString().slice(0, 10);

/** The current UTC time as `HH:MM` (event times are entered in UTC). */
export const utcTime = (now: number = Date.now()) => new Date(now).toISOString().slice(11, 16);

/** A calendar day (`YYYY-MM-DD`) as an instant DateText can format (`24 Nov 2026`). */
export const dayValue = (d: string) => `${d}T00:00:00Z`;

/** English country name for an ISO code (CLDR via Intl.DisplayNames). */
export function countryLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** Carrier picker value: a CARR-01 carrier id, or the free-text option. */
export const OTHER_CARRIER = "other";

/** Tracking number rules of ShipmentCreate / ShipmentUpdate (3–64 characters). */
export function trackingError(v: string): string | undefined {
  const t = v.trim();
  if (!t) return undefined;
  if (t.length < 3) return "Enter at least 3 characters of the tracking number.";
  if (t.length > 64) return "Shorten the tracking number to 64 characters or fewer.";
  return undefined;
}

/**
 * Event times are entered to the minute (UTC). The latest event's own minute counts as "not before it" for the form
 * check, so recording a step in the same minute as the previous one (e.g. Mark shipped right after Create shipment)
 * is allowed.
 */
export function latestMinute(latestAt: string | null | undefined): string | null {
  if (!latestAt) return null;
  const t = Date.parse(latestAt);
  return Number.isNaN(t) ? null : new Date(Math.floor(t / 60_000) * 60_000).toISOString();
}

/**
 * The SSHP-05 `occurredAt` for a form date and time. A time in the current minute is sent as now, and a time inside the
 * latest event's minute as that event's instant, so the event never lands before the latest one (the API's 422 rule)
 * and the timeline keeps its order.
 */
export function eventOccurredAt(
  date: string,
  time: string,
  latestAt: string | null | undefined,
  now: number,
): string {
  const t = Date.parse(`${date}T${time}:00Z`);
  if (t <= now && now - t < 60_000) return new Date(now).toISOString();
  const latest = latestAt ? Date.parse(latestAt) : Number.NaN;
  if (!Number.isNaN(latest) && t < latest && latest - t < 60_000)
    return new Date(latest).toISOString();
  return new Date(t).toISOString();
}
