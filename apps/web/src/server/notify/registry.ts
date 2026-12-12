// Notification template registry for the M2 senders (T2-09): INQ-01 (BR-NOT-01), CRON-09 (BR-DISC-17) and the
// requester ticket replies RTKT-04 (BR-NOT-13); M3 trade senders (T3-09, scope §7): BR-NOT-02..06, BR-NOT-15, BR-INQ-05,
// and the proposed BR-NOT-20 (FF_NOTIFY_TRADE_EVENTS, B-68) / BR-NOT-21 (FF_NOTIFY_INQUIRY_MESSAGES, B-78) notices,
// which services/trade-notify.ts sends only while their flag is on. M4 order and shipment senders (T4-11, scope §8):
// BR-NOT-06/07/08/14/15, BR-ORD-17, BR-SHP-05/08 and the proposed BR-NOT-19 (FF_NOTIFY_EXTRA), BR-NOT-23
// (FF_NOTIFY_ORDER_EVENTS) and BR-ORD-36 (FF_DELIVERY_CONDITION_ALERTS), gated in trade-notify.ts. Order and shipment
// notices deep-link to the order and shipment pages of the recipient's workspace (BR-GEN-15). The M3 `order.created_*`
// notices link to the order pages (ADR-008 item 4.7, CTO D11; unconditional since the M4 orders release switch was
// removed in T5-00, M5 D1). Each notification `type` names the NPREF event key whose in-app and
// email switches it obeys (BR-NOT-17, NotificationEventKey in the OpenAPI contract), its NTF category and workspace,
// and a renderer for title, body and deep link. Text is plain English (BR-GEN-16) and dates are never rendered here.
// Titles (also the email subject) carry fixed text and public IDs only (security review M2 L-2): text a user typed
// (company names, ticket subjects, saved-search names, product names) goes in the body only, as a labelled, quoted
// line built by `quotedUserText` (control and format characters stripped, length capped), so nobody can put their own
// words in a Tenzen.shop-branded subject line.
//
// `dispatchNotification` writes the in-app rows in the caller's transaction (so they commit with the state change) and
// returns the emails to send after commit with `flushNotificationEmails` (email adapter: outbox on dev/test, sandbox
// redirect on staging, BR-NOT-18). A failed send never undoes the change.
import type { DbOrTx } from "@tenzen/db";
import type {
  DisputeStatus,
  NotificationCategory,
  OrderStatus,
  ShipmentDelayReason,
  ShipmentStatus,
  TicketStatus,
  WorkspaceKind,
} from "@tenzen/shared";
import { primaryBaseUrl } from "../base-url";
import { notificationEmail, sendEmails } from "../email";

/** components/schemas/NotificationEventKey values the senders map to (BR-NOT-17 matrix rows, NPREF-01). */
export type NotificationEventKey =
  | "inquiry.received"
  | "inquiry.replied"
  | "rfq.matching"
  | "quotation.received"
  | "quotation.decision"
  | "order.status"
  | "order.rejected"
  | "order.delivery_confirmed"
  | "shipment.status"
  | "shipment.delay"
  | "payment.status"
  | "dispute.status"
  | "saved_search.alert"
  | "ticket.status"
  | "product.moderation"
  | "verification.status"
  | "system.alert";

interface Rendered {
  title: string;
  body: string | null;
  /** In-app deep link (path), also the email "Open" link. */
  link: string;
}

interface TemplateDef<P> {
  event: NotificationEventKey;
  category: NotificationCategory;
  workspace: WorkspaceKind;
  render: (p: P) => Rendered;
}

export interface InquiryReceivedParams {
  inquiryPublicId: string;
  buyerCompanyName: string;
  productName: string | null;
}
export interface SavedSearchMatchesParams {
  savedSearchId: string;
  searchName: string;
  newMatches: number;
  /** The run hit ALERT_MAX_MATCHES_PER_RUN, so there may be more: shown as "240+" (reviewer R-8). */
  capped?: boolean;
}
export interface TicketReplyParams {
  ticketPublicId: string;
  subject: string;
  /** Who should open it: the assigned agent / Support queue (support console). */
  audience: "support";
}

/** Where a quotation lives for the buyer: its RFQ or its inquiry (buyer pages are per source until M4, CTO D2). */
export type QuotationSource = { kind: "rfq"; publicId: string } | { kind: "inquiry"; publicId: string };
/** Buyer page of a quotation's source: `/buyer/rfqs/:rfqId` or `/buyer/inquiries/:inquiryId` (ADR-008 item 4.7). */
export const buyerSourceLink = (s: QuotationSource) =>
  s.kind === "rfq" ? `/buyer/rfqs/${s.publicId}` : `/buyer/inquiries/${s.publicId}`;
const sourceLabel = (s: QuotationSource) => s.publicId;

export interface InquiryPartyParams {
  inquiryPublicId: string;
  /** The other party's company name (user-typed: body only). */
  companyName: string;
}
export interface RfqNoticeParams {
  rfqPublicId: string;
  /** RFQ title (user-typed: body only). */
  rfqTitle: string;
}
export interface RfqMatchingParams extends RfqNoticeParams {
  /** `invited` visibility: the supplier was invited by name (BR-RFQ-03). */
  invited: boolean;
}
export interface QuotationBuyerParams {
  quotationPublicId: string;
  /** Revision number; > 1 renders as "revised" (BR-NOT-04 "received / revised"). */
  version: number;
  supplierName: string;
  source: QuotationSource;
}
export interface QuotationSupplierParams {
  quotationPublicId: string;
  source: QuotationSource;
  /**
   * Inquiry quotations only (the inquiry buyer is known to the supplier). BR-RFQ-13 / SQT-03 contract: an RFQ
   * quotation never names the buyer to the supplier (security review M3 M-1), so it is null there and never rendered.
   */
  buyerCompanyName: string | null;
  /** Buyer's note or reason (user-typed: body only). */
  note?: string | null;
}
export interface QuotationWithdrawnParams {
  quotationPublicId: string;
  supplierName: string;
  reason: string;
  source: QuotationSource;
}
export interface QuotationExpiredParams {
  quotationPublicId: string;
  source: QuotationSource;
}
/** B-70 (FF_TRADE_HOLD): held content closed by staff; the sender is told why (reason is staff-typed: body only). */
export interface TradeHeldClosedParams {
  inquiryPublicId?: string;
  rfqPublicId?: string | undefined;
  /** A message of the B-71 quotation thread (BR-RFQ-18): its quotation. */
  quotationPublicId?: string;
  /** What was closed: the inquiry, the RFQ or one message of the inquiry or quotation thread. */
  what: "inquiry" | "rfq" | "message";
  reason: string;
}
/** B-75 (FF_TRADE_ESCALATION): a trade case escalated to Super Admins (WF-067 detail link). */
export interface TradeEscalatedParams {
  entityType: "inquiry" | "rfq" | "quotation";
  entityPublicId: string;
  reason: string;
}
const TRADE_ADMIN_PATH = { inquiry: "inquiries", rfq: "rfqs", quotation: "quotations" } as const;
const heldClosedTitle = (p: TradeHeldClosedParams) =>
  p.what === "inquiry"
    ? `Inquiry ${p.inquiryPublicId} was closed after review`
    : p.what === "rfq"
      ? `RFQ ${p.rfqPublicId} was removed after review`
      : `Your message on ${p.inquiryPublicId ?? p.quotationPublicId} was not delivered`;

export interface OrderCreatedParams {
  orderPublicId: string;
  quotationPublicId: string;
  source: QuotationSource;
  /**
   * Other party's company name (user-typed: body only). For the supplier notice of an RFQ quotation it is null and
   * never rendered (BR-RFQ-13, security review M3 M-1).
   */
  companyName: string | null;
}

