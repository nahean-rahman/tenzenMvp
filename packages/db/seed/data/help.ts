// FICTIONAL Help Center content (WF-030, scope §6.7, D-19/D-20). Every article is labelled DRAFT and restates only
// approved rules (docs/BUSINESS_RULES.md, cited per article) so nothing here invents policy. Plain text bodies;
// paragraphs are separated by a blank line.

/** WF-030 categories (scope §3: "Orders & Buy Now" becomes "Orders & order requests", D-01). */
export const HELP_CATEGORIES = [
  "RFQs & Quotations",
  "Orders & order requests",
  "Shipping & Delivery",
  "Verification & Trust",
] as const;
export type HelpCategory = (typeof HELP_CATEGORIES)[number];

export const DRAFT_NOTE = "DRAFT: sample help content for review (fictional). Final wording needs founder approval.";

export interface KbDef {
  id: string; // KB-0101
  slug: string;
  title: string;
  category: HelpCategory;
  /** Category written by seeds before M2 (repaired on existing databases only while untouched). */
  legacyCategory?: string;
  /** Body written by seeds before M2 (without the DRAFT note). */
  legacyBody?: string;
  tags: string[];
  /** Approved rules the body restates. */
  rules: string[];
  body: string;
}

const draft = (body: string) => `${DRAFT_NOTE}\n\n${body}`;

/** M0 articles KB-0101..0105, now filed under the WF-030 categories and labelled DRAFT. */
const LEGACY: (Omit<KbDef, "body" | "legacyBody"> & { text: string })[] = [
  {
    id: "KB-0101",
    slug: "how-to-confirm-delivery",
    title: "How to confirm delivery",
    category: "Shipping & Delivery",
    legacyCategory: "Orders",
    tags: ["orders"],
    rules: ["BR-ORD-14", "BR-ORD-16"],
    text: "Open the order, check the shipment condition and select Confirm delivery. If you do nothing, delivery is confirmed automatically 7 days after it is marked delivered, unless a dispute is open.",
  },
  {
    id: "KB-0102",
    slug: "getting-verified",
    title: "Getting your company verified",
    category: "Verification & Trust",
    legacyCategory: "Verification",
    tags: ["verification"],
    rules: ["BR-VER-03", "BR-VER-06", "BR-VER-18"],
    text: "Upload your trade licence and TIN, then submit your case. A reviewer answers within 3 business days or asks for more information.",
  },
  {
    id: "KB-0103",
    slug: "understanding-incoterms",
    title: "Understanding Incoterms on Tenzen",
    category: "Shipping & Delivery",
    legacyCategory: "Shipping",
    tags: ["shipping"],
    rules: [],
    text: "FOB means the supplier delivers goods onto the vessel at the port of loading. After that, cost and risk pass to the buyer. Other terms are listed in the quotation form.",
  },
  {
    id: "KB-0104",
    slug: "opening-a-dispute",
    title: "Opening a dispute",
    category: "Orders & order requests",
    legacyCategory: "Disputes",
    tags: ["disputes"],
    rules: ["BR-ORD-02"],
    text: "Disputes can be opened from the order page. Describe the problem, upload evidence and state the amount you claim. An open dispute holds payment clearance.",
  },
  {
    id: "KB-0105",
    slug: "how-clearance-works",
    title: "How payment clearance works",
    category: "Orders & order requests",
    legacyCategory: "Payments",
    tags: ["payments"],
    rules: ["BR-ORD-18"],
    text: "Three days after delivery is confirmed and with no open dispute, an order becomes eligible for clearance. Finance then clears it and the supplier settlement follows.",
  },
];

