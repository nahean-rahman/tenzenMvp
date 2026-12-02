// Tab values of the WF-068 order monitor and the WF-070 shipment monitor. Plain module (no "use client") so the server
// pages can validate `?tab=` with them.
export const ORDER_VIEWS = [
  "all",
  "exceptions",
  "awaiting",
  "in_transit",
  "delivered",
  "on_hold",
] as const;
export type OrderView = (typeof ORDER_VIEWS)[number];

/** ASHP-01 `tab` (06 §10). */
export const SHIPMENT_TABS = [
  "all",
  "in_transit",
  "delayed",
  "missing_tracking",
  "delivered",
  "awaiting_confirmation",
] as const;
