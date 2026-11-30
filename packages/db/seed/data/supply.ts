// FICTIONAL M1 "Supply side" seed data (docs/reviews/M1/scope.md §3-4, D-20). Companies, people and documents are
// invented; e-mail addresses use the reserved domain example.test. These rows extend spec 11 (SUP-1001..1014) so
// every verification state, every product moderation state and the M1 admin queues have something to show.
import type { SType, VLevel } from "./parties";

export type CaseStatus =
  | "not_started"
  | "submitted"
  | "in_review"
  | "info_requested"
  | "resubmitted"
  | "approved"
  | "rejected"
  | "escalated";
export type DocStatus =
  | "not_uploaded"
  | "pending_review"
  | "approved"
  | "rejected"
  | "info_requested"
  | "expiring"
  | "expired";
export type DocKind = "trade_license" | "tin_bin" | "ownership" | "factory_evidence" | "erc";

export interface M1DocDef {
  kind: DocKind;
  status: DocStatus;
  number?: string;
  issuer?: string;
  rejectReasonCode?: string;
  comment?: string;
}

export interface M1SupplierDef {
  id: string; // SUP-1015
  caseId: string; // VC-312
  legalName: string;
  slug: string;
  type: SType;
  since: number;
  staff: number;
  division: string;
  district: string;
  area: string;
  postcode: string;
  level: VLevel; // current level on the company
  levelRequested: VLevel;
  caseStatus: CaseStatus;
  onboardingStep: number;
  onboardingDone: boolean;
  categories: string[];
  products: string[];
  /** Export markets as @tenzen/shared EXPORT_MARKETS region codes (M2 CTO decision D10). */
  markets: string[];
  owner: { name: string; email: string; designation: string };
  docs: M1DocDef[];
  /** Day offset from NOW when the case was submitted (negative = in the past). */
  submittedDay?: number;
  extra?: {
    infoRequestTemplate?: string;
    infoRequestMessage?: string;
    resubmissionNote?: string;
    decisionReason?: string;
    escalationReason?: string;
    /**
     * Legal changes held for re-review, in the format SUP-02 writes and VCASE-07 applies (BR-VER-08): `legalName` or
     * `legal.<SupplierLegal field>`, `from` = the approved value, `to` = the value approval puts on the live profile.
     */
    pendingChanges?: Record<string, { from: unknown; to: unknown }>;
  };
}

