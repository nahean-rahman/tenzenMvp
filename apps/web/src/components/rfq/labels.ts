// Wording for the RFQ create wizard (WF-014 / WF-015, spec 04 §9, CTO D1 in docs/reviews/M3/scope.md). Labels only:
// the values are the contract enums in @tenzen/shared (components/schemas RfqFrequency, RfqShippingMethod,
// RfqPaymentPreference, RfqVisibility, Incoterm). Option wording follows spec 04 §9 (content wins, D1).
import {
  INCOTERMS,
  RFQ_FREQUENCIES,
  RFQ_PAYMENT_PREFERENCES,
  RFQ_SHIPPING_METHODS,
  RFQ_VISIBILITIES,
} from "@tenzen/shared";
import { UNIT_OPTIONS } from "@/components/supplier/products/copy";
import { unitLabel } from "@/components/discovery/catalog-view";

export type RfqFrequency = (typeof RFQ_FREQUENCIES)[number];
export type RfqShippingMethod = (typeof RFQ_SHIPPING_METHODS)[number];
export type RfqPaymentPreference = (typeof RFQ_PAYMENT_PREFERENCES)[number];
export type RfqVisibility = (typeof RFQ_VISIBILITIES)[number];
export type Incoterm = (typeof INCOTERMS)[number];

/** The four steps of spec 04 §9; WF-014 draws 1–2, WF-015 3–4 and the Preview (CTO D1). */
export const RFQ_STEPS = [
  { id: "product", label: "Product", description: "Name, category, specifications" },
  { id: "quantity", label: "Quantity & price", description: "Quantity, target price" },
  { id: "delivery", label: "Delivery & shipping", description: "Destination, incoterm, date" },
  { id: "payment", label: "Payment & visibility", description: "Terms, deadline, suppliers" },
] as const;
export type StepIndex = 0 | 1 | 2 | 3;
/** `step` index of the read-only Preview (Stepper `previewLabel`: current === steps.length). */
export const PREVIEW_STEP = 4;

export const FREQUENCY_LABELS: Record<RfqFrequency, string> = {
  one_time: "One-time",
  recurring: "Recurring",
};

export const SHIPPING_METHOD_LABELS: Record<RfqShippingMethod, string> = {
  sea_fcl: "Sea (FCL)",
  sea_lcl: "Sea (LCL)",
  air: "Air",
  courier: "Courier",
};

export const PAYMENT_LABELS: Record<RfqPaymentPreference, string> = {
  tt: "T/T",
  lc_at_sight: "L/C at sight",
  dp: "D/P",
  tt_30_70: "30/70 T/T",
};

export const VISIBILITY_LABELS: Record<RfqVisibility, string> = {
  all_verified: "All verified suppliers",
  exporters_only: "Verified Exporters only",
  invited: "Invite specific suppliers",
};

export const VISIBILITY_HINTS: Record<RfqVisibility, string> = {
  all_verified: "Every verified supplier can see and quote on this RFQ.",
  exporters_only: "Only suppliers verified as exporters can see and quote.",
  invited: "Only the suppliers you invite can see and quote.",
};

/** Units offered for the RFQ quantity: the catalogue's product units, so quotes and listings use the same words. */
export const UNIT_SELECT_OPTIONS = UNIT_OPTIONS.map((u) => {
  const l = unitLabel(u);
  return { value: u, label: typeof l === "string" ? l : l.other };
});

export const incotermOptions = INCOTERMS.map((i) => ({ value: i, label: i }));
export const frequencyOptions = RFQ_FREQUENCIES.map((f) => ({
  value: f,
  label: FREQUENCY_LABELS[f],
}));
export const shippingOptions = RFQ_SHIPPING_METHODS.map((m) => ({
  value: m,
  label: SHIPPING_METHOD_LABELS[m],
}));
export const paymentOptions = RFQ_PAYMENT_PREFERENCES.map((p) => ({
  value: p,
  label: PAYMENT_LABELS[p],
}));
export const visibilityOptions = RFQ_VISIBILITIES.map((v) => ({
  value: v,
  label: VISIBILITY_LABELS[v],
  hint: VISIBILITY_HINTS[v],
}));
