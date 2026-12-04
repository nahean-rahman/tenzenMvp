import type { NotificationCategory } from "@tenzen/shared";
import { SUPPLIER_NOTIFICATION_TYPES } from "@tenzen/ui";

/** 05 §13 supplier type filter (WF-055): Verification · Products · Inquiries · RFQs · Orders · Shipments · Payments. */
export const SUPPLIER_TYPES: readonly NotificationCategory[] = SUPPLIER_NOTIFICATION_TYPES;

/**
 * Buyer centre (03 §C, WF-114 page): the buyer-side types of NotificationCategory, i.e. the supplier set without the
 * supplier-only Verification and Products, plus Quotations, Disputes and Support tickets.
 */
export const BUYER_NOTIFICATION_TYPES: readonly NotificationCategory[] = [
  "inquiries",
  "rfqs",
  "quotations",
  "orders",
  "shipments",
  "payments",
  "disputes",
  "tickets",
];