/** One supplier per verification state that spec 11 does not already cover (approved levels and VC-311 do). */
export const M1_SUPPLIERS: M1SupplierDef[] = [
  {
    id: "SUP-1015",
    caseId: "VC-312",
    legalName: "Jamuna Agro Processing Ltd.",
    slug: "jamuna-agro-processing",
    type: "manufacturer",
    since: 2019,
    staff: 120,
    division: "Rajshahi",
    district: "Sirajganj",
    area: "Shahjadpur",
    postcode: "6770",
    level: "unverified",
    levelRequested: "verified",
    caseStatus: "not_started",
    onboardingStep: 3,
    onboardingDone: false,
    categories: ["agro-products"],
    products: ["Mustard oil", "Puffed rice"],
    markets: [],
    owner: {
      name: "Rafiqul Bari",
      email: "rafiqul.bari@example.test",
      designation: "Managing Director",
    },
    docs: [],
  },
  {
    id: "SUP-1016",
    caseId: "VC-313",
    legalName: "Surma Tea Exports Ltd.",
    slug: "surma-tea-exports",
    type: "manufacturer_exporter",
    since: 2005,
    staff: 540,
    division: "Sylhet",
    district: "Moulvibazar",
    area: "Sreemangal",
    postcode: "3210",
    level: "unverified",
    levelRequested: "verified_exporter",
    caseStatus: "submitted",
    onboardingStep: 8,
    onboardingDone: true,
    categories: ["agro-products"],
    products: ["CTC black tea", "Green tea"],
    markets: ["UK", "ME"],
    owner: {
      name: "Anwar Chowdhury",
      email: "anwar.chowdhury@example.test",
      designation: "Director",
    },
    submittedDay: -1,
    docs: [
      {
        kind: "trade_license",
        status: "pending_review",
        number: "TL-2005-3318",
        issuer: "Sreemangal Pourashava",
      },
      {
        kind: "tin_bin",
        status: "pending_review",
        number: "TIN-5521",
        issuer: "National Board of Revenue",
      },
      { kind: "ownership", status: "pending_review" },
      { kind: "factory_evidence", status: "pending_review" },
      {
        kind: "erc",
        status: "pending_review",
        number: "ERC-9120",
        issuer: "Chief Controller of Imports and Exports",
      },
    ],
  },
  {
    id: "SUP-1017",
    caseId: "VC-314",
    legalName: "Bhairab Footwear Works",
    slug: "bhairab-footwear-works",
    type: "manufacturer",
    since: 2013,
    staff: 230,
    division: "Dhaka",
    district: "Kishoreganj",
    area: "Bhairab",
    postcode: "2350",
    level: "unverified",
    levelRequested: "verified",
    caseStatus: "in_review",
    onboardingStep: 8,
    onboardingDone: true,
    categories: ["footwear"],
    products: ["Leather sandals", "Casual shoes"],
    markets: [],
    owner: {
      name: "Jahangir Alam",
      email: "jahangir.alam@example.test",
      designation: "Proprietor",
    },
    submittedDay: -4,
    docs: [
      {
        kind: "trade_license",
        status: "approved",
        number: "TL-2013-0907",
        issuer: "Bhairab Pourashava",
      },
      {
        kind: "tin_bin",
        status: "pending_review",
        number: "TIN-6634",
        issuer: "National Board of Revenue",
      },
      { kind: "ownership", status: "pending_review" },
      { kind: "factory_evidence", status: "pending_review" },
    ],
  },
  {
    id: "SUP-1018",
    caseId: "VC-315",
    legalName: "Rangpur Handloom Collective",
    slug: "rangpur-handloom-collective",
    type: "trader",
    since: 2017,
    staff: 60,
    division: "Rangpur",
    district: "Rangpur",
    area: "Shatrangi Para",
    postcode: "5400",
    level: "unverified",
    levelRequested: "verified",
    caseStatus: "resubmitted",
    onboardingStep: 8,
    onboardingDone: true,
    categories: ["handicrafts"],
    products: ["Shataranji rugs", "Handloom cushion covers"],
    markets: ["EU"],
    owner: {
      name: "Shirin Akhter",
      email: "shirin.akhter@example.test",
      designation: "Coordinator",
    },
    submittedDay: -9,
    extra: {
      infoRequestTemplate: "document_unclear",
      infoRequestMessage:
        "The ownership document is cut off at the bottom. Please upload all pages of the partnership deed.",
      resubmissionNote: "Uploaded the full partnership deed (6 pages) and a new factory photo set.",
    },
    docs: [
      {
        kind: "trade_license",
        status: "approved",
        number: "TL-2017-2290",
        issuer: "Rangpur City Corporation",
      },
      {
        kind: "tin_bin",
        status: "approved",
        number: "TIN-7710",
        issuer: "National Board of Revenue",
      },
      { kind: "ownership", status: "pending_review" },
      { kind: "factory_evidence", status: "pending_review" },
    ],
  },
  {
    id: "SUP-1019",
    caseId: "VC-316",
    legalName: "Kushtia Pottery Works",
    slug: "kushtia-pottery-works",
    type: "manufacturer",
    since: 2014,
    staff: 45,
    division: "Khulna",
    district: "Kushtia",
    area: "Kumarkhali",
    postcode: "7010",
    level: "unverified",
    levelRequested: "verified",
    caseStatus: "rejected",
    onboardingStep: 8,
    onboardingDone: true,
    categories: ["ceramics", "handicrafts"],
    products: ["Terracotta planters", "Clay cookware"],
    markets: [],
    owner: { name: "Abdul Mannan", email: "abdul.mannan@example.test", designation: "Owner" },
    submittedDay: -20,
    extra: {
      decisionReason:
        "The trade licence expired in June 2025 and the name on the TIN certificate does not match the legal name.",
    },
    docs: [
      {
        kind: "trade_license",
        status: "rejected",
        number: "TL-2014-0115",
        issuer: "Kumarkhali Pourashava",
        rejectReasonCode: "expired",
        comment: "Licence expired on 30 Jun 2025. Upload the renewed licence.",
      },
      {
        kind: "tin_bin",
        status: "rejected",
        number: "TIN-8102",
        issuer: "National Board of Revenue",
        rejectReasonCode: "name_mismatch",
        comment: "TIN is issued to a different business name.",
      },
      { kind: "ownership", status: "approved" },
      { kind: "factory_evidence", status: "approved" },
    ],
  },
  {
    id: "SUP-1020",
    caseId: "VC-317",
    legalName: "Barishal Coir Industries",
    slug: "barishal-coir-industries",
    type: "manufacturer_exporter",
    since: 2010,
    staff: 310,
    division: "Barishal",
    district: "Barishal",
    area: "Kawnia",
    postcode: "8200",
    level: "unverified",
    levelRequested: "verified_exporter",
    caseStatus: "escalated",
    onboardingStep: 8,
    onboardingDone: true,
    categories: ["handicrafts", "rugs-mats"],
    products: ["Coir doormats", "Coir rope"],
    markets: ["EU", "AU"],
    owner: {
      name: "Mostafa Kamal",
      email: "mostafa.kamal@example.test",
      designation: "Managing Partner",
    },
    submittedDay: -12,
    extra: {
      escalationReason:
        "Ownership deed lists three partners but the trade licence names one proprietor. Needs a second reviewer.",
    },
    docs: [
      {
        kind: "trade_license",
        status: "approved",
        number: "TL-2010-4471",
        issuer: "Barishal City Corporation",
      },
      {
        kind: "tin_bin",
        status: "approved",
        number: "TIN-9043",
        issuer: "National Board of Revenue",
      },
      { kind: "ownership", status: "pending_review" },
      { kind: "factory_evidence", status: "approved" },
      {
        kind: "erc",
        status: "approved",
        number: "ERC-9377",
        issuer: "Chief Controller of Imports and Exports",
      },
    ],
  },
  {
    id: "SUP-1021",
    caseId: "VC-318",
    legalName: "Feni Bamboo Crafts Ltd.",
    slug: "feni-bamboo-crafts",
    type: "manufacturer",
    since: 2012,
    staff: 150,
    division: "Chattogram",
    district: "Feni",
    area: "Chhagalnaiya",
    postcode: "3910",
    level: "verified",
    levelRequested: "verified",
    caseStatus: "in_review",
    onboardingStep: 8,
    onboardingDone: true,
    categories: ["handicrafts"],
    products: ["Bamboo trays", "Bamboo lampshades"],
    markets: ["US", "EU"],
    owner: {
      name: "Nurul Amin",
      email: "nurul.amin@example.test",
      designation: "Managing Director",
    },
    submittedDay: -60,
    // Approved earlier; the owner changed legal fields after approval, so only these go back to review (BR-VER-08).
    extra: {
      pendingChanges: {
        // from = the seeded live values (registration_no C-<118000 + n>, the trade licence document below).
        "legal.registrationNumber": { from: "C-119021", to: "C-119021/2026" },
        "legal.tradeLicense": {
          from: { number: "TL-2012-5530", issuingAuthority: "Feni Pourashava", expiresAt: "2027-06-30" },
          to: { number: "TL-2026-0417", issuingAuthority: "Feni Pourashava", expiresAt: "2028-06-30" },
        },
      },
    },
    docs: [
      {
        kind: "trade_license",
        status: "pending_review",
        number: "TL-2012-5530",
        issuer: "Feni Pourashava",
      },
      {
        kind: "tin_bin",
        status: "approved",
        number: "TIN-9318",
        issuer: "National Board of Revenue",
      },
      { kind: "ownership", status: "approved" },
      { kind: "factory_evidence", status: "approved" },
    ],
  },
];

