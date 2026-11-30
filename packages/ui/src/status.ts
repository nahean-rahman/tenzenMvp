/**
 * Status vocabulary for every state machine in spec 08 (labels) and spec 09 (enum keys).
 * UI labels, API enums and badge tones must match those files; this is the single mapping.
 * Tones follow spec 02 §9: neutral (draft/closed), info, action (needs action, orange),
 * warning, success, error. Pure data: no React import so API/test code can use it.
 */
export type StatusTone = "neutral" | "info" | "action" | "warning" | "success" | "error";

export interface StatusDef {
  label: string;
  tone: StatusTone;
}

const s = (label: string, tone: StatusTone): StatusDef => ({ label, tone });

export const STATUS_MAP = {
  order: {
    draft: s("Draft", "neutral"),
    pending_supplier_acceptance: s("Pending Supplier Acceptance", "action"),
    accepted: s("Accepted", "info"),
    processing: s("Processing", "info"),
    ready_for_shipment: s("Ready for Shipment", "info"),
    shipped: s("Shipped", "info"),
    in_transit: s("In Transit", "info"),
    delivered: s("Delivered", "success"),
    payment_cleared: s("Payment Cleared", "success"),
    completed: s("Completed", "success"),
    cancelled: s("Cancelled", "neutral"),
    rejected: s("Rejected", "error"),
    on_hold: s("On Hold", "warning"),
  },
  inquiry: {
    sent: s("Sent", "info"),
    awaiting_supplier: s("Awaiting Supplier", "info"),
    replied: s("Replied", "info"),
    quoted: s("Quoted", "success"),
    closed: s("Closed", "neutral"),
    converted_rfq: s("Converted to RFQ", "neutral"),
    converted_order: s("Converted to Order", "neutral"),
  },
  rfq: {
    draft: s("Draft", "neutral"),
    published: s("Published", "info"),
    quotes_received: s("Quotes Received", "action"),
    shortlisted: s("Shortlisted", "info"),
    awarded: s("Awarded", "success"),
    closed: s("Closed", "neutral"),
    expired: s("Expired", "warning"),
    cancelled: s("Cancelled", "neutral"),
    removed: s("Removed", "error"),
  },
  quotation: {
    draft: s("Draft", "neutral"),
    submitted: s("Submitted", "info"),
    revision_requested: s("Revision Requested", "action"),
    revised: s("Revised", "info"),
    accepted: s("Accepted", "success"),
    rejected: s("Rejected", "error"),
    not_selected: s("Not Selected", "neutral"),
    expired: s("Expired", "warning"),
    withdrawn: s("Withdrawn", "neutral"),
  },
  product: {
    draft: s("Draft", "neutral"),
    pending_review: s("Pending Review", "info"),
    approved: s("Approved", "success"),
    rejected: s("Rejected", "error"),
    changes_requested: s("Changes Requested", "action"),
    archived: s("Archived", "neutral"),
  },
  verification: {
    not_started: s("Not Started", "neutral"),
    submitted: s("Submitted", "info"),
    in_review: s("In Review", "info"),
    info_requested: s("Info Requested", "action"),
    resubmitted: s("Resubmitted", "info"),
    approved: s("Approved", "success"),
    rejected: s("Rejected", "error"),
    escalated: s("Escalated", "warning"),
  },
  document: {
    not_uploaded: s("Not Uploaded", "neutral"),
    pending_review: s("Pending Review", "info"),
    approved: s("Approved", "success"),
    rejected: s("Rejected", "error"),
    info_requested: s("Info Requested", "action"),
    expiring: s("Expiring", "warning"),
    expired: s("Expired", "error"),
  },
  shipment: {
    preparing: s("Preparing", "neutral"),
    ready: s("Ready", "info"),
    booked: s("Booked", "info"),
    picked_up: s("Picked Up", "info"),
    at_origin_port: s("At Origin Port", "info"),
    departed: s("Departed", "info"),
    in_transit: s("In Transit", "info"),
    arrived: s("Arrived", "info"),
    customs_cleared: s("Customs Cleared", "info"),
    out_for_delivery: s("Out for Delivery", "info"),
    delivered: s("Delivered", "success"),
  },
  payment: {
    awaiting: s("Awaiting Payment", "neutral"),
    received: s("Payment Received", "info"),
    pending_clearance: s("Pending Clearance", "info"),
    cleared: s("Cleared", "success"),
    settled: s("Settled", "success"),
    on_hold: s("On Hold", "warning"),
    refunded: s("Refunded", "neutral"),
    partially_refunded: s("Partially Refunded", "warning"),
  },
  settlement: {
    scheduled: s("Scheduled", "neutral"),
    processing: s("Processing", "info"),
    paid: s("Paid", "success"),
    failed: s("Failed", "error"),
  },
  dispute: {
    open: s("Open", "error"),
    investigating: s("Investigating", "info"),
    waiting_info: s("Waiting for Information", "warning"),
    resolved: s("Resolved", "success"),
    closed: s("Closed", "neutral"),
  },
  ticket: {
    open: s("Open", "action"),
    assigned: s("Assigned", "info"),
    pending: s("Pending", "warning"),
    resolved: s("Resolved", "success"),
    closed: s("Closed", "neutral"),
    reopened: s("Reopened", "action"),
  },
} as const satisfies Record<string, Record<string, StatusDef>>;

export type StatusDomain = keyof typeof STATUS_MAP;
export type StatusKey<D extends StatusDomain> = keyof (typeof STATUS_MAP)[D] & string;
export const STATUS_DOMAINS = Object.keys(STATUS_MAP) as StatusDomain[];

/** Display name of each status machine (headings, filters). Acronyms stay upper case: "RFQ", not "Rfq". */
export const STATUS_DOMAIN_LABELS = {
  order: "Order",
  inquiry: "Inquiry",
  rfq: "RFQ",
  quotation: "Quotation",
  product: "Product",
  verification: "Verification",
  document: "Document",
  shipment: "Shipment",
  payment: "Payment",
  settlement: "Settlement",
  dispute: "Dispute",
  ticket: "Ticket",
} as const satisfies Record<StatusDomain, string>;

/** Looks up a status. Unknown values fall back to a neutral badge with the raw value humanised (never throws). */
export function getStatus(domain: StatusDomain, key: string): StatusDef {
  const table = STATUS_MAP[domain] as Record<string, StatusDef>;
  return (
    table[key] ?? {
      label: key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      tone: "neutral",
    }
  );
}

/** Verification level (spec 02 §10 / spec 09 SupplierCompany.verification_level). */
export const VERIFICATION_LEVELS = {
  unverified: { label: "Unverified", tone: "neutral" },
  verified: { label: "Verified", tone: "teal" },
  verified_exporter: { label: "Verified Exporter", tone: "teal" },
  audited: { label: "Audited Factory", tone: "action" },
} as const;
export type VerificationLevel = keyof typeof VERIFICATION_LEVELS;