// ---- M4 orders and shipments (scope §8) ----------------------------------------------------------------------------
/** Display labels of the order statuses (CLAUDE.md names). */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  draft: "Draft",
  pending_supplier_acceptance: "Pending Supplier Acceptance",
  accepted: "Accepted",
  processing: "Processing",
  ready_for_shipment: "Ready for Shipment",
  shipped: "Shipped",
  in_transit: "In Transit",
  delivered: "Delivered",
  payment_cleared: "Payment Cleared",
  completed: "Completed",
  cancelled: "Cancelled",
  rejected: "Rejected",
  on_hold: "On Hold",
};
/** Display labels of the shipment statuses (spec 08 §H). */
export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  preparing: "Preparing",
  ready: "Ready",
  booked: "Booked",
  picked_up: "Picked Up",
  at_origin_port: "At Origin Port",
  departed: "Departed",
  in_transit: "In Transit",
  arrived: "Arrived",
  customs_cleared: "Customs Cleared",
  out_for_delivery: "Out for Delivery",
  delivered: "Delivered",
};
/** BR-SHP-03 delay reasons. */
export const DELAY_REASON_LABELS: Record<ShipmentDelayReason, string> = {
  port_congestion: "Port congestion",
  vessel_delay: "Vessel delay",
  customs: "Customs",
  weather: "Weather",
  production_delay: "Production delay",
  other: "Other",
};

/** Order page of each workspace (BR-GEN-15). */
export const orderLink = (workspace: "buyer" | "supplier" | "admin", orderPublicId: string) =>
  `/${workspace}/orders/${orderPublicId}`;
/** Shipment page of each workspace (BR-GEN-15). */
export const shipmentLink = (workspace: "buyer" | "supplier" | "admin", shipmentPublicId: string) =>
  `/${workspace}/shipments/${shipmentPublicId}`;

export interface OrderNoticeParams {
  orderPublicId: string;
  /**
   * The other party's company name (user-typed: body only). On order surfaces the supplier learns the buyer company
   * from order creation (CTO D5), so supplier notices may name it.
   */
  companyName?: string | null;
  /** Reason or note typed by a user or staff member (body only). */
  reason?: string | null;
}
export interface OrderDraftParams extends OrderNoticeParams {
  inquiryPublicId: string;
}
export interface OrderDraftEndedParams extends OrderDraftParams {
  ended: "deleted" | "cancelled";
}
export interface OrderStatusParams extends OrderNoticeParams {
  status: OrderStatus;
  /** Hold, release, force status, deadline extension: the staff reason stays staff-only (security M4 L-1). */
  byOperations?: boolean;
}

/** BR-NOT-23 body: the party's own reason (buyer cancel, Ops cancel), or a neutral line for an Operations change. */
const orderStatusBody = (p: OrderStatusParams): string | null =>
  p.byOperations ? "Tenzen Operations updated this order. Open it to see the current status." : labelledLines([["Reason", p.reason]]);
export interface ShipmentNoticeParams {
  shipmentPublicId: string;
  orderPublicId: string;
  status: ShipmentStatus;
}
export interface ShipmentDelayParams {
  shipmentPublicId: string;
  orderPublicId: string;
  reason: ShipmentDelayReason;
  /** Free-text detail (user-typed: body only). */
  note?: string | null;
}
export interface JobFailedParams {
  job: string;
}

// ---- M5 money, disputes, support (scope §8; ADR-011 item 7) ----------------------------------------------------------
/** Display labels of the dispute statuses (CLAUDE.md names). */
export const DISPUTE_STATUS_LABELS: Record<DisputeStatus, string> = {
  open: "Open",
  investigating: "Investigating",
  waiting_info: "Waiting for Information",
  resolved: "Resolved",
  closed: "Closed",
};
/** Display labels of the ticket statuses (CLAUDE.md names). */
export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  open: "Open",
  assigned: "Assigned",
  pending: "Pending",
  resolved: "Resolved",
  closed: "Closed",
};
/**
 * Party dispute page (CTO D7: intake and case view share `/<side>/orders/:id/dispute`; `?case=` opens the case, T5-19)
 * and the admin case.
 */
export const disputeLink = (workspace: "buyer" | "supplier" | "admin", d: { orderPublicId: string; disputePublicId: string }) =>
  workspace === "admin"
    ? `/admin/disputes/${d.disputePublicId}`
    : `/${workspace}/orders/${d.orderPublicId}/dispute?case=${d.disputePublicId}`;
/** Requester ticket page (`/buyer/support/:id`, `/supplier/support/:id`) and the support console ticket. */
export const ticketLink = (workspace: "buyer" | "supplier" | "support", ticketPublicId: string) =>
  workspace === "support" ? `/support/tickets/${ticketPublicId}` : `/${workspace}/support/${ticketPublicId}`;

/** BR-NOT-09: Finance cleared the order's payment tracking record (PAY-05). */
export interface PaymentClearedParams {
  orderPublicId: string;
}
/** BR-NOT-09 / BR-FIN-06: a settlement was paid (STL-05). Amounts are never rendered (BR-FIN-11 masking). */
export interface SettlementPaidParams {
  settlementPublicId: string;
  /** Payout bank reference (staff-typed: body only). */
  reference: string | null;
}
/** The buyer notice of a paid settlement names the buyer's order only (no reference, no amounts). */
export interface SettlementBuyerParams {
  orderPublicId: string;
}
/** BR-NOT-14: a settlement was marked failed (STL-06) → Super Admin. */
export interface SettlementFailedParams {
  settlementPublicId: string;
  /** Staff-typed reason (body only). */
  reason: string;
}
/** PAY-08: a refund was recorded on the order's payment (party notice; amount not rendered). */
export interface RefundRecordedParams {
  orderPublicId: string;
  disputePublicId: string;
  partial: boolean;
}
/** BR-NOT-12 (CTO D7): dispute opened / updated / resolved. */
export interface DisputeNoticeParams {
  disputePublicId: string;
  orderPublicId: string;
  status: DisputeStatus;
  /** What changed for "updated": a status change, an information request (to whom), a message or evidence. */
  change?: "status" | "info_requested" | "message" | "evidence" | null;
  /** Information request: the party asked (BR-DSP-08). */
  infoRequestedFrom?: "buyer" | "supplier" | null;
}
/** B-96 (FF_ESCALATION_ROUTING, proposed): a dispute or ticket escalation → target role / Super Admins. */
export interface EscalationNoticeParams {
  kind: "dispute" | "ticket";
  publicId: string;
  /** Staff-typed reason (body only). */
  reason: string;
  /** Target team of a ticket escalation (BR-TKT-07). */
  targetTeam?: string | null;
}
/** BR-NOT-13: a ticket reply or status change → the requester (in their workspace) or the assignee (support). */
export interface TicketNoticeParams {
  ticketPublicId: string;
  /** Ticket subject (user-typed: body only). */
  subject: string;
  status: TicketStatus;
  /** `reply`: a non-internal staff reply; `status`: a status change; `assigned`: assigned to the recipient. */
  change: "reply" | "status" | "assigned";
}
/** D-10 (FF_SLA_ESCALATION_RULES) SLA rule alert → the roles a WF-081 rule names. */
export interface SlaAlertParams {
  ticketPublicId: string;
  /** `at_risk` or `breached` (BR-TKT-03), or the rule's open-for-hours trigger. */
  kind: "at_risk" | "breached" | "open_for_hours";
  /** WF-081 rule name (staff-typed: body only). */
  ruleName: string;
}
/** BR-FIN-22 (proposed, B-58, FF_BANK_CHANGE_ALERTS): the supplier's payout bank details changed. */
export interface BankChangedParams {
  /** New account: last four digits only (BR-FIN-14). */
  bankLast4: string | null;
  /** Replaced account: last four digits only (BR-FIN-22 names the old and the new account). */
  previousLast4: string | null;
}
/** B-96 (FF_ESCALATION_ROUTING, proposed): TKT-16 closed an escalation → the ticket's assignee. */
export interface EscalationClosedParams {
  ticketPublicId: string;
  /** Ticket subject (user-typed: body only). */
  subject: string;
  targetTeam: string;
  /** Staff-typed close note (body only). */
  note: string;
}

const disputeChangeLine = (p: DisputeNoticeParams): string | null => {
  switch (p.change) {
    case "info_requested":
      return `Tenzen asked the ${p.infoRequestedFrom ?? "parties"} for more information.`;
    case "message":
      return "There is a new message on the case.";
    case "evidence":
      return "New evidence was added to the case.";
    default:
      return null;
  }
};

const statusLine = (s: OrderStatus) => `Status: ${ORDER_STATUS_LABELS[s]}`;
const joinBody = (...parts: (string | null | undefined)[]): string | null => {
  const out = parts.filter((p): p is string => !!p);
  return out.length ? out.join("\n") : null;
};

/** Longest user-typed value quoted in a notification body (security review M2 L-2). */
export const QUOTED_TEXT_MAX = 80;

