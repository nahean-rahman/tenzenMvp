// Pure helpers for the direct-order checkout (WF-020…023, T4-23): step parsing, line mapping for OrderLinesTable,
// the "Move to RFQ" prefill link (RFQ-01, WF-014 query params) and the BR-PAY-10 payment-terms labels.
import { INCOTERMS, type RFQ_PAYMENT_PREFERENCES, type BuyerOrder } from "@tenzen/shared";
import type { OrderLineView } from "@tenzen/ui";
import { productHref, supplierHref } from "@/components/discovery/catalog-view";
import { PAYMENT_LABELS } from "@/components/rfq/labels";

export type CheckoutStep = "cart" | "review" | "confirm";
export type PaymentTermsCode = (typeof RFQ_PAYMENT_PREFERENCES)[number];
export type Incoterm = (typeof INCOTERMS)[number];

/** `?step=` → the step; anything else (incl. `?from=cart`) is the cart (WF-020). */
export function checkoutStep(v: string | string[] | undefined | null): CheckoutStep {
  const s = Array.isArray(v) ? v[0] : v;
  return s === "review" || s === "confirm" ? s : "cart";
}

/** The URL of a step for one supplier's Draft (`order` is required from step 2 on: one Draft = one order, D6). */
export function stepHref(step: CheckoutStep, orderId?: string | null): string {
  if (step === "cart") return "/buyer/orders/new?from=cart";
  return `/buyer/orders/new?step=${step}${orderId ? `&order=${encodeURIComponent(orderId)}` : ""}`;
}

type Line = BuyerOrder["lines"][number];

/** OrderLine (API) → OrderLineView (OrderLinesTable / SupplierDraftCard). */
export function lineView(l: Line): OrderLineView {
  return {
    id: l.id,
    name: l.name,
    productId: l.product?.id ?? null,
    href:
      l.product?.slug && l.product.public !== false
        ? productHref({ slug: l.product.slug, id: l.product.id })
        : null,
    quantity: l.quantity,
    unit: l.unit,
    unitPriceMinor: l.unitPrice.amountMinor,
    lineTotalMinor: l.lineTotal.amountMinor,
    moq: l.moq ?? null,
    belowMoq: l.belowMoq,
  };
}

export const supplierLink = (s: { slug: string; id: string }) => supplierHref(s);

/**
 * WF-020 "Move to RFQ": opens the RFQ form (WF-014) prefilled with the supplier invite, the first below-MOQ product
 * name as the title and its MOQ as the quantity (the form's own `supplier`, `q` and `quantity` params).
 */
export function moveToRfqHref(supplierId: string, lines: readonly Line[]): string | null {
  const below = lines.find((l) => l.belowMoq);
  if (!below) return null;
  const p = new URLSearchParams({ supplier: supplierId, q: below.name.slice(0, 200) });
  const qty = below.moq ?? below.quantity;
  if (qty > 0) p.set("quantity", String(qty));
  return `/buyer/rfqs/new?${p.toString()}`;
}

/** BR-PAY-10 payment terms for direct orders, with what each means for the buyer (instructions only, D-01). */
export const PAYMENT_TERMS_OPTIONS: readonly {
  value: PaymentTermsCode;
  label: string;
  hint: string;
}[] = [
  {
    value: "tt",
    label: PAYMENT_LABELS.tt,
    hint: "Bank transfer to the supplier, as agreed with them.",
  },
  {
    value: "tt_30_70",
    label: PAYMENT_LABELS.tt_30_70,
    hint: "30% advance by bank transfer, 70% against the shipping documents.",
  },
  {
    value: "lc_at_sight",
    label: PAYMENT_LABELS.lc_at_sight,
    hint: "Your bank issues a letter of credit to the supplier's bank.",
  },
  {
    value: "dp",
    label: PAYMENT_LABELS.dp,
    hint: "Documents against payment through the banks.",
  },
];

export const paymentTermsLabel = (code: string | null | undefined): string | null =>
  code && code in PAYMENT_LABELS ? PAYMENT_LABELS[code as PaymentTermsCode] : null;

export const INCOTERM_OPTIONS = INCOTERMS.map((v) => ({ value: v, label: v }));

/** WF-021 shipping option lines: the Incoterms 2020 rule each code names (who arranges the main carriage). */
export const INCOTERM_HINTS: Record<Incoterm, string> = {
  EXW: "Ex Works: you collect from the supplier's premises and arrange all transport.",
  FCA: "Free Carrier: the supplier hands the goods to your carrier at the named place.",
  FOB: "Free On Board: the supplier loads the goods on your vessel at the port of shipment.",
  CFR: "Cost and Freight: the supplier pays sea freight to the destination port.",
  CIF: "Cost, Insurance and Freight: the supplier pays sea freight and insurance to the destination port.",
  CPT: "Carriage Paid To: the supplier pays carriage to the named destination.",
  CIP: "Carriage and Insurance Paid To: the supplier pays carriage and insurance to the named destination.",
  DAP: "Delivered At Place: the supplier delivers to your named place, import duties not included.",
  DPU: "Delivered at Place Unloaded: the supplier delivers and unloads at your named place.",
  DDP: "Delivered Duty Paid: the supplier delivers to your named place with import duties paid.",
};

/** One-line address for summaries ("Am Sandtorkai 41, 20457 Hamburg, DE"). */
export function addressLine(a: {
  line1?: string;
  line2?: string | null;
  city?: string;
  region?: string | null;
  postcode?: string | null;
  country: string | null;
  /** BR-ORD-32 `rfq_destination` snapshots carry a port instead of a street address. */
  port?: string | null;
}): string {
  const city = [a.postcode, a.city].filter(Boolean).join(" ");
  return [a.line1, a.line2, city, a.region, a.port, a.country].filter(Boolean).join(", ");
}

/** Parses a quantity field: a whole number 1…100,000,000 (the ORD-02 `quantity` range), else null. */
export function parseQuantity(v: string): number | null {
  const t = v.trim().replace(/,/g, "");
  if (!/^\d{1,9}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 100_000_000 ? n : null;
}