/** Contact designation of the spec 11 supplier owners (invented). */
export const OWNER_DESIGNATION = "Managing Director";

/** Third-level categories (multi-level tree, WF-065) with the HS subheading each maps to (WF-066). */
export const LEVEL3_CATEGORIES: { parent: string; slug: string; name: string; hs: string }[] = [
  { parent: "knitwear", slug: "t-shirts", name: "T-Shirts", hs: "6109.10" },
  { parent: "knitwear", slug: "polo-shirts", name: "Polo Shirts", hs: "6105.10" },
  { parent: "knitwear", slug: "hoodies-sweatshirts", name: "Hoodies & Sweatshirts", hs: "6110.20" },
  { parent: "jute-bags", slug: "jute-tote-bags", name: "Jute Tote Bags", hs: "6305.10" },
  { parent: "jute-bags", slug: "jute-shopping-bags", name: "Jute Shopping Bags", hs: "6305.10" },
  { parent: "towels", slug: "kitchen-towels", name: "Kitchen Towels", hs: "6302.60" },
  { parent: "wallets-belts", slug: "leather-wallets", name: "Leather Wallets", hs: "4202.31" },
  { parent: "casual-shoes", slug: "canvas-shoes", name: "Canvas Shoes", hs: "6404.19" },
  {
    parent: "frozen-shrimp",
    slug: "black-tiger-shrimp",
    name: "Black Tiger Shrimp",
    hs: "0306.17",
  },
];