/**
 * A user-typed value for a notification body: control (\p{Cc}) and format (\p{Cf}, e.g. bidi overrides) characters
 * removed, whitespace collapsed, capped at QUOTED_TEXT_MAX characters (with an ellipsis), in typographic quotes.
 */
export function quotedUserText(value: string, max = QUOTED_TEXT_MAX): string {
  const clean = value
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...clean];
  const capped = chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : clean;
  return `“${capped}”`;
}

/** `Label: “value”` lines for a notification body; null when there is nothing to show. */
/** BR-RFQ-13 (security review M3 M-1): the buyer's company is named to a supplier only on inquiry quotations. */
const buyerNameForSupplier = (source: QuotationSource, name: string | null): string | null =>
  source.kind === "inquiry" ? name : null;

function labelledLines(lines: readonly [label: string, value: string | null | undefined][]): string | null {
  const out = lines.filter(([, v]) => v && v.trim()).map(([label, v]) => `${label}: ${quotedUserText(v!)}`);
  return out.length ? out.join("\n") : null;
}

/** Registry: notification `type` → event key, category, workspace and template. */
export const NOTIFICATION_TEMPLATES = {
  // BR-NOT-01: new inquiry → supplier members holding supplier.inquiries.view (INQ-01). The link opens the supplier
  // inquiry thread M3 builds (WF-045, `/supplier/inquiries/:id` by public ID).
  "inquiry.received": {
    event: "inquiry.received",
    category: "inquiries",
    workspace: "supplier",
    render: (p: InquiryReceivedParams) => ({
      title: `New inquiry ${p.inquiryPublicId}`,
      body: labelledLines([
        ["From", p.buyerCompanyName],
        ["Product", p.productName],
      ]),
      link: `/supplier/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<InquiryReceivedParams>,
  // BR-DISC-17 (proposed, FF_SAVED_SEARCHES): daily alert for a saved search with new public matches (CRON-09).
  "saved_search.new_matches": {
    event: "saved_search.alert",
    category: "products",
    workspace: "buyer",
    render: (p: SavedSearchMatchesParams) => ({
      title: `${p.newMatches}${p.capped ? "+" : ""} new ${p.newMatches === 1 && !p.capped ? "product matches" : "products match"} your saved search`,
      body: labelledLines([["Saved search", p.searchName]]),
      link: `/buyer/saved?tab=searches&search=${encodeURIComponent(p.savedSearchId)}`,
    }),
  } satisfies TemplateDef<SavedSearchMatchesParams>,
  // BR-NOT-13: requester replied on a ticket → assignee (if any) and Support (RTKT-04).
  "ticket.requester_replied": {
    event: "ticket.status",
    category: "tickets",
    workspace: "support",
    render: (p: TicketReplyParams) => ({
      title: `New reply on ${p.ticketPublicId}`,
      body: labelledLines([["Subject", p.subject]]),
      link: `/${p.audience}/tickets/${p.ticketPublicId}`,
    }),
  } satisfies TemplateDef<TicketReplyParams>,
  // ---- M3 trade (scope §7) -------------------------------------------------------------------------------------
  // BR-NOT-02: supplier reply on an inquiry (SINQ-04) → buyer members with buyer.inquiries.view.
  "inquiry.replied": {
    event: "inquiry.replied",
    category: "inquiries",
    workspace: "buyer",
    render: (p: InquiryPartyParams) => ({
      title: `New reply on ${p.inquiryPublicId}`,
      body: labelledLines([["From", p.companyName]]),
      link: `/buyer/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<InquiryPartyParams>,
  // BR-INQ-05: buyer "Request quotation" in the thread (INQ-07) → supplier members with supplier.inquiries.view.
  "inquiry.quotation_requested": {
    event: "inquiry.received",
    category: "inquiries",
    workspace: "supplier",
    render: (p: InquiryPartyParams) => ({
      title: `Quotation requested on ${p.inquiryPublicId}`,
      body: labelledLines([["From", p.companyName]]),
      link: `/supplier/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<InquiryPartyParams>,
  // BR-NOT-21 (proposed, B-78; FF_NOTIFY_INQUIRY_MESSAGES): buyer follow-up message (INQ-05) → supplier members.
  "inquiry.buyer_message": {
    event: "inquiry.received",
    category: "inquiries",
    workspace: "supplier",
    render: (p: InquiryPartyParams) => ({
      title: `New message on ${p.inquiryPublicId}`,
      body: labelledLines([["From", p.companyName]]),
      link: `/supplier/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<InquiryPartyParams>,
  // BR-NOT-03 / BR-RFQ-02: RFQ published (RFQ-03) → eligible or invited supplier members with supplier.rfqs.view.
  "rfq.matching": {
    event: "rfq.matching",
    category: "rfqs",
    workspace: "supplier",
    render: (p: RfqMatchingParams) => ({
      title: p.invited ? `You're invited to quote on ${p.rfqPublicId}` : `New RFQ ${p.rfqPublicId} matches your categories`,
      body: labelledLines([["RFQ", p.rfqTitle]]),
      link: `/supplier/rfqs/${p.rfqPublicId}`,
    }),
  } satisfies TemplateDef<RfqMatchingParams>,
  // BR-NOT-04: quotation submitted or revised (SQT-05/07) → buyer members with buyer.quotations.view.
  "quotation.received": {
    event: "quotation.received",
    category: "quotations",
    workspace: "buyer",
    render: (p: QuotationBuyerParams) => ({
      title:
        p.version > 1
          ? `Quotation ${p.quotationPublicId} revised (version ${p.version}) on ${sourceLabel(p.source)}`
          : `New quotation ${p.quotationPublicId} on ${sourceLabel(p.source)}`,
      body: labelledLines([["From", p.supplierName]]),
      link: buyerSourceLink(p.source),
    }),
  } satisfies TemplateDef<QuotationBuyerParams>,
  // BR-NOT-05: revision requested / accepted / rejected (BQT-04/05/06) → quoting supplier members with
  // supplier.quotations.view.
  "quotation.revision_requested": {
    event: "quotation.decision",
    category: "quotations",
    workspace: "supplier",
    render: (p: QuotationSupplierParams) => ({
      title: `Revision requested on ${p.quotationPublicId}`,
      body: labelledLines([
        ["Buyer", buyerNameForSupplier(p.source, p.buyerCompanyName)],
        ["Note", p.note],
      ]),
      link: `/supplier/quotations/${p.quotationPublicId}`,
    }),
  } satisfies TemplateDef<QuotationSupplierParams>,
  "quotation.accepted": {
    event: "quotation.decision",
    category: "quotations",
    workspace: "supplier",
    render: (p: QuotationSupplierParams) => ({
      title: `Quotation ${p.quotationPublicId} accepted`,
      body: labelledLines([["Buyer", buyerNameForSupplier(p.source, p.buyerCompanyName)]]),
      link: `/supplier/quotations/${p.quotationPublicId}`,
    }),
  } satisfies TemplateDef<QuotationSupplierParams>,
  "quotation.rejected": {
    event: "quotation.decision",
    category: "quotations",
    workspace: "supplier",
    render: (p: QuotationSupplierParams) => ({
      title: `Quotation ${p.quotationPublicId} rejected`,
      body: labelledLines([
        ["Buyer", buyerNameForSupplier(p.source, p.buyerCompanyName)],
        ["Reason", p.note],
      ]),
      link: `/supplier/quotations/${p.quotationPublicId}`,
    }),
  } satisfies TemplateDef<QuotationSupplierParams>,
  // BR-NOT-06: order created on accept (BQT-06) → buyer and supplier members. Both link to the order page of the
  // recipient's workspace (ADR-008 item 4.7, CTO D11).
  "order.created_buyer": {
    event: "order.status",
    category: "orders",
    workspace: "buyer",
    render: (p: OrderCreatedParams) => ({
      title: `Order ${p.orderPublicId} created from ${p.quotationPublicId}`,
      body: [labelledLines([["Supplier", p.companyName]]), "Status: Pending Supplier Acceptance"].filter(Boolean).join("\n"),
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderCreatedParams>,
  "order.created_supplier": {
    event: "order.status",
    category: "orders",
    workspace: "supplier",
    render: (p: OrderCreatedParams) => ({
      title: `New order ${p.orderPublicId} from ${p.quotationPublicId}`,
      body: [labelledLines([["Buyer", buyerNameForSupplier(p.source, p.companyName)]]), "Status: Pending Supplier Acceptance"].filter(Boolean).join("\n"),
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderCreatedParams>,
  // BR-NOT-15: RFQ expired (CRON-03) → buyer members (event `quotation.decision`) and every supplier with a non-draft
  // quotation on it (event `rfq.matching`), as the CRON-03 contract and scope §7 list them. `quotation.decision` has no
  // buyer preference switch, so buyers always get this notice on both channels until B-80 is ruled on.
  "rfq.expired_buyer": {
    // B-80 (approved D-31): the buyer's switch "Quotations and RFQ deadlines" (buyer key quotation.received).
    event: "quotation.received",
    category: "rfqs",
    workspace: "buyer",
    render: (p: RfqNoticeParams) => ({
      title: `RFQ ${p.rfqPublicId} expired`,
      body: labelledLines([["RFQ", p.rfqTitle]]),
      link: `/buyer/rfqs/${p.rfqPublicId}`,
    }),
  } satisfies TemplateDef<RfqNoticeParams>,
  "rfq.expired_supplier": {
    event: "rfq.matching",
    category: "rfqs",
    workspace: "supplier",
    render: (p: RfqNoticeParams) => ({
      title: `RFQ ${p.rfqPublicId} expired`,
      body: labelledLines([["RFQ", p.rfqTitle]]),
      link: `/supplier/rfqs/${p.rfqPublicId}`,
    }),
  } satisfies TemplateDef<RfqNoticeParams>,
  // BR-NOT-20 (proposed, B-68; FF_NOTIFY_TRADE_EVENTS): trade side-effect notices outside 08 §L, under B-68's keys.
  "quotation.not_selected": {
    event: "quotation.decision",
    category: "quotations",
    workspace: "supplier",
    render: (p: QuotationExpiredParams) => ({
      title: `Quotation ${p.quotationPublicId} not selected`,
      body: null,
      link: `/supplier/quotations/${p.quotationPublicId}`,
    }),
  } satisfies TemplateDef<QuotationExpiredParams>,
  "quotation.withdrawn": {
    event: "quotation.received",
    category: "quotations",
    workspace: "buyer",
    render: (p: QuotationWithdrawnParams) => ({
      title: `Quotation ${p.quotationPublicId} withdrawn`,
      body: labelledLines([
        ["Supplier", p.supplierName],
        ["Reason", p.reason],
      ]),
      link: buyerSourceLink(p.source),
    }),
  } satisfies TemplateDef<QuotationWithdrawnParams>,
  "quotation.expired_buyer": {
    event: "quotation.received",
    category: "quotations",
    workspace: "buyer",
    render: (p: QuotationExpiredParams) => ({
      title: `Quotation ${p.quotationPublicId} expired`,
      body: null,
      link: buyerSourceLink(p.source),
    }),
  } satisfies TemplateDef<QuotationExpiredParams>,
  "quotation.expired_supplier": {
    event: "quotation.decision",
    category: "quotations",
    workspace: "supplier",
    render: (p: QuotationExpiredParams) => ({
      title: `Quotation ${p.quotationPublicId} expired`,
      body: null,
      link: `/supplier/quotations/${p.quotationPublicId}`,
    }),
  } satisfies TemplateDef<QuotationExpiredParams>,
  "inquiry.closed_buyer": {
    event: "inquiry.replied",
    category: "inquiries",
    workspace: "buyer",
    render: (p: InquiryPartyParams) => ({
      title: `Inquiry ${p.inquiryPublicId} closed`,
      body: labelledLines([["Closed by", p.companyName]]),
      link: `/buyer/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<InquiryPartyParams>,
  "inquiry.closed_supplier": {
    event: "inquiry.received",
    category: "inquiries",
    workspace: "supplier",
    render: (p: InquiryPartyParams) => ({
      title: `Inquiry ${p.inquiryPublicId} closed`,
      body: labelledLines([["Closed by", p.companyName]]),
      link: `/supplier/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<InquiryPartyParams>,
  "rfq.cancelled": {
    event: "rfq.matching",
    category: "rfqs",
    workspace: "supplier",
    render: (p: RfqNoticeParams) => ({
      title: `RFQ ${p.rfqPublicId} cancelled`,
      body: labelledLines([["RFQ", p.rfqTitle]]),
      link: `/supplier/rfqs/${p.rfqPublicId}`,
    }),
  } satisfies TemplateDef<RfqNoticeParams>,
  // ---- Trade monitoring (WF-067) --------------------------------------------------------------------------------
  // B-70 (BR-ADM-16 proposed, FF_TRADE_HOLD): ATRD-14 Close tells the sender (in-app) why the held item was closed.
  "inquiry.held_closed_buyer": {
    event: "inquiry.replied",
    category: "inquiries",
    workspace: "buyer",
    render: (p: TradeHeldClosedParams) => ({
      title: heldClosedTitle(p),
      body: labelledLines([["Reason", p.reason]]),
      link: `/buyer/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<TradeHeldClosedParams>,
  "inquiry.held_closed_supplier": {
    event: "inquiry.received",
    category: "inquiries",
    workspace: "supplier",
    render: (p: TradeHeldClosedParams) => ({
      title: heldClosedTitle(p),
      body: labelledLines([["Reason", p.reason]]),
      link: `/supplier/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<TradeHeldClosedParams>,
  "rfq.held_closed": {
    event: "quotation.received",
    category: "rfqs",
    workspace: "buyer",
    render: (p: TradeHeldClosedParams) => ({
      title: heldClosedTitle(p),
      body: labelledLines([["Reason", p.reason]]),
      link: `/buyer/rfqs/${p.rfqPublicId}`,
    }),
  } satisfies TemplateDef<TradeHeldClosedParams>,
  // B-70 edge (d) with B-71 (FF_TRADE_HOLD + FF_RFQ_MESSAGES): ATRD-14 Close of a held quotation-thread message.
  "quotation.message_held_closed_buyer": {
    event: "quotation.received",
    category: "quotations",
    workspace: "buyer",
    render: (p: TradeHeldClosedParams) => ({
      title: heldClosedTitle(p),
      body: labelledLines([["Reason", p.reason]]),
      link: p.rfqPublicId ? `/buyer/rfqs/${p.rfqPublicId}` : "/buyer/rfqs",
    }),
  } satisfies TemplateDef<TradeHeldClosedParams>,
  "quotation.message_held_closed_supplier": {
    event: "quotation.decision",
    category: "quotations",
    workspace: "supplier",
    render: (p: TradeHeldClosedParams) => ({
      title: heldClosedTitle(p),
      body: labelledLines([["Reason", p.reason]]),
      link: `/supplier/quotations/${p.quotationPublicId}`,
    }),
  } satisfies TemplateDef<TradeHeldClosedParams>,
  // B-75 (BR-ADM-15 proposed, FF_TRADE_ESCALATION): ATRD-08 Escalate → every Super Admin, in-app `system.alert`.
  "trade_case.escalated": {
    event: "system.alert",
    category: "system",
    workspace: "admin",
    render: (p: TradeEscalatedParams) => ({
      title: `Trade case ${p.entityPublicId} escalated`,
      body: labelledLines([["Reason", p.reason]]),
      link: `/admin/${TRADE_ADMIN_PATH[p.entityType]}/${p.entityPublicId}`,
    }),
  } satisfies TemplateDef<TradeEscalatedParams>,
  "rfq.removed": {
    event: "quotation.received",
    category: "rfqs",
    workspace: "buyer",
    render: (p: RfqNoticeParams) => ({
      title: `RFQ ${p.rfqPublicId} removed by Tenzen.shop`,
      body: labelledLines([["RFQ", p.rfqTitle]]),
      link: `/buyer/rfqs/${p.rfqPublicId}`,
    }),
  } satisfies TemplateDef<RfqNoticeParams>,
  // ---- M4 orders and shipments (T4-11, scope §8) ------------------------------------------------------------------
  // BR-NOT-06: direct order submitted (ORD-03) → buyer and supplier members; Convert to order Draft (SINQ-08) → buyer.
  "order.submitted_buyer": {
    event: "order.status",
    category: "orders",
    workspace: "buyer",
    render: (p: OrderNoticeParams) => ({
      title: `Order ${p.orderPublicId} placed`,
      body: joinBody(labelledLines([["Supplier", p.companyName]]), statusLine("pending_supplier_acceptance")),
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "order.submitted_supplier": {
    event: "order.status",
    category: "orders",
    workspace: "supplier",
    render: (p: OrderNoticeParams) => ({
      title: `New order ${p.orderPublicId}`,
      body: joinBody(labelledLines([["Buyer", p.companyName]]), statusLine("pending_supplier_acceptance")),
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "order.draft_created_buyer": {
    event: "order.status",
    category: "orders",
    workspace: "buyer",
    render: (p: OrderDraftParams) => ({
      title: `Draft order ${p.orderPublicId} created from ${p.inquiryPublicId}`,
      body: joinBody(labelledLines([["Supplier", p.companyName]]), "Review the draft and place the order."),
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderDraftParams>,
  // BR-INQ-18 (proposed, B-94; FF_INQUIRY_REOPEN_ON_DRAFT_END): the buyer deleted or cancelled the Draft a Convert to
  // order created → the supplier's inquiry members; the inquiry is open again and can be converted again.
  "order.draft_ended_supplier": {
    event: "inquiry.received",
    category: "inquiries",
    workspace: "supplier",
    render: (p: OrderDraftEndedParams) => ({
      title: `Draft order ${p.orderPublicId} was ${p.ended}; inquiry ${p.inquiryPublicId} is open again`,
      body: joinBody(labelledLines([["Buyer", p.companyName]]), "You can reply, quote or convert the inquiry again."),
      link: `/supplier/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<OrderDraftEndedParams>,
  // BR-NOT-06: accepted (SORD-03) → buyer and supplier members.
  "order.accepted_buyer": {
    event: "order.status",
    category: "orders",
    workspace: "buyer",
    render: (p: OrderNoticeParams) => ({
      title: `Order ${p.orderPublicId} accepted`,
      body: joinBody(labelledLines([["Supplier", p.companyName]]), statusLine("accepted")),
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "order.accepted_supplier": {
    event: "order.status",
    category: "orders",
    workspace: "supplier",
    render: (p: OrderNoticeParams) => ({
      title: `Order ${p.orderPublicId} accepted`,
      body: joinBody(labelledLines([["Buyer", p.companyName]]), statusLine("accepted")),
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  // BR-NOT-06: rejected with a reason (SORD-04) → buyer and supplier members, and Operations (staff key order.rejected).
  "order.rejected_buyer": {
    event: "order.status",
    category: "orders",
    workspace: "buyer",
    render: (p: OrderNoticeParams) => ({
      title: `Order ${p.orderPublicId} rejected`,
      body: labelledLines([
        ["Supplier", p.companyName],
        ["Reason", p.reason],
      ]),
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "order.rejected_supplier": {
    event: "order.status",
    category: "orders",
    workspace: "supplier",
    render: (p: OrderNoticeParams) => ({
      title: `Order ${p.orderPublicId} rejected`,
      body: labelledLines([["Reason", p.reason]]),
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "order.rejected_staff": {
    event: "order.rejected",
    category: "orders",
    workspace: "admin",
    render: (p: OrderNoticeParams) => ({
      title: `Order ${p.orderPublicId} rejected by the supplier`,
      body: labelledLines([["Reason", p.reason]]),
      link: orderLink("admin", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  // BR-NOT-07: shipment status change (one notice for the final status, not per step) and tracking added → buyer.
  "shipment.status": {
    event: "shipment.status",
    category: "shipments",
    workspace: "buyer",
    render: (p: ShipmentNoticeParams) => ({
      title: `Shipment ${p.shipmentPublicId} is ${SHIPMENT_STATUS_LABELS[p.status]}`,
      body: `Order: ${p.orderPublicId}`,
      link: shipmentLink("buyer", p.shipmentPublicId),
    }),
  } satisfies TemplateDef<ShipmentNoticeParams>,
  "shipment.tracking_added": {
    event: "shipment.status",
    category: "shipments",
    workspace: "buyer",
    render: (p: ShipmentNoticeParams) => ({
      title: `Tracking added to shipment ${p.shipmentPublicId}`,
      body: `Order: ${p.orderPublicId}`,
      link: shipmentLink("buyer", p.shipmentPublicId),
    }),
  } satisfies TemplateDef<ShipmentNoticeParams>,
  // BR-NOT-07: delay (reason, new ETA) → buyer, and Operations (staff key shipment.delay).
  "shipment.delayed_buyer": {
    event: "shipment.status",
    category: "shipments",
    workspace: "buyer",
    render: (p: ShipmentDelayParams) => ({
      title: `Shipment ${p.shipmentPublicId} is delayed`,
      body: joinBody(`Order: ${p.orderPublicId}`, `Reason: ${DELAY_REASON_LABELS[p.reason]}`, labelledLines([["Note", p.note]])),
      link: shipmentLink("buyer", p.shipmentPublicId),
    }),
  } satisfies TemplateDef<ShipmentDelayParams>,
  "shipment.delayed_staff": {
    event: "shipment.delay",
    category: "shipments",
    workspace: "admin",
    render: (p: ShipmentDelayParams) => ({
      title: `Shipment ${p.shipmentPublicId} reported delayed`,
      body: joinBody(`Order: ${p.orderPublicId}`, `Reason: ${DELAY_REASON_LABELS[p.reason]}`, labelledLines([["Note", p.note]])),
      link: shipmentLink("admin", p.shipmentPublicId),
    }),
  } satisfies TemplateDef<ShipmentDelayParams>,
  // BR-NOT-08: delivery confirmed (ORD-08) → supplier members and Finance.
  "order.delivery_confirmed_supplier": {
    event: "order.delivery_confirmed",
    category: "orders",
    workspace: "supplier",
    render: (p: OrderNoticeParams) => ({
      title: `Delivery of order ${p.orderPublicId} confirmed`,
      body: joinBody(labelledLines([["Buyer", p.companyName]]), "Payment tracking: Pending Clearance"),
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "order.delivery_confirmed_finance": {
    event: "order.delivery_confirmed",
    category: "payments",
    workspace: "admin",
    render: (p: OrderNoticeParams) => ({
      title: `Delivery of order ${p.orderPublicId} confirmed`,
      body: "Payment tracking: Pending Clearance",
      link: orderLink("admin", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  // BR-NOT-15: auto-cancel (CRON-04) and auto-confirm (CRON-05) → both parties. The supplier's auto-confirm notice
  // carries the BR-NOT-08 content (one notice, not two; ADR-010 item 8).
  "order.auto_cancelled_buyer": {
    event: "order.status",
    category: "orders",
    workspace: "buyer",
    render: (p: OrderNoticeParams) => ({
      title: `Order ${p.orderPublicId} cancelled: not accepted in time`,
      body: labelledLines([["Supplier", p.companyName]]),
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "order.auto_cancelled_supplier": {
    event: "order.status",
    category: "orders",
    workspace: "supplier",
    render: (p: OrderNoticeParams) => ({
      title: `Order ${p.orderPublicId} cancelled: not accepted in time`,
      body: labelledLines([["Buyer", p.companyName]]),
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "order.auto_confirmed_buyer": {
    event: "order.status",
    category: "orders",
    workspace: "buyer",
    render: (p: OrderNoticeParams) => ({
      title: `Delivery of order ${p.orderPublicId} confirmed automatically`,
      body: "Delivery was confirmed 7 days after the order was delivered.",
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "order.auto_confirmed_supplier": {
    event: "order.status",
    category: "orders",
    workspace: "supplier",
    render: (p: OrderNoticeParams) => ({
      title: `Delivery of order ${p.orderPublicId} confirmed automatically`,
      body: joinBody(labelledLines([["Buyer", p.companyName]]), "Payment tracking: Pending Clearance"),
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  // BR-ORD-17 Remind buyer (SORD-10) → buyer; BR-SHP-05 Remind supplier (BSHP-02) → supplier; BR-SHP-08 Ops nudge →
  // the party named. Repeat limits are BR-NOT-22 (FF_REMINDER_LIMITS), enforced by the action, not here.
  "order.reminder_buyer": {
    event: "order.status",
    category: "orders",
    workspace: "buyer",
    render: (p: OrderNoticeParams) => ({
      title: `Please confirm delivery of order ${p.orderPublicId}`,
      body: labelledLines([["From", p.companyName]]),
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  "shipment.reminder_supplier": {
    event: "order.status",
    category: "shipments",
    workspace: "supplier",
    render: (p: ShipmentNoticeParams) => ({
      title: `The buyer asked for an update on shipment ${p.shipmentPublicId}`,
      body: `Order: ${p.orderPublicId}`,
      link: shipmentLink("supplier", p.shipmentPublicId),
    }),
  } satisfies TemplateDef<ShipmentNoticeParams>,
  "shipment.nudge_supplier": {
    event: "order.status",
    category: "shipments",
    workspace: "supplier",
    render: (p: ShipmentNoticeParams) => ({
      title: `Tenzen Operations asked for an update on shipment ${p.shipmentPublicId}`,
      body: `Order: ${p.orderPublicId}`,
      link: shipmentLink("supplier", p.shipmentPublicId),
    }),
  } satisfies TemplateDef<ShipmentNoticeParams>,
  "shipment.nudge_buyer": {
    event: "shipment.status",
    category: "shipments",
    workspace: "buyer",
    render: (p: ShipmentNoticeParams) => ({
      title: `Tenzen Operations asked you to check shipment ${p.shipmentPublicId}`,
      body: `Order: ${p.orderPublicId}`,
      link: shipmentLink("buyer", p.shipmentPublicId),
    }),
  } satisfies TemplateDef<ShipmentNoticeParams>,
  // BR-NOT-14: a scheduled job failed → Super Admin (CRON-04/05 and later jobs).
  "system.job_failed": {
    event: "system.alert",
    category: "system",
    workspace: "admin",
    render: (p: JobFailedParams) => ({
      title: `Scheduled job ${p.job} failed`,
      body: "The run was rolled back. Check the logs and run it again.",
      link: "/admin",
    }),
  } satisfies TemplateDef<JobFailedParams>,
  // BR-NOT-23 (proposed, B-92; FF_NOTIFY_ORDER_EVENTS): buyer cancel → supplier; Ops cancel, hold, release, force
  // status, deadline extension → both parties; Processing and Ready for Shipment → buyer.
  "order.status_changed_buyer": {
    event: "order.status",
    category: "orders",
    workspace: "buyer",
    render: (p: OrderStatusParams) => ({
      title: `Order ${p.orderPublicId} is now ${ORDER_STATUS_LABELS[p.status]}`,
      body: orderStatusBody(p),
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderStatusParams>,
  "order.status_changed_supplier": {
    event: "order.status",
    category: "orders",
    workspace: "supplier",
    render: (p: OrderStatusParams) => ({
      title: `Order ${p.orderPublicId} is now ${ORDER_STATUS_LABELS[p.status]}`,
      body: orderStatusBody(p),
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderStatusParams>,
  // BR-NOT-19 (proposed, B-36; FF_NOTIFY_EXTRA): auto-cancel warning 24 h before the deadline → supplier.
  "order.acceptance_warning": {
    event: "order.status",
    category: "orders",
    workspace: "supplier",
    render: (p: OrderNoticeParams) => ({
      title: `Order ${p.orderPublicId} will be cancelled within 24 hours unless you accept it`,
      body: labelledLines([["Buyer", p.companyName]]),
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  // BR-ORD-36 (proposed, B-91; FF_DELIVERY_CONDITION_ALERTS): delivery confirmed as Damaged or Short → Operations.
  "order.delivery_issue_staff": {
    event: "system.alert",
    category: "orders",
    workspace: "admin",
    render: (p: OrderNoticeParams) => ({
      title: `Delivery issue reported on order ${p.orderPublicId}`,
      body: labelledLines([["Condition", p.reason]]),
      link: orderLink("admin", p.orderPublicId),
    }),
  } satisfies TemplateDef<OrderNoticeParams>,
  // ---- M5 (scope §8; ADR-011 item 7). Amounts are never rendered: notices go to roles that may be masked (BR-FIN-11).
  // BR-NOT-09: payment cleared (PAY-05) → buyer and supplier members, Finance staff.
  "payment.cleared_buyer": {
    event: "payment.status",
    category: "payments",
    workspace: "buyer",
    render: (p: PaymentClearedParams) => ({
      title: `Payment for order ${p.orderPublicId} cleared`,
      body: statusLine("payment_cleared"),
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<PaymentClearedParams>,
  "payment.cleared_supplier": {
    event: "payment.status",
    category: "payments",
    workspace: "supplier",
    render: (p: PaymentClearedParams) => ({
      title: `Payment for order ${p.orderPublicId} cleared`,
      body: "The payment is now ready for settlement.",
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<PaymentClearedParams>,
  "payment.cleared_finance": {
    event: "payment.status",
    category: "payments",
    workspace: "admin",
    render: (p: PaymentClearedParams) => ({
      title: `Payment for order ${p.orderPublicId} cleared`,
      body: "Ready to include in a settlement.",
      link: orderLink("admin", p.orderPublicId),
    }),
  } satisfies TemplateDef<PaymentClearedParams>,
  // PAY-08: refund recorded → buyer and supplier members.
  "payment.refund_recorded_buyer": {
    event: "payment.status",
    category: "payments",
    workspace: "buyer",
    render: (p: RefundRecordedParams) => ({
      title: `${p.partial ? "Partial refund" : "Refund"} recorded for order ${p.orderPublicId}`,
      body: `Dispute: ${p.disputePublicId}`,
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<RefundRecordedParams>,
  "payment.refund_recorded_supplier": {
    event: "payment.status",
    category: "payments",
    workspace: "supplier",
    render: (p: RefundRecordedParams) => ({
      title: `${p.partial ? "Partial refund" : "Refund"} recorded for order ${p.orderPublicId}`,
      body: `Dispute: ${p.disputePublicId}`,
      link: orderLink("supplier", p.orderPublicId),
    }),
  } satisfies TemplateDef<RefundRecordedParams>,
  // BR-NOT-09 / BR-FIN-06: settlement paid (STL-05) → supplier members, the buyers of the included orders, Finance.
  "settlement.paid_supplier": {
    event: "payment.status",
    category: "payments",
    workspace: "supplier",
    render: (p: SettlementPaidParams) => ({
      title: `Settlement ${p.settlementPublicId} paid`,
      body: labelledLines([["Bank reference", p.reference]]),
      link: `/supplier/finance/settlements/${p.settlementPublicId}`,
    }),
  } satisfies TemplateDef<SettlementPaidParams>,
  "settlement.paid_buyer": {
    event: "payment.status",
    category: "payments",
    workspace: "buyer",
    render: (p: SettlementBuyerParams) => ({
      title: `Payment for order ${p.orderPublicId} settled to the supplier`,
      body: null,
      link: orderLink("buyer", p.orderPublicId),
    }),
  } satisfies TemplateDef<SettlementBuyerParams>,
  "settlement.paid_finance": {
    event: "payment.status",
    category: "payments",
    workspace: "admin",
    render: (p: SettlementPaidParams) => ({
      title: `Settlement ${p.settlementPublicId} paid`,
      body: labelledLines([["Bank reference", p.reference]]),
      link: `/admin/finance/settlements/${p.settlementPublicId}`,
    }),
  } satisfies TemplateDef<SettlementPaidParams>,
  // BR-NOT-14: failed settlement → Super Admin (system alert).
  "settlement.failed_staff": {
    event: "system.alert",
    category: "system",
    workspace: "admin",
    render: (p: SettlementFailedParams) => ({
      title: `Settlement ${p.settlementPublicId} failed`,
      body: labelledLines([["Reason", p.reason]]),
      link: `/admin/finance/settlements/${p.settlementPublicId}`,
    }),
  } satisfies TemplateDef<SettlementFailedParams>,
  // BR-NOT-12 (CTO D7): dispute opened / updated / resolved → buyer and supplier members holding a dispute key, and
  // Disputes staff. "Updated" = status change, information request, non-internal message or evidence.
  "dispute.opened_buyer": {
    event: "dispute.status",
    category: "disputes",
    workspace: "buyer",
    render: (p: DisputeNoticeParams) => ({
      title: `Dispute ${p.disputePublicId} opened on order ${p.orderPublicId}`,
      body: null,
      link: disputeLink("buyer", p),
    }),
  } satisfies TemplateDef<DisputeNoticeParams>,
  "dispute.opened_supplier": {
    event: "dispute.status",
    category: "disputes",
    workspace: "supplier",
    render: (p: DisputeNoticeParams) => ({
      title: `Dispute ${p.disputePublicId} opened on order ${p.orderPublicId}`,
      body: null,
      link: disputeLink("supplier", p),
    }),
  } satisfies TemplateDef<DisputeNoticeParams>,
  "dispute.opened_staff": {
    event: "dispute.status",
    category: "disputes",
    workspace: "admin",
    render: (p: DisputeNoticeParams) => ({
      title: `New dispute ${p.disputePublicId} on order ${p.orderPublicId}`,
      body: null,
      link: disputeLink("admin", p),
    }),
  } satisfies TemplateDef<DisputeNoticeParams>,
  "dispute.updated_buyer": {
    event: "dispute.status",
    category: "disputes",
    workspace: "buyer",
    render: (p: DisputeNoticeParams) => ({
      title: `Dispute ${p.disputePublicId} updated`,
      body: joinBody(`Status: ${DISPUTE_STATUS_LABELS[p.status]}`, disputeChangeLine(p)),
      link: disputeLink("buyer", p),
    }),
  } satisfies TemplateDef<DisputeNoticeParams>,
  "dispute.updated_supplier": {
    event: "dispute.status",
    category: "disputes",
    workspace: "supplier",
    render: (p: DisputeNoticeParams) => ({
      title: `Dispute ${p.disputePublicId} updated`,
      body: joinBody(`Status: ${DISPUTE_STATUS_LABELS[p.status]}`, disputeChangeLine(p)),
      link: disputeLink("supplier", p),
    }),
  } satisfies TemplateDef<DisputeNoticeParams>,
  "dispute.updated_staff": {
    event: "dispute.status",
    category: "disputes",
    workspace: "admin",
    render: (p: DisputeNoticeParams) => ({
      title: `Dispute ${p.disputePublicId} updated`,
      body: joinBody(`Status: ${DISPUTE_STATUS_LABELS[p.status]}`, disputeChangeLine(p)),
      link: disputeLink("admin", p),
    }),
  } satisfies TemplateDef<DisputeNoticeParams>,
  "dispute.resolved_buyer": {
    event: "dispute.status",
    category: "disputes",
    workspace: "buyer",
    render: (p: DisputeNoticeParams) => ({
      title: `Dispute ${p.disputePublicId} resolved`,
      body: "Open the case to see the decision.",
      link: disputeLink("buyer", p),
    }),
  } satisfies TemplateDef<DisputeNoticeParams>,
  "dispute.resolved_supplier": {
    event: "dispute.status",
    category: "disputes",
    workspace: "supplier",
    render: (p: DisputeNoticeParams) => ({
      title: `Dispute ${p.disputePublicId} resolved`,
      body: "Open the case to see the decision.",
      link: disputeLink("supplier", p),
    }),
  } satisfies TemplateDef<DisputeNoticeParams>,
  "dispute.resolved_staff": {
    event: "dispute.status",
    category: "disputes",
    workspace: "admin",
    render: (p: DisputeNoticeParams) => ({
      title: `Dispute ${p.disputePublicId} resolved`,
      body: null,
      link: disputeLink("admin", p),
    }),
  } satisfies TemplateDef<DisputeNoticeParams>,
  // B-96 (FF_ESCALATION_ROUTING, proposed): escalation routing alerts; gated in trade-notify.ts.
  "dispute.escalated_staff": {
    event: "system.alert",
    category: "disputes",
    workspace: "admin",
    render: (p: EscalationNoticeParams) => ({
      title: `Dispute ${p.publicId} escalated`,
      body: labelledLines([["Reason", p.reason]]),
      link: `/admin/disputes/${p.publicId}`,
    }),
  } satisfies TemplateDef<EscalationNoticeParams>,
  "ticket.escalation_closed_agent": {
    event: "ticket.status",
    category: "tickets",
    workspace: "support",
    render: (p: EscalationClosedParams) => ({
      title: `Escalation of ${p.ticketPublicId} to ${p.targetTeam} closed`,
      body: labelledLines([
        ["Subject", p.subject],
        ["Note", p.note],
      ]),
      link: ticketLink("support", p.ticketPublicId),
    }),
  } satisfies TemplateDef<EscalationClosedParams>,
  "ticket.escalated_staff": {
    event: "system.alert",
    category: "tickets",
    workspace: "support",
    render: (p: EscalationNoticeParams) => ({
      title: `Ticket ${p.publicId} escalated${p.targetTeam ? ` to ${p.targetTeam}` : ""}`,
      body: labelledLines([["Reason", p.reason]]),
      link: ticketLink("support", p.publicId),
    }),
  } satisfies TemplateDef<EscalationNoticeParams>,
  // BR-NOT-13: ticket reply or status change → the requester (buyer or supplier workspace of the ticket; a requester
  // without a workspace gets the buyer link, as RTKT); assignment and status changes → the assignee (Support).
  "ticket.updated_buyer": {
    event: "ticket.status",
    category: "tickets",
    workspace: "buyer",
    render: (p: TicketNoticeParams) => ({
      title:
        p.change === "reply"
          ? `New reply on ${p.ticketPublicId}`
          : `Ticket ${p.ticketPublicId} is now ${TICKET_STATUS_LABELS[p.status]}`,
      body: labelledLines([["Subject", p.subject]]),
      link: ticketLink("buyer", p.ticketPublicId),
    }),
  } satisfies TemplateDef<TicketNoticeParams>,
  "ticket.updated_supplier": {
    event: "ticket.status",
    category: "tickets",
    workspace: "supplier",
    render: (p: TicketNoticeParams) => ({
      title:
        p.change === "reply"
          ? `New reply on ${p.ticketPublicId}`
          : `Ticket ${p.ticketPublicId} is now ${TICKET_STATUS_LABELS[p.status]}`,
      body: labelledLines([["Subject", p.subject]]),
      link: ticketLink("supplier", p.ticketPublicId),
    }),
  } satisfies TemplateDef<TicketNoticeParams>,
  "ticket.updated_agent": {
    event: "ticket.status",
    category: "tickets",
    workspace: "support",
    render: (p: TicketNoticeParams) => ({
      title:
        p.change === "assigned"
          ? `Ticket ${p.ticketPublicId} assigned to you`
          : `Ticket ${p.ticketPublicId} is now ${TICKET_STATUS_LABELS[p.status]}`,
      body: labelledLines([["Subject", p.subject]]),
      link: ticketLink("support", p.ticketPublicId),
    }),
  } satisfies TemplateDef<TicketNoticeParams>,
  // D-10 (FF_SLA_ESCALATION_RULES): an SLA rule fired (CRON-07) → the roles the rule names.
  "ticket.sla_alert": {
    event: "system.alert",
    category: "tickets",
    workspace: "support",
    render: (p: SlaAlertParams) => ({
      title:
        p.kind === "breached"
          ? `SLA breached on ${p.ticketPublicId}`
          : p.kind === "at_risk"
            ? `SLA at risk on ${p.ticketPublicId}`
            : `Ticket ${p.ticketPublicId} open too long`,
      body: labelledLines([["Rule", p.ruleName]]),
      link: ticketLink("support", p.ticketPublicId),
    }),
  } satisfies TemplateDef<SlaAlertParams>,
  // BR-FIN-22 (proposed, B-58; FF_BANK_CHANGE_ALERTS): payout bank details changed → supplier Owner and Finance.
  "supplier.bank_changed": {
    event: "system.alert",
    category: "account",
    workspace: "supplier",
    render: (p: BankChangedParams) => ({
      title: "Your payout bank details were changed",
      body: joinBody(
        p.previousLast4 && p.bankLast4
          ? `Account ending ${p.previousLast4} was replaced by account ending ${p.bankLast4}.`
          : p.bankLast4
            ? `New account ending ${p.bankLast4}.`
            : null,
        "If you did not make this change, contact Tenzen support.",
      ),
      link: "/supplier/finance",
    }),
  } satisfies TemplateDef<BankChangedParams>,
} as const;

export type NotificationType = keyof typeof NOTIFICATION_TEMPLATES;

/**
 * The one table from a notification `type` (notifications.type) to the NPREF event key whose in-app and email switches
 * govern it (BR-NOT-17). Registry templates contribute their own `event`; the M1 senders (product moderation BR-NOT-11,
 * verification BR-NOT-10 / BR-SUP-05, document expiry BR-NOT-14, BR-PRD-22 warning) are listed here. `null` marks
 * account notices that are not in the matrix and are always delivered (NPREF-01: security and account e-mails).
 * A type missing from the table is a programming error (`eventKeyFor` throws), so a new sender can't bypass NPREF.
 */
export const NOTIFICATION_TYPE_EVENTS: Readonly<Record<string, NotificationEventKey | null>> = {
  ...Object.fromEntries(Object.entries(NOTIFICATION_TEMPLATES).map(([type, def]) => [type, def.event])),
  // Product moderation outcomes and D-10 appeal decisions (supplier).
  "product.approved": "product.moderation",
  "product.rejected": "product.moderation",
  "product.changes_requested": "product.moderation",
  "product.revision_approved": "product.moderation",
  "product.revision_rejected": "product.moderation",
  "product.revision_changes_requested": "product.moderation",
  "product.appeal_overturned": "product.moderation",
  "product.appeal_upheld": "product.moderation",
  "product.flag_warning": "product.moderation",
  // Verification decisions, level changes and document expiry (supplier and staff).
  "verification.approved": "verification.status",
  "verification.rejected": "verification.status",
  "verification.re_review_rejected": "verification.status",
  "verification.info_requested": "verification.status",
  "verification.level_changed": "verification.status",
  "document.expiring": "verification.status",
  "document.expired": "verification.status",
  "verification.document_renewed": "verification.status",
  "verification.documents_expiry": "verification.status",
  "verification.case_assigned": "verification.status",
  "verification.case_escalated": "verification.status",
  "verification.case_reopened": "verification.status",
  "verification.case_submitted": "verification.status",
  "verification.case_resubmitted": "verification.status",
  // Account status of the company (BR-SUP-05): an account notice, always sent.
  "account.supplier_suspended": null,
  "account.supplier_reactivated": null,
};

/** NPREF event key for a notification type; null = account notice (always delivered). Unknown types throw. */
export function eventKeyFor(type: string): NotificationEventKey | null {
  if (!Object.prototype.hasOwnProperty.call(NOTIFICATION_TYPE_EVENTS, type)) {
    throw new Error(`notification type ${type} has no NPREF event mapping (notify/registry.ts NOTIFICATION_TYPE_EVENTS)`);
  }
  return NOTIFICATION_TYPE_EVENTS[type]!;
}
type ParamsOf<T extends NotificationType> = Parameters<
  (typeof NOTIFICATION_TEMPLATES)[T]["render"]
>[0];

export interface Recipient {
  userId: string;
  email: string;
}

export interface PendingNotificationEmail {
  to: string;
  title: string;
  body: string | null;
  url: string;
}

/** A notice whose text the sender already rendered (M1 senders); `type` must be in NOTIFICATION_TYPE_EVENTS. */
export interface RenderedNotice {
  type: string;
  title: string;
  body?: string | null;
  link: string;
  category: NotificationCategory;
  workspace: WorkspaceKind;
}

/**
 * Writes one in-app notification per recipient whose `inAppEnabled` switch for the notice's event is on, and returns
 * the emails for recipients whose `emailEnabled` switch is on (BR-NOT-17; no stored row = both on; account notices
 * without an event are always delivered). Duplicate recipients are notified once. `data` is merged into the row's data.
 */
export async function dispatchRendered(
  tx: DbOrTx,
  notice: RenderedNotice,
  recipients: readonly Recipient[],
  data: Record<string, unknown> = {},
): Promise<PendingNotificationEmail[]> {
  const unique = [...new Map(recipients.map((r) => [r.userId, r])).values()];
  if (unique.length === 0) return [];
  const event = eventKeyFor(notice.type);
  const prefs = event
    ? await tx.notificationPreference.findMany({
        where: { userId: { in: unique.map((r) => r.userId) }, eventKey: event },
        select: { userId: true, inAppEnabled: true, emailEnabled: true },
      })
    : [];
  const pref = new Map(prefs.map((p) => [p.userId, p]));
  const inApp = unique.filter((r) => pref.get(r.userId)?.inAppEnabled !== false);
  if (inApp.length) {
    await tx.notification.createMany({
      data: inApp.map((r) => ({
        userId: r.userId,
        type: notice.type,
        title: notice.title,
        body: notice.body ?? null,
        link: notice.link,
        data: { workspace: notice.workspace, category: notice.category, ...(event ? { event } : {}), ...data },
      })),
    });
  }
  const url = `${primaryBaseUrl()}${notice.link}`;
  return unique
    .filter((r) => pref.get(r.userId)?.emailEnabled !== false)
    .map((r) => ({ to: r.email, title: notice.title, body: notice.body ?? null, url }));
}

/** Registry templates (M2 senders): renders `type` with `params` and delivers it through dispatchRendered. */
export async function dispatchNotification<T extends NotificationType>(
  tx: DbOrTx,
  type: T,
  recipients: readonly Recipient[],
  params: ParamsOf<T>,
  data: Record<string, unknown> = {},
): Promise<PendingNotificationEmail[]> {
  const def = NOTIFICATION_TEMPLATES[type];
  const rendered = (def.render as (p: ParamsOf<T>) => Rendered)(params);
  return dispatchRendered(tx, { type, ...rendered, category: def.category, workspace: def.workspace }, recipients, data);
}

/**
 * Sends the emails returned by dispatchNotification, after the transaction committed (T4-F1: the outbox driver writes
 * them with ONE `createMany`). Failures are logged only.
 */
export async function flushNotificationEmails(
  emails: readonly PendingNotificationEmail[],
): Promise<void> {
  if (!emails.length) return;
  await sendEmails(emails.map((e) => ({ to: e.to, ...notificationEmail({ title: e.title, body: e.body, url: e.url }) })), (err) =>
    console.error("[notify] email not sent", err instanceof Error ? err.message : err),
  );
}

// ---- Notification templates (NTPL-01/02, S7; ADR-011 item 7) -----------------------------------------------------
// `notification_templates` override the subject and body of each event key per channel; this registry stays the
// default rendering and the list of allowed placeholders. NTPL-02 refuses text with any other placeholder (422
// `unknown_placeholder`). The seeded defaults reproduce the registry rendering exactly, so an unedited row changes
// nothing (`isDefaultTemplateText`).

/** Placeholders a template may use: the registry's rendered title, body and deep link. */
export const NOTIFICATION_TEMPLATE_PLACEHOLDERS = ["title", "body", "link"] as const;
export type NotificationTemplatePlaceholder = (typeof NOTIFICATION_TEMPLATE_PLACEHOLDERS)[number];

/** The seeded default text per channel (packages/db/seed/money-support.ts S7). */
export const DEFAULT_NOTIFICATION_TEMPLATE_TEXT = {
  in_app: { subject: null, body: "{{body}}" },
  email: { subject: "{{title}}", body: "{{body}}\n\nOpen in Tenzen.shop: {{link}}" },
} as const;

const PLACEHOLDER_RE = /\{\{\s*([^{}\s]*)\s*\}\}/g;

/** Every placeholder name used in `text` (in order of appearance, unique). */
export function templatePlaceholders(text: string | null | undefined): string[] {
  if (!text) return [];
  return [...new Set([...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]!))];
}

/** Placeholders in `text` that the registry does not provide (NTPL-02 → 422 `unknown_placeholder`). */
export function unknownTemplatePlaceholders(text: string | null | undefined): string[] {
  return templatePlaceholders(text).filter((n) => !(NOTIFICATION_TEMPLATE_PLACEHOLDERS as readonly string[]).includes(n));
}

/** Renders a template text with the registry values; an empty body or title renders as an empty string. */
export function renderTemplateText(text: string, vars: { title: string; body: string | null; link: string }): string {
  return text.replace(PLACEHOLDER_RE, (_m, name: string) =>
    name === "title" ? vars.title : name === "body" ? (vars.body ?? "") : name === "link" ? vars.link : "",
  );
}

/** True when a stored template row is the seeded default for its channel (applying it changes nothing). */
export function isDefaultTemplateText(channel: "in_app" | "email", subject: string | null, body: string): boolean {
  const d = DEFAULT_NOTIFICATION_TEMPLATE_TEXT[channel];
  return (subject ?? null) === d.subject && body === d.body;
}
