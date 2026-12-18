import { BUYER_TERMS } from "./buyer-terms";
import { COOKIES } from "./cookies";
import { DISPUTES } from "./disputes";
import { PRIVACY } from "./privacy";
import { PROHIBITED_ITEMS } from "./prohibited-items";
import { REFUND } from "./refund";
import { SHIPPING } from "./shipping";
import { SUPPLIER_TERMS } from "./supplier-terms";
import { TERMS } from "./terms";
import type { LegalText } from "./types";

export * from "./types";

/** The text of each /legal/:doc page, keyed by LEGAL_DOCS slug (legal-texts.test.ts checks both lists match). */
export const LEGAL_TEXTS: Readonly<Record<string, LegalText>> = {
  terms: TERMS,
  privacy: PRIVACY,
  cookies: COOKIES,
  "supplier-terms": SUPPLIER_TERMS,
  "buyer-terms": BUYER_TERMS,
  refund: REFUND,
  shipping: SHIPPING,
  "dispute-resolution": DISPUTES,
  "prohibited-items": PROHIBITED_ITEMS,
};

export function legalText(slug: string): LegalText | null {
  return LEGAL_TEXTS[slug] ?? null;
}