/** WF-065 states: one Archived and one Hidden sub-category. */
export const STATE_CATEGORIES: {
  parent: string;
  slug: string;
  name: string;
  status: "active" | "archived";
  visibility: "public" | "hidden";
}[] = [
  {
    parent: "handicrafts",
    slug: "terracotta-decor",
    name: "Terracotta Decor",
    status: "archived",
    visibility: "public",
  },
  {
    parent: "agro-products",
    slug: "frozen-vegetables",
    name: "Frozen Vegetables",
    status: "active",
    visibility: "hidden",
  },
];

/** HS headings the new subheadings hang under (the spec 11 seed has chapters 61 and 64 only). */
export const HS_HEADINGS: { code: string; parent: string; description: string }[] = [
  { code: "6105", parent: "61", description: "Men's or boys' shirts, knitted or crocheted" },
  {
    code: "6404",
    parent: "64",
    description: "Footwear with outer soles of rubber, plastics or leather and textile uppers",
  },
];

/** HS subheadings with informational duty notes as shown on WF-066 (fictional sample values, not tariff advice). */
export const HS_SUBHEADINGS: {
  code: string;
  parent: string;
  description: string;
  eu: string;
  us: string;
}[] = [
  {
    code: "6305.10",
    parent: "6305",
    description: "Sacks and bags of jute or other bast fibres",
    eu: "EU GSP 0% (sample)",
    us: "US 6.3% (sample)",
  },
  {
    code: "6302.60",
    parent: "6302",
    description: "Toilet and kitchen linen, terry towelling, of cotton",
    eu: "EU GSP 0% (sample)",
    us: "US 9.1% (sample)",
  },
  {
    code: "6105.10",
    parent: "6105",
    description: "Men's or boys' shirts, knitted or crocheted, of cotton",
    eu: "EU GSP 0% (sample)",
    us: "US 19.7% (sample)",
  },
  {
    code: "6109.10",
    parent: "6109",
    description: "T-shirts, singlets and other vests, knitted, of cotton",
    eu: "EU GSP 0% (sample)",
    us: "US 16.5% (sample)",
  },
  {
    code: "6110.20",
    parent: "6110",
    description: "Jerseys, pullovers and similar, knitted, of cotton",
    eu: "EU GSP 0% (sample)",
    us: "US 16.5% (sample)",
  },
  {
    code: "4202.31",
    parent: "4202",
    description: "Wallets and similar, outer surface of leather",
    eu: "EU GSP 0% (sample)",
    us: "US 8% (sample)",
  },
  {
    code: "6404.19",
    parent: "6404",
    description: "Footwear with outer soles of rubber or plastics and textile uppers",
    eu: "EU GSP 0% (sample)",
    us: "US 37.5% (sample)",
  },
  {
    code: "0306.17",
    parent: "0306",
    description: "Frozen shrimps and prawns",
    eu: "EU GSP 0% (sample)",
    us: "US 0% (sample)",
  },
];

