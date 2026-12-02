// Supplier RFQ marketplace links (WF-046, `/supplier/rfqs/:id`) and the pages they lead to: the quotation composer
// (WF-047, T3-28) for "Quote Now", an existing quotation, and the Verification Center for a verification lock.
export const VERIFICATION_PATH = "/supplier/verification";

export const rfqHref = (id: string) => `/supplier/rfqs/${encodeURIComponent(id)}`;

/** WF-047 composer prefilled from the RFQ (SQT-02 `rfqId`). */
export const composerHref = (id: string) =>
  `/supplier/quotations/new?rfq=${encodeURIComponent(id)}`;

export const quotationHref = (id: string) => `/supplier/quotations/${encodeURIComponent(id)}`;
