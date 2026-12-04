// FICTIONAL seed data (docs/spec/11-sample-data.md, D-20). Company names and people are invented.
// All e-mail addresses use the reserved domain example.test and never receive real mail.

export type VLevel = "unverified" | "verified" | "verified_exporter" | "audited";
export type SType = "manufacturer" | "trader" | "manufacturer_exporter" | "buying_house";

export interface SupplierDef {
  id: string; // SUP-1001
  legalName: string;
  brandName?: string;
  slug: string;
  type: SType;
  since: number;
  staff: number;
  division: string;
  district: string;
  area?: string;
  level: VLevel;
  products: string[];
  /** Export markets as @tenzen/shared EXPORT_MARKETS region codes (M2 CTO decision D10). */
  markets: string[];
  respRate: number;
  respHours: number;
  topCategories: string[];
  owner: { name: string; email: string };
  certs: string[];
}

export const SUPPLIERS: SupplierDef[] = [
  {
    id: "SUP-1001",
    legalName: "Rupsha Jute Mills Ltd.",
    brandName: "Rupsha Jute",
    slug: "rupsha-jute-mills",
    type: "manufacturer_exporter",
    since: 1998,
    staff: 850,
    division: "Khulna",
    district: "Khulna",
    level: "verified_exporter",
    products: ["Jute totes", "Hessian cloth", "Jute yarn"],
    markets: ["US", "EU", "UK"],
    respRate: 96,
    respHours: 6,
    topCategories: ["jute-products"],
    owner: { name: "Kamal Hossain", email: "kamal.hossain@example.test" },
    certs: ["ISO 9001"],
  },
  {
    id: "SUP-1002",
    legalName: "Ananta Apparels Ltd.",
    brandName: "Ananta Apparels",
    slug: "ananta-apparels",
    type: "manufacturer_exporter",
    since: 2004,
    staff: 4200,
    division: "Dhaka",
    district: "Gazipur",
    level: "audited",
    products: ["Knit T-shirts", "Polos", "Hoodies"],
    markets: ["US", "EU", "CA"],
    respRate: 92,
    respHours: 9,
    topCategories: ["garments-textiles"],
    owner: { name: "Rezaul Karim", email: "rezaul.karim@example.test" },
    certs: ["GOTS", "OEKO-TEX", "WRAP", "BSCI"],
  },
  {
    id: "SUP-1003",
    legalName: "Meghna Denim Mills",
    slug: "meghna-denim-mills",
    type: "manufacturer",
    since: 2009,
    staff: 2600,
    division: "Dhaka",
    district: "Narayanganj",
    level: "verified_exporter",
    products: ["Denim jeans", "Jackets", "Fabric"],
    markets: ["EU", "JP"],
    respRate: 89,
    respHours: 12,
    topCategories: ["garments-textiles"],
    owner: { name: "Shamim Ahmed", email: "shamim.ahmed@example.test" },
    certs: ["OEKO-TEX"],
  },
  {
    id: "SUP-1004",
    legalName: "Padma Leather Crafts",
    slug: "padma-leather-crafts",
    type: "manufacturer",
    since: 2012,
    staff: 320,
    division: "Dhaka",
    district: "Savar",
    area: "Hemayetpur",
    level: "verified",
    products: ["Wallets", "Belts", "Leather bags"],
    markets: ["EU", "AU"],
    respRate: 94,
    respHours: 5,
    topCategories: ["leather-goods"],
    owner: { name: "Nasreen Akter", email: "nasreen.akter@example.test" },
    certs: ["LWG (tannery)"],
  },
  {
    id: "SUP-1005",
    legalName: "Shapla Footwear Industries",
    slug: "shapla-footwear",
    type: "manufacturer_exporter",
    since: 2007,
    staff: 1900,
    division: "Chattogram",
    district: "Chattogram",
    area: "EPZ",
    level: "audited",
    products: ["Leather shoes", "Casual shoes"],
    markets: ["US", "EU", "JP"],
    respRate: 91,
    respHours: 10,
    topCategories: ["footwear"],
    owner: { name: "Imran Chowdhury", email: "imran.chowdhury@example.test" },
    certs: ["ISO 9001"],
  },
  {
    id: "SUP-1006",
    legalName: "Nakshi Home Textiles",
    slug: "nakshi-home-textiles",
    type: "manufacturer",
    since: 2011,
    staff: 640,
    division: "Dhaka",
    district: "Narsingdi",
    level: "verified_exporter",
    products: ["Bed linen", "Towels", "Cushion covers"],
    markets: ["US", "UK"],
    respRate: 95,
    respHours: 7,
    topCategories: ["home-textiles"],
    owner: { name: "Tahmina Rahman", email: "tahmina.rahman@example.test" },
    certs: ["OEKO-TEX"],
  },
  {
    id: "SUP-1007",
    legalName: "Karukaj Handicrafts",
    slug: "karukaj-handicrafts",
    type: "trader",
    since: 2015,
    staff: 85,
    division: "Dhaka",
    district: "Dhaka",
    area: "Mirpur",
    level: "verified",
    products: ["Bamboo baskets", "Kantha throws", "Seagrass rugs"],
    markets: ["US", "EU"],
    respRate: 98,
    respHours: 4,
    topCategories: ["handicrafts"],
    owner: { name: "Sadia Islam", email: "sadia.islam@example.test" },
    certs: ["Fair Trade (pending)"],
  },
  {
    id: "SUP-1008",
    legalName: "Sonali Agro Foods",
    slug: "sonali-agro-foods",
    type: "manufacturer_exporter",
    since: 2010,
    staff: 410,
    division: "Rajshahi",
    district: "Bogura",
    level: "verified_exporter",
    products: ["Aromatic rice", "Spices", "Puffed rice"],
    markets: ["UK", "ME"],
    respRate: 87,
    respHours: 14,
    topCategories: ["agro-products"],
    owner: { name: "Mahbub Alam", email: "mahbub.alam@example.test" },
    certs: ["HACCP", "ISO 22000"],
  },
  {
    id: "SUP-1009",
    legalName: "Bengal Light Engineering",
    slug: "bengal-light-engineering",
    type: "manufacturer",
    since: 2006,
    staff: 260,
    division: "Dhaka",
    district: "Dhaka",
    area: "Dholaikhal",
    level: "verified",
    products: ["Bicycle parts", "Fasteners", "Castings"],
    markets: ["EU"],
    respRate: 85,
    respHours: 16,
    topCategories: ["light-engineering"],
    owner: { name: "Faruk Mia", email: "faruk.mia@example.test" },
    certs: ["ISO 9001"],
  },
  {
    id: "SUP-1010",
    legalName: "Mrittika Ceramics Ltd.",
    brandName: "Mrittika Ceramics",
    slug: "mrittika-ceramics",
    type: "manufacturer_exporter",
    since: 2001,
    staff: 1100,
    division: "Dhaka",
    district: "Gazipur",
    level: "audited",
    products: ["Tableware", "Porcelain dinner sets"],
    markets: ["US", "EU"],
    respRate: 90,
    respHours: 11,
    topCategories: ["ceramics"],
    owner: { name: "Rubina Yasmin", email: "rubina.yasmin@example.test" },
    certs: ["FDA", "LFGB"],
  },
  {
    id: "SUP-1011",
    legalName: "GreenPack Bangladesh",
    slug: "greenpack-bangladesh",
    type: "manufacturer",
    since: 2016,
    staff: 280,
    division: "Chattogram",
    district: "Cumilla",
    level: "verified",
    products: ["Corrugated cartons", "Kraft paper bags"],
    markets: ["US", "EU"],
    respRate: 93,
    respHours: 8,
    topCategories: ["packaging"],
    owner: { name: "Alamgir Kabir", email: "alamgir.kabir@example.test" },
    certs: ["FSC"],
  },
  {
    id: "SUP-1012",
    legalName: "Sundarban Seafood Exports",
    slug: "sundarban-seafood-exports",
    type: "manufacturer_exporter",
    since: 2003,
    staff: 700,
    division: "Khulna",
    district: "Khulna",
    level: "verified_exporter",
    products: ["Frozen black tiger shrimp", "Crab"],
    markets: ["EU", "JP"],
    respRate: 88,
    respHours: 13,
    topCategories: ["seafood-processed-food"],
    owner: { name: "Sohel Rana", email: "sohel.rana@example.test" },
    certs: ["HACCP", "BRC"],
  },
  {
    id: "SUP-1013",
    legalName: "Shegun Furniture Ltd.",
    slug: "shegun-furniture",
    type: "manufacturer",
    since: 2008,
    staff: 520,
    division: "Dhaka",
    district: "Dhaka",
    area: "Tejgaon",
    level: "verified",
    products: ["Teak and mahogany furniture"],
    markets: ["US", "ME"],
    respRate: 86,
    respHours: 15,
    topCategories: ["furniture"],
    owner: { name: "Monir Uddin", email: "monir.uddin@example.test" },
    certs: ["FSC (pending)"],
  },
  {
    id: "SUP-1014",
    legalName: "Tangail Weavers Co-op",
    slug: "tangail-weavers-coop",
    type: "trader",
    since: 2018,
    staff: 40,
    division: "Dhaka",
    district: "Tangail",
    level: "unverified",
    products: ["Handloom cotton", "Jamdani scarves"],
    markets: [],
    respRate: 72,
    respHours: 30,
    topCategories: ["garments-textiles", "handicrafts"],
    owner: { name: "Hasina Begum", email: "hasina.begum@example.test" },
    certs: [],
  },
];

