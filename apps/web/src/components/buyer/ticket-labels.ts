import type { TicketCategory, TicketStatus } from "./api";

/** components/schemas/TicketCategory in plain language (spec 07 "Create ticket" categories). */
export const TICKET_CATEGORY_LABELS: Record<TicketCategory, string> = {
  account_login: "Account & sign-in",
  verification: "Supplier verification",
  product_listing: "Product listings",
  inquiry_rfq: "Inquiries & RFQs",
  quotation: "Quotations",
  order: "Orders",
  shipment: "Shipping & delivery",
  payment_settlement: "Payments",
  dispute_related: "Disputes",
  technical_issue: "Technical problem",
  feedback: "Feedback",
  other: "Other",
};

/** Requester-facing status hints (WORKFLOWS "Support ticket": Open → Assigned → Pending → Resolved → Closed). */
export const TICKET_STATUS_HINTS: Record<TicketStatus, string> = {
  open: "Waiting for a support agent to pick it up.",
  assigned: "A support agent is working on it.",
  pending: "Support is waiting for your reply.",
  resolved: "Support marked it resolved. Reply if the problem is not fixed.",
  closed: "This ticket is closed.",
};

export const TICKET_STATUS_FILTERS: { value: "" | TicketStatus; label: string }[] = [
  { value: "", label: "All statuses" },
  { value: "open", label: "Open" },
  { value: "assigned", label: "Assigned" },
  { value: "pending", label: "Pending" },
  { value: "resolved", label: "Resolved" },
  { value: "closed", label: "Closed" },
];
