// Supplier RFQ marketplace links (WF-046, `/supplier/rfqs/:id`) and the pages they lead to: the quotation composer
// (WF-047, T3-28) for "Quote Now", an existing quotation, and the Verification Center for a verification lock.
export const VERIFICATION_PATH = "/supplier/verification";
export const ONBOARDING_PATH = "/onboarding/supplier";

/**
 * B-81 (approved D-31): why a `pending` company sees a limited RFQ marketplace. `verification` = registration finished,
 * so open `all_verified` RFQs show read-only with the quote lock; `registration` = still registering, so only invited
 * RFQs show. `false` = the company is active (or suspended, which has its own notices).
 */
export type AccountPending = "registration" | "verification" | false;

export const rfqHref = (id: string) => `/supplier/rfqs/${encodeURIComponent(id)}`;

/** WF-047 composer prefilled from the RFQ (SQT-02 `rfqId`). */
export const composerHref = (id: string) =>
  `/supplier/quotations/new?rfq=${encodeURIComponent(id)}`;

export const quotationHref = (id: string) => `/supplier/quotations/${encodeURIComponent(id)}`;
