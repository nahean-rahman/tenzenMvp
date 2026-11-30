// Supplier-facing wording for the product screens (WF-038..043). Labels only; the values come from @tenzen/shared
// and the API (MODERATION_REASONS, PRODUCT_STATUSES, INCOTERMS).
import { type MODERATION_REASONS, formatMoney } from "@tenzen/shared";
import type { MoneyValue, ProductDocumentKind, ProductStatus } from "../api";

export const STATUS_TABS: { value: ProductStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "pending_review", label: "Pending Review" },
  { value: "approved", label: "Approved" },
  { value: "changes_requested", label: "Changes Requested" },
  { value: "rejected", label: "Rejected" },
  { value: "archived", label: "Archived" },
];

/** Moderation reason codes (spec 06 §6) in the supplier's words. */
export const MODERATION_REASON_LABELS: Record<(typeof MODERATION_REASONS)[number], string> = {
  prohibited_item: "Prohibited or restricted item",
  misleading_claims: "Misleading claims",
  insufficient_images: "Images don't meet the guidelines",
  wrong_category: "Listed in the wrong category",
  missing_specs: "Missing specifications",
  price_unrealistic: "Price looks unrealistic",
  duplicate: "Duplicate of another listing",
  ip_concern: "Brand or intellectual property concern",
};
export const reasonLabel = (code: string | null | undefined): string | null =>
  code ? (MODERATION_REASON_LABELS[code as keyof typeof MODERATION_REASON_LABELS] ?? code.replace(/_/g, " ")) : null;

/** PRD-10 history `type` → sentence. */
export function historyLabel(type: string): string {
  const map: Record<string, string> = {
    created: "Draft created",
    submitted: "Submitted for review",
    revision_submitted: "Changes submitted for review",
    approved: "Approved by moderation",
    rejected: "Rejected by moderation",
    changes_requested: "Changes requested by moderation",
    archived: "Archived",
    unarchived: "Restored from the archive",
    category_reassigned: "Category changed by moderation",
    appeal_opened: "Appeal submitted",
    appeal_decided: "Appeal decided",
  };
  return map[type] ?? type.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export const DOC_KIND_LABELS: Record<ProductDocumentKind, string> = {
  spec_sheet: "Spec sheet",
  test_report: "Test report",
  certificate: "Certificate",
  other: "Other document",
};

/** Common trade units offered in the form (the API accepts any unit up to 20 characters). */
export const UNIT_OPTIONS = [
  "pc",
  "pair",
  "set",
  "dozen",
  "kg",
  "metric ton",
  "metre",
  "yard",
  "roll",
  "carton",
] as const;

export const PRICE_TYPE_LABELS = { fixed: "Fixed price", range: "Price range", tiered: "Tiered by quantity" } as const;

/** "$1.20 – $1.65", "$1.20", or null when no price is set. */
export function priceRange(min: MoneyValue | null, max: MoneyValue | null): string | null {
  if (!min && !max) return null;
  if (min && max && min.amountMinor !== max.amountMinor) return `${formatMoney(min)} – ${formatMoney(max)}`;
  return formatMoney((min ?? max)!);
}

export const qty = (n: number) => n.toLocaleString("en-US");