/** Products in every moderation state (08 §F). Prices in USD cents per unit. */
export interface M1ProductDef {
  id: string;
  supplier: string;
  sub: string;
  top: string;
  name: string;
  sku: string;
  keywords: string[];
  status: "draft" | "pending_review" | "rejected" | "changes_requested" | "archived";
  min: number;
  max: number;
  moq: number;
  unit: string;
  lead: number;
  materials: string;
  description: string;
  /** Revision 1 (the submission) and its review, when the product has been submitted. */
  revision?: {
    status: "pending_review" | "rejected" | "changes_requested" | "approved";
    submittedDay: number;
    reviewedDay?: number;
    reasonCode?: string;
    comments?: Record<string, string>;
  };
  archivedFrom?: "approved" | "draft";
}

export const M1_PRODUCTS: M1ProductDef[] = [
  {
    id: "PRD-6302",
    supplier: "SUP-1001",
    sub: "jute-bags",
    top: "jute-products",
    name: "Jute Wine Bottle Bag with Rope Handle",
    sku: "RJ-WINE-01",
    keywords: ["wine bag", "bottle bag", "gift bag"],
    status: "draft",
    min: 45,
    max: 70,
    moq: 2000,
    unit: "pc",
    lead: 25,
    materials: "Natural jute, cotton rope",
    description:
      "Single-bottle jute gift bag with drawstring rope handle. Draft, not yet submitted.",
  },
  {
    id: "PRD-6303",
    supplier: "SUP-1001",
    sub: "rugs-mats",
    top: "handicrafts",
    name: "Braided Jute Placemat Set of 6",
    sku: "RJ-PLACE-06",
    keywords: ["placemat", "table mat", "jute mat"],
    status: "pending_review",
    min: 38,
    max: 52,
    moq: 500,
    unit: "set",
    lead: 30,
    materials: "Braided golden jute",
    description:
      "Round braided jute placemats, 35 cm, six per set, shrink-wrapped with a printed card.",
    revision: { status: "pending_review", submittedDay: -2 },
  },
  {
    id: "PRD-6304",
    supplier: "SUP-1001",
    sub: "jute-bags",
    top: "jute-products",
    name: "Laminated Jute Tote with Brand Print",
    sku: "RJ-TOTE-BR",
    keywords: ["tote", "branded tote", "promotional bag"],
    status: "rejected",
    min: 120,
    max: 190,
    moq: 1000,
    unit: "pc",
    lead: 30,
    materials: "Jute 10oz, PP lamination",
    description: "Laminated jute tote. Sample images show a third-party sports brand logo.",
    revision: {
      status: "rejected",
      submittedDay: -10,
      reviewedDay: -5,
      reasonCode: "ip_concern",
      comments: {
        images:
          "Product images show a third-party brand logo. Remove branded artwork or upload proof of authorization.",
      },
    },
  },
  {
    id: "PRD-6305",
    supplier: "SUP-1001",
    sub: "hessian-fabric",
    top: "jute-products",
    name: "Hessian Garden Sack 50 L",
    sku: "RJ-SACK-50",
    keywords: ["garden sack", "hessian sack", "planter bag"],
    status: "changes_requested",
    min: 55,
    max: 80,
    moq: 3000,
    unit: "pc",
    lead: 20,
    materials: "Natural hessian 12oz",
    description: "Heavy hessian sack for garden leaves and planting, with two side handles.",
    revision: {
      status: "changes_requested",
      submittedDay: -6,
      reviewedDay: -3,
      reasonCode: "missing_specs",
      comments: {
        attributes: "Add the fabric weight (oz or GSM) and the sack dimensions.",
        images: "Add at least 3 images, including one showing the handles.",
      },
    },
  },
  {
    id: "PRD-6306",
    supplier: "SUP-1001",
    sub: "jute-bags",
    top: "jute-products",
    name: "Jute Christmas Stocking (seasonal)",
    sku: "RJ-XMAS-ST",
    keywords: ["christmas", "stocking", "seasonal"],
    status: "archived",
    min: 60,
    max: 85,
    moq: 1000,
    unit: "pc",
    lead: 35,
    materials: "Natural jute, red cotton trim",
    description: "Seasonal jute stocking with embroidered trim. Archived after the 2025 season.",
    revision: { status: "approved", submittedDay: -80, reviewedDay: -78 },
    archivedFrom: "approved",
  },
  {
    id: "PRD-6307",
    supplier: "SUP-1004",
    sub: "wallets-belts",
    top: "leather-goods",
    name: "Slim Card Holder, Genuine Leather",
    sku: "PL-CARD-01",
    keywords: ["card holder", "slim wallet"],
    status: "rejected",
    min: 180,
    max: 260,
    moq: 300,
    unit: "pc",
    lead: 21,
    materials: "Leather (claimed)",
    description: "Slim card holder with three slots.",
    revision: {
      status: "rejected",
      submittedDay: -8,
      reviewedDay: -6,
      reasonCode: "misleading_claims",
      comments: {
        materials:
          "Photos show PU-coated material; remove the 'genuine leather' claim or upload a material test report.",
      },
    },
  },
];