// Extra team members of SUP-1001 so every supplier role has a seeded account.
export const SUP1001_TEAM = [
  { role: "manager", name: "Nabila Sultana", email: "nabila.sultana@example.test" },
  { role: "sales", name: "Tariq Aziz", email: "tariq.aziz@example.test" },
  { role: "logistics", name: "Shafiq Ullah", email: "shafiq.ullah@example.test" },
  { role: "finance", name: "Rehana Parvin", email: "rehana.parvin@example.test" },
  { role: "viewer", name: "Mizanur Rahman", email: "mizanur.rahman@example.test" },
] as const;

export interface BuyerDef {
  id: string; // BUY-2001
  company: string;
  type: "importer" | "brand" | "retailer" | "wholesaler" | "sourcing_agent" | "distributor";
  country: string; // ISO 3166-1 alpha-2
  city: string;
  region?: string;
  industry: string;
  tz: string;
  owner: { name: string; email: string };
}
/** E.164 calling codes of the seeded buyer countries (for the fictional contact phones below). */
const CALLING_CODE: Record<string, string> = {
  DE: "49",
  US: "1",
  FR: "33",
  GB: "44",
  IT: "39",
  DK: "45",
  BD: "880",
  JP: "81",
};

/**
 * Company contact block (BUY-01/02, WF-029; UX review M2 UX-9): the owner is the contact. Phones are fictional
 * (`<calling code>5550100 + n`, the 555-01xx pattern reserved for fiction), emails `@example.test`.
 */
