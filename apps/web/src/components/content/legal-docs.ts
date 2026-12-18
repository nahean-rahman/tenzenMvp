/**
 * Policy pages under `/legal/:doc` (spec 03 public routes; footer "Policies" column and "Dispute resolution").
 * D-19: until the founder supplies approved texts, every page is a placeholder clearly marked
 * "DRAFT – not legal advice". Only titles and a one-line scope are given here; no policy terms are invented
 * (CLAUDE.md: never invent business rules).
 */
export interface LegalDoc {
  slug: string;
  title: string;
  /** What the final document will cover (a description of the page, not a policy term). */
  scope: string;
}

export const LEGAL_DOCS: readonly LegalDoc[] = [
  {
    slug: "terms",
    title: "Terms of Service",
    scope: "the agreement between Tenzen.shop and the buyers and suppliers who use the marketplace",
  },
  {
    slug: "privacy",
    title: "Privacy Policy",
    scope: "what personal data Tenzen.shop collects, why, how long it is kept and your rights over it",
  },
  {
    slug: "shipping",
    title: "Shipping Policy",
    scope: "how shipments arranged between buyers and suppliers are recorded and tracked on Tenzen.shop",
  },
  {
    slug: "refund-dispute",
    title: "Refund & Dispute Policy",
    scope: "how refunds are requested and how order disputes are raised and reviewed",
  },
  {
    slug: "prohibited-items",
    title: "Prohibited Items",
    scope: "the products that may not be listed or traded on Tenzen.shop",
  },
  {
    slug: "dispute-resolution",
    title: "Dispute Resolution",
    scope: "the steps Tenzen staff follow when a buyer or supplier opens a dispute",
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