export const STAFF_INVITES: {
  key: string;
  email: string;
  staffRole: "moderator" | "finance" | "support" | "verification";
  status: "pending" | "expired" | "revoked";
  expiresDay: number;
  sentDay: number;
}[] = [
  {
    key: "staff:moderator",
    email: "new.moderator@example.test",
    staffRole: "moderator",
    status: "pending",
    expiresDay: 5,
    sentDay: -2,
  },
  {
    key: "staff:verification",
    email: "compliance.officer@example.test",
    staffRole: "verification",
    status: "pending",
    expiresDay: 6,
    sentDay: -1,
  },
  {
    key: "staff:finance",
    email: "finance.analyst@example.test",
    staffRole: "finance",
    status: "expired",
    expiresDay: -3,
    sentDay: -10,
  },
  {
    key: "staff:support",
    email: "support.temp@example.test",
    staffRole: "support",
    status: "revoked",
    expiresDay: 2,
    sentDay: -5,
  },
];

export const SUPPLIER_TEAM_INVITES: {
  key: string;
  supplier: string;
  email: string;
  role: "manager" | "sales" | "logistics" | "viewer";
  status: "pending" | "expired";
  expiresDay: number;
  sentDay: number;
}[] = [
  {
    key: "sup1001:sales2",
    supplier: "SUP-1001",
    email: "sales.trainee@example.test",
    role: "sales",
    status: "pending",
    expiresDay: 4,
    sentDay: -3,
  },
  {
    key: "sup1001:logistics2",
    supplier: "SUP-1001",
    email: "port.coordinator@example.test",
    role: "logistics",
    status: "expired",
    expiresDay: -2,
    sentDay: -9,
  },
  {
    key: "sup1016:manager",
    supplier: "SUP-1016",
    email: "export.manager@example.test",
    role: "manager",
    status: "pending",
    expiresDay: 6,
    sentDay: -1,
  },
];

/** Policy version recorded for the step 8 consents (labelled draft text on staging, D-19). */
export const CONSENT_POLICY_VERSION = "2026-11-draft";
