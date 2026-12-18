/**
 * Policy pages under `/legal/:doc` (spec 03 public routes; footer "Policies" column and "Dispute resolution").
 * D-19 / SEO-17: each page carries a full draft text (components/content/legal/*) describing the system as built,
 * with bracketed placeholders for what the founder must supply. Every page keeps the "DRAFT – not approved" banner,
 * a (Draft) title and noindex until the founder (ideally with a lawyer) approves the texts and sets
 * LEGAL_TEXT_APPROVED=true. Only titles and a one-line scope live here; the texts are in LEGAL_TEXTS.
 */
export interface LegalDoc {
  slug: string;
  title: string;
  /** What the document covers (the page description). */
  scope: string;
}

export const LEGAL_DOCS: readonly LegalDoc[] = [
  {
    slug: "terms",
    title: "Terms of Use",
    scope: "the agreement between Tenzen.shop and the businesses that use the marketplace",
  },
  {
    slug: "privacy",
    title: "Privacy Policy",
    scope: "what personal data Tenzen.shop collects, why, how long it is kept and your rights over it",
  },
  {
    slug: "cookies",
    title: "Cookie Policy",
    scope: "the strictly necessary cookies and the browser storage Tenzen.shop uses",
  },
  {
    slug: "supplier-terms",
    title: "Supplier Terms",
    scope: "verification, listings, quotations, orders, documents, conduct and suspension for suppliers",
  },
  {
    slug: "buyer-terms",
    title: "Buyer Terms",
    scope: "inquiries, RFQs, orders, paying suppliers directly, delivery and reviews for buyers",
  },
  {
    slug: "refund",
    title: "Refund Policy",
    scope: "how refunds are decided, paid by the supplier and recorded on Tenzen.shop",
  },
  {
    slug: "shipping",
    title: "Shipping Policy",
    scope: "how shipments arranged between buyers and suppliers are recorded and tracked on Tenzen.shop",
  },
  {
    slug: "dispute-resolution",
    title: "Dispute Policy",
    scope: "how buyers and suppliers open order disputes and how Tenzen staff mediate and resolve them",
  },
  {
    slug: "prohibited-items",
    title: "Prohibited Items",
    scope: "the products that may not be listed or traded on Tenzen.shop",
  },
];

export const DRAFT_LABEL = "DRAFT – not legal advice";

/** SEO-17: the banner every /legal/* page shows until the founder approves the texts (server/legal.ts). */
export const LEGAL_DRAFT_BANNER = "DRAFT – not approved";

/** Every /legal/* path: the policy pages plus WF-089 verification criteria (sitemap, SEO-17). */
export const LEGAL_PATHS: readonly string[] = [
  ...LEGAL_DOCS.map((d) => `/legal/${d.slug}`),
  "/legal/verification-criteria",
];

export function legalDoc(slug: string): LegalDoc | null {
  return LEGAL_DOCS.find((d) => d.slug === slug) ?? null;
}
