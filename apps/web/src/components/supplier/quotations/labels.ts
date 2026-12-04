// Labels for the supplier quotation screens (WF-047, WF-048). Tabs are the spec 05 §9 tabs (CTO D5): Revised rows are
// listed under Submitted and Not Selected rows under Rejected; every row keeps its exact status badge (STATUS_MAP).
import { SUPPLIER_QUOTATION_TABS } from "@tenzen/shared";
import {
  describeFailure,
  type ApiFailure,
  type QuotationBuyerRef,
  type QuotationSummary,
  type RfqBuyerSummary,
  type SupplierQuotationTab,
} from "./api";

export const LIST_PATH = "/supplier/quotations";

/** English country name for an ISO code (CLDR via Intl.DisplayNames). */
export function countryLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

export const QUOTATION_TABS: readonly { tab: SupplierQuotationTab | "all"; label: string }[] = [
  { tab: "all", label: "All" },
  { tab: "draft", label: "Draft" },
  { tab: "submitted", label: "Submitted" },
  { tab: "revision_requested", label: "Revision Requested" },
  { tab: "accepted", label: "Accepted" },
  { tab: "rejected", label: "Rejected" },
  { tab: "expired", label: "Expired" },
  { tab: "withdrawn", label: "Withdrawn" },
];

/** `?tab=` → a valid tab, or "all". */
export function quotationTab(raw: string | string[] | undefined): SupplierQuotationTab | "all" {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v && (SUPPLIER_QUOTATION_TABS as readonly string[]).includes(v)
    ? (v as SupplierQuotationTab)
    : "all";
}

/** components/schemas/BuyerBusinessType (the same words as the buyer's company settings). */
const BUSINESS_TYPE_LABELS: Record<string, string> = {
  importer: "Importer",
  brand: "Brand",
  retailer: "Retailer",
  wholesaler: "Wholesaler",
  sourcing_agent: "Sourcing agent",
  distributor: "Distributor",
};

/** RFQ buyer without contact (BR-RFQ-13): "Retailer · Germany · member since 2024". */
export function rfqBuyerText(b: RfqBuyerSummary | null | undefined): string | null {
  if (!b) return null;
  const parts = [
    b.businessType ? (BUSINESS_TYPE_LABELS[b.businessType] ?? b.businessType) : null,
    countryLabel(b.country),
    b.memberSince ? `member since ${b.memberSince}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * The buyer cell: the inquiry buyer's company, or the RFQ buyer summary (no name, BR-RFQ-13). "RFQ buyer" only when
 * the quotation answers an RFQ whose summary is empty; with no linked source at all (rfq_id and inquiry_id are both
 * nullable, spec 09, ON DELETE SET NULL; e.g. the seeded quotations behind the M1 orders) it is "—" (UX-5).
 */
export function buyerText(b: QuotationBuyerRef): string {
  if (b.kind === "inquiry_buyer") {
    if (!b.inquiryBuyer) return "—";
    const c = countryLabel(b.inquiryBuyer.country);
    return c ? `${b.inquiryBuyer.companyName} · ${c}` : b.inquiryBuyer.companyName;
  }
  return rfqBuyerText(b.rfqBuyer) ?? "RFQ buyer";
}

/** "RFQ-1042 · Jute tote bags" or "INQ-2001"; `id` null when no RFQ or inquiry is linked (shown as "—", UX-5). */
export function sourceText(q: Pick<QuotationSummary, "source">): {
  id: string | null;
  title: string | null;
} {
  if (q.source.kind === "rfq" && q.source.rfq)
    return { id: q.source.rfq.id, title: q.source.rfq.title };
  return { id: q.source.inquiry?.id ?? null, title: null };
}

/** The order as plain text, "ORD-… · Pending Supplier Acceptance" (CTO D2 wording; screens link the id since T5-00). */
export const orderText = (o: { id: string } | null) =>
  o ? `${o.id} · Pending Supplier Acceptance` : null;

/** A failed action in words (409 says what changed; the server's message is used when it has one). */
export function describeActionFailure(f: ApiFailure, what: string): string {
  if (f.status === 409 && f.reason === "invalid_state_transition") {
    const eff = typeof f.details.effectiveStatus === "string" ? f.details.effectiveStatus : null;
    if (eff === "expired")
      return "This quotation's validity has passed, so it can't be changed any more.";
    return f.message ?? "This quotation changed meanwhile. Reload to see where it stands.";
  }
  if (f.status === 403 && f.message) return f.message;
  return describeFailure(f, what);
}