export function buyerContactOf(b: BuyerDef): {
  contactName: string;
  contactPhone: string;
  contactEmail: string;
} {
  const code = CALLING_CODE[b.country];
  if (!code) throw new Error(`seed: no calling code for buyer country ${b.country}`);
  const n = Number(b.id.slice(-2));
  return {
    contactName: b.owner.name,
    contactPhone: `+${code}5550${100 + n}`,
    contactEmail: b.owner.email,
  };
}

export const BUYERS: BuyerDef[] = [
  {
    id: "BUY-2001",
    company: "Hamburg Home GmbH",
    type: "retailer",
    country: "DE",
    city: "Hamburg",
    industry: "Home & lifestyle retail",
    tz: "Europe/Berlin",
    owner: { name: "Emma Schneider", email: "emma.schneider@example.test" },
  },
  {
    id: "BUY-2002",
    company: "Northline Apparel Co.",
    type: "brand",
    country: "US",
    city: "New York",
    region: "NY",
    industry: "Apparel",
    tz: "America/New_York",
    owner: { name: "Daniel Brooks", email: "daniel.brooks@example.test" },
  },
  {
    id: "BUY-2003",
    company: "Maison Verte SARL",
    type: "wholesaler",
    country: "FR",
    city: "Lyon",
    industry: "Home decor wholesale",
    tz: "Europe/Paris",
    owner: { name: "Sophie Laurent", email: "sophie.laurent@example.test" },
  },
  {
    id: "BUY-2004",
    company: "Whitaker Sourcing Ltd.",
    type: "sourcing_agent",
    country: "GB",
    city: "Manchester",
    industry: "Sourcing services",
    tz: "Europe/London",
    owner: { name: "James Whitaker", email: "james.whitaker@example.test" },
  },
  {
    id: "BUY-2005",
    company: "Rossi Calzature S.r.l.",
    type: "importer",
    country: "IT",
    city: "Genoa",
    industry: "Footwear",
    tz: "Europe/Rome",
    owner: { name: "Marco Rossi", email: "marco.rossi@example.test" },
  },
  {
    id: "BUY-2006",
    company: "Nordisk Living ApS",
    type: "retailer",
    country: "DK",
    city: "Aarhus",
    industry: "Home textiles retail",
    tz: "Europe/Copenhagen",
    owner: { name: "Lars Jensen", email: "lars.jensen@example.test" },
  },
  {
    id: "BUY-2007",
    company: "Deshi Bazaar Ltd.",
    type: "retailer",
    country: "BD",
    city: "Dhaka",
    industry: "Domestic retail",
    tz: "Asia/Dhaka",
    owner: { name: "Ayesha Siddiqua", email: "ayesha.siddiqua@example.test" },
  },
  {
    id: "BUY-2008",
    company: "Sakura Trading K.K.",
    type: "importer",
    country: "JP",
    city: "Yokohama",
    industry: "Food and seafood import",
    tz: "Asia/Tokyo",
    owner: { name: "Kenji Tanaka", email: "kenji.tanaka@example.test" },
  },
];