const M2: KbDef[] = [
  {
    id: "KB-0106",
    slug: "posting-an-rfq",
    title: "Posting a request for quotation (RFQ)",
    category: "RFQs & Quotations",
    tags: ["faq", "rfqs"],
    rules: ["BR-RFQ-02", "BR-RFQ-03", "BR-RFQ-04", "BR-RFQ-10", "BR-RFQ-16", "BR-RFQ-17"],
    body: draft(
      "Sign in as a buyer and choose Post RFQ. You can save the request as a draft at any step and come back later.\n\n" +
        "When you submit, the RFQ is published and verified suppliers whose main categories match are notified. Choose who may quote: all verified suppliers, Verified Exporters only, or specific suppliers you invite. Invited RFQs are visible only to the suppliers you invite.\n\n" +
        "Quotes are accepted until the deadline, 30 days after publishing unless you set another date. You can edit the RFQ, extend the deadline or close it at any time.",
    ),
  },
  {
    id: "KB-0107",
    slug: "comparing-and-awarding-quotes",
    title: "Comparing and awarding quotations",
    category: "RFQs & Quotations",
    tags: ["quotations"],
    rules: ["BR-RFQ-08", "BR-RFQ-15", "BR-QT-05", "BR-QT-06", "BR-QT-07", "BR-QT-08"],
    body: draft(
      "Select two to four quotations and choose Compare to see prices, MOQ, lead time and terms side by side. The total is always quantity times unit price.\n\n" +
        "You can ask a supplier to revise a quotation (choose the fields and add a note); the supplier sends a new version. You can also reject a quotation with a reason.\n\n" +
        "Accepting a quotation awards the RFQ. Every other open quotation is marked Not Selected, and an order is created and sent to the supplier for acceptance.",
    ),
  },
  {
    id: "KB-0108",
    slug: "quotation-validity",
    title: "How long a quotation is valid",
    category: "RFQs & Quotations",
    tags: ["quotations"],
    rules: ["BR-QT-02", "BR-QT-03", "BR-QT-04"],
    body: draft(
      "A quotation is valid for 14 days from submission unless the supplier sets another date. When the validity date passes, an open quotation expires and can no longer be accepted.\n\n" +
        "A supplier may withdraw a submitted or revised quotation and must give a reason.",
    ),
  },
  {
    id: "KB-0109",
    slug: "order-statuses",
    title: "Order statuses and cancellations",
    category: "Orders & order requests",
    tags: ["faq", "orders"],
    rules: ["BR-ORD-01", "BR-ORD-02", "BR-ORD-05", "BR-ORD-06", "BR-ORD-07"],
    body: draft(
      "An order moves through Pending Supplier Acceptance, Accepted, Processing, Ready for Shipment, Shipped, In Transit, Delivered, Payment Cleared and Completed.\n\n" +
        "The supplier accepts or rejects the order (a rejection always has a reason). If the supplier does not respond within 5 days, the order is cancelled automatically and both sides are told.\n\n" +
        "You can cancel an order yourself while it is a draft or waiting for supplier acceptance; a reason is required. A dispute does not change the order status: the order shows a dispute badge instead.",
    ),
  },
  {
    id: "KB-0110",
    slug: "tracking-your-shipment",
    title: "Tracking your shipment",
    category: "Shipping & Delivery",
    tags: ["faq", "shipping"],
    rules: ["BR-SHP-02", "BR-SHP-03", "BR-SHP-04", "BR-SHP-05", "BR-ORD-21"],
    body: draft(
      "Suppliers enter the carrier, tracking number (AWB or B/L) and ETA on the order, with a link to the carrier's own tracking page. Tenzen does not connect to live carrier systems.\n\n" +
        "If a shipment is marked shipped without a tracking number, the order is flagged and you can remind the supplier. Delays are shown with a reason (port congestion, vessel delay, customs, weather, production delay or other) and a new ETA.\n\n" +
        "Shipping documents such as the commercial invoice, packing list, B/L or AWB and certificate of origin are attached to the order, and you can download them all at once.",
    ),
  },
  {
    id: "KB-0111",
    slug: "verification-levels",
    title: "What Verified, Verified Exporter and Audited Factory mean",
    category: "Verification & Trust",
    tags: ["faq", "verification"],
    rules: ["BR-VER-03", "BR-VER-04", "BR-VER-14", "BR-VER-15"],
    body: draft(
      "Verified: the supplier's trade licence, TIN/BIN, proof of ownership and factory evidence were reviewed and approved. Verified Exporter: in addition, an export registration certificate (ERC). Audited Factory: in addition, a third-party audit report.\n\n" +
        "A level is granted only while every document it needs, and every document of the lower levels, is approved and not expired.\n\n" +
        "Suppliers that are not yet verified do not appear in search or supplier lists.",
    ),
  },
  {
    id: "KB-0112",
    slug: "sending-a-product-inquiry",
    title: "Sending an inquiry about a product",
    category: "RFQs & Quotations",
    tags: ["faq", "inquiries", "product-faq"],
    rules: ["BR-INQ-02", "BR-INQ-03", "BR-INQ-05", "BR-INQ-06"],
    body: draft(
      "On a product page choose Send inquiry, enter the quantity and your message, and send. The supplier is notified straight away, and you are notified when they reply.\n\n" +
        "In the conversation you can ask the supplier for a quotation, or turn the inquiry into an RFQ to collect quotes from several suppliers.",
    ),
  },
  {
    id: "KB-0113",
    slug: "product-verification-badge",
    title: "What the badge on a product means",
    category: "Verification & Trust",
    tags: ["verification", "product-faq"],
    rules: ["BR-VER-14", "BR-VER-15"],
    body: draft(
      "The badge on a product shows the verification level of the supplier selling it: Verified, Verified Exporter or Audited Factory. Products of suppliers that are not yet verified are not listed in search.",
    ),
  },
];

export const KB_ARTICLES: KbDef[] = [
  ...LEGACY.map(({ text, ...k }): KbDef => ({ ...k, legacyBody: text, body: draft(text) })),
  ...M2,
];