export const BUY2001_TEAM = [
  { role: "manager", name: "Jonas Weber", email: "jonas.weber@example.test" },
  { role: "viewer", name: "Lena Fischer", email: "lena.fischer@example.test" },
] as const;

export type StaffRoleKey =
  "super_admin" | "verification" | "moderator" | "operations" | "finance" | "disputes" | "support";
export const STAFF: { key: string; role: StaffRoleKey; name: string; email: string }[] = [
  { key: "super", role: "super_admin", name: "Super Admin", email: "super.admin@example.test" },
  {
    key: "farhana",
    role: "verification",
    name: "Farhana Akter",
    email: "farhana.akter@example.test",
  },
  { key: "tanvir", role: "moderator", name: "Tanvir Hasan", email: "tanvir.hasan@example.test" },
  { key: "rafiq", role: "operations", name: "Rafiq Islam", email: "rafiq.islam@example.test" },
  { key: "nusrat", role: "finance", name: "Nusrat Jahan", email: "nusrat.jahan@example.test" },
  // M5 (T5-05): a second Finance user for the two-person settlement rule (BR-FIN-04, B-15). Fictional, not in spec 11.
  { key: "shirin", role: "finance", name: "Shirin Sultana", email: "shirin.sultana@example.test" },
  { key: "sabbir", role: "disputes", name: "Sabbir Rahman", email: "sabbir.rahman@example.test" },
  { key: "mitu", role: "support", name: "Mitu Chowdhury", email: "mitu.chowdhury@example.test" },
  { key: "arif", role: "support", name: "Arif Hossain", email: "arif.hossain@example.test" },
];
