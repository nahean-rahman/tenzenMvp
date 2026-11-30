// Form model for WF-040 / WF-041 (PRD-02, PRD-04, PRD-05): string form state <-> ProductBody, the submit rules the
// server enforces in PRD-05 (validateForSubmit) repeated for fast feedback, and server issue paths -> fields/steps.
// Pure functions only (unit-tested in product-form-model.test.ts).
import { hsCodeSchema, toMinor, type Currency } from "@tenzen/shared";
import type { CategoryAttribute, MoneyValue, Product, ProductBody, ProductDocumentKind } from "../api";

export const STEPS = [
  { id: "basic", label: "Basic Info" },
  { id: "specs", label: "Specifications" },
  { id: "pricing", label: "Pricing & Units" },
  { id: "media", label: "Media & Shipping" },
] as const;
export type StepIndex = 0 | 1 | 2 | 3;

export interface ImageValue {
  uploadId: string;
  url: string;
  name: string;
  alt: string;
}
export interface DocValue {
  uploadId: string;
  title: string;
  kind: ProductDocumentKind;
}
export interface TierValue {
  key: string;
  minQty: string;
  price: string;
}

export interface FormValues {
  name: string;
  topCategoryId: string;
  categoryId: string;
  description: string;
  keywords: string[];
  hsCode: string;
  attributes: Record<string, string | string[]>;
  customSpecs: { key: string; name: string; value: string }[];
  materials: string;
  certifications: string[];
  currency: Currency;
  priceType: "fixed" | "range" | "tiered" | "";
  priceMin: string;
  priceMax: string;
  tiers: TierValue[];
  moq: string;
  unit: string;
  availableQty: string;
  monthlyCapacity: string;
  incoterms: string[];
  images: ImageValue[];
  videoUrl: string;
  documents: DocValue[];
  leadTimeDays: string;
  packaging: string;
  portOfLoading: string;
  exportMarkets: string[];
  samplePolicy: string;
}

let seq = 0;
export const rowKey = () => `r${++seq}`;

export function emptyValues(): FormValues {
  return {
    name: "",
    topCategoryId: "",
    categoryId: "",
    description: "",
    keywords: [],
    hsCode: "",
    attributes: {},
    customSpecs: [],
    materials: "",
    certifications: [],
    currency: "USD",
    priceType: "",
    priceMin: "",
    priceMax: "",
    tiers: [],
    moq: "",
    unit: "",
    availableQty: "",
    monthlyCapacity: "",
    incoterms: [],
    images: [],
    videoUrl: "",
    documents: [],
    leadTimeDays: "",
    packaging: "",
    portOfLoading: "",
    exportMarkets: [],
    samplePolicy: "",
  };
}

/** Minor units -> "1.65" (2 decimals for both supported currencies). */
export function majorOf(m: MoneyValue | null | undefined): string {
  if (!m) return "";
  const n = Math.abs(m.amountMinor);
  const s = `${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`;
  return m.amountMinor < 0 ? `-${s}` : s;
}
const numStr = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

const KNOWN = new Set<string>(Object.keys(emptyValues()).concat(["priceTiers", "attributes", "images"]));

/**
 * The fields the supplier edits: the live product, overlaid with the open revision snapshot for a live product
 * (BR-PRD-03: edits go to the working revision). `topOf` maps a category id to its top-level ancestor.
 */
export function valuesFromProduct(p: Product, topOf: (id: string) => string): FormValues {
  const snap = (p.status === "approved" && p.pendingRevision?.snapshot) || {};
  const src: Record<string, unknown> = { ...p };
  for (const [k, v] of Object.entries(snap)) if (KNOWN.has(k) || k === "categoryId") src[k] = v;
  const categoryId = typeof src.categoryId === "string" ? src.categoryId : p.category.id;
  const images = (Array.isArray(src.images) ? src.images : []) as {
    uploadId: string;
    url?: string;
    alt?: string | null;
  }[];
  const docs = (Array.isArray(src.documents) ? src.documents : []) as DocValue[];
  const tiers = (Array.isArray(src.priceTiers) ? src.priceTiers : []) as {
    minQty: number;
    unitPrice: MoneyValue;
  }[];
  const attrs = (src.attributes && typeof src.attributes === "object" ? src.attributes : {}) as Record<
    string,
    unknown
  >;
  const str = (k: string) => (typeof src[k] === "string" ? (src[k] as string) : "");
  const arr = (k: string) => (Array.isArray(src[k]) ? (src[k] as string[]) : []);
  const num = (k: string) => numStr(typeof src[k] === "number" ? (src[k] as number) : null);
  return {
    name: str("name"),
    topCategoryId: topOf(categoryId),
    categoryId,
    description: str("description"),
    keywords: arr("keywords"),
    hsCode: str("hsCode"),
    attributes: Object.fromEntries(
      Object.entries(attrs).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : String(v)]),
    ),
    customSpecs: ((Array.isArray(src.customSpecs) ? src.customSpecs : []) as { name: string; value: string }[]).map(
      (c) => ({ key: rowKey(), name: c.name, value: c.value }),
    ),
    materials: str("materials"),
    certifications: arr("certifications"),
    currency: (str("currency") as Currency) || "USD",
    priceType: (str("priceType") as FormValues["priceType"]) || "",
    priceMin: majorOf(src.priceMin as MoneyValue | null),
    priceMax: majorOf(src.priceMax as MoneyValue | null),
    tiers: tiers.map((t) => ({ key: rowKey(), minQty: String(t.minQty), price: majorOf(t.unitPrice) })),
    moq: num("moq"),
    unit: str("unit"),
    availableQty: num("availableQty"),
    monthlyCapacity: num("monthlyCapacity"),
    incoterms: arr("incoterms"),
    images: images.map((im, i) => ({
      uploadId: im.uploadId,
      url: im.url ?? `/api/v1/uploads/${im.uploadId}/content`,
      name: `Image ${i + 1}`,
      alt: im.alt ?? "",
    })),
    videoUrl: str("videoUrl"),
    documents: docs.map((d) => ({ uploadId: d.uploadId, title: d.title, kind: d.kind })),
    leadTimeDays: num("leadTimeDays"),
    packaging: str("packaging"),
    portOfLoading: str("portOfLoading"),
    exportMarkets: arr("exportMarkets"),
    samplePolicy: str("samplePolicy"),
  };
}

const INT_RE = /^\d{1,9}$/;
const MONEY_RE = /^\d{1,10}(\.\d{1,2})?$/;
const intOf = (s: string) => Number(s.replace(/,/g, "").trim());
const isInt = (s: string) => INT_RE.test(s.replace(/,/g, "").trim());
const isMoney = (s: string) => MONEY_RE.test(s.replace(/,/g, "").trim());
const money = (s: string, currency: Currency): MoneyValue => ({
  amountMinor: Number(toMinor(s.replace(/,/g, "").trim(), currency)),
  currency,
});

/** The PRD-02 / PRD-04 body from the form. Strings are always sent (so they can be cleared), numbers when set. */
export function bodyFromValues(v: FormValues, attrDefs: readonly CategoryAttribute[]): ProductBody {
  const b: ProductBody = {
    name: v.name.trim(),
    description: v.description,
    keywords: v.keywords,
    images: v.images.map((i) => ({ uploadId: i.uploadId, ...(i.alt.trim() ? { alt: i.alt.trim() } : {}) })),
    documents: v.documents.map((d) => ({ uploadId: d.uploadId, title: d.title.trim() || "Document", kind: d.kind })),
    customSpecs: v.customSpecs
      .filter((c) => c.name.trim() && c.value.trim())
      .map((c) => ({ name: c.name.trim(), value: c.value.trim() })),
    materials: v.materials.trim(),
    certifications: v.certifications,
    currency: v.currency,
    incoterms: v.incoterms,
    packaging: v.packaging.trim(),
    exportMarkets: v.exportMarkets,
    portOfLoading: v.portOfLoading.trim(),
    samplePolicy: v.samplePolicy.trim(),
  };
  if (v.categoryId || v.topCategoryId) b.categoryId = v.categoryId || v.topCategoryId;
  if (v.hsCode.trim()) b.hsCode = v.hsCode.trim();
  if (v.videoUrl.trim()) b.videoUrl = v.videoUrl.trim();
  if (v.unit.trim()) b.unit = v.unit.trim();
  if (isInt(v.moq) && intOf(v.moq) >= 1) b.moq = intOf(v.moq);
  if (isInt(v.availableQty)) b.availableQty = intOf(v.availableQty);
  if (isInt(v.monthlyCapacity)) b.monthlyCapacity = intOf(v.monthlyCapacity);
  if (isInt(v.leadTimeDays) && intOf(v.leadTimeDays) >= 1 && intOf(v.leadTimeDays) <= 365)
    b.leadTimeDays = intOf(v.leadTimeDays);

  const attrs: NonNullable<ProductBody["attributes"]> = {};
  const defs = new Map(attrDefs.map((d) => [d.key, d]));
  for (const [k, raw] of Object.entries(v.attributes)) {
    const d = defs.get(k);
    if (!d) continue;
    if (Array.isArray(raw)) {
      if (raw.length) attrs[k] = raw;
    } else if (raw.trim()) {
      attrs[k] = d.type === "number" || d.type === "unit" ? Number(raw.replace(/,/g, "")) : raw.trim();
    }
  }
  b.attributes = attrs;

  if (v.priceType) {
    b.priceType = v.priceType;
    if (v.priceType === "fixed" && isMoney(v.priceMin)) {
      b.priceMin = money(v.priceMin, v.currency);
      b.priceMax = money(v.priceMin, v.currency);
    }
    if (v.priceType === "range") {
      if (isMoney(v.priceMin)) b.priceMin = money(v.priceMin, v.currency);
      if (isMoney(v.priceMax)) b.priceMax = money(v.priceMax, v.currency);
    }
    if (v.priceType === "tiered") {
      const tiers = v.tiers
        .filter((t) => isInt(t.minQty) && intOf(t.minQty) >= 1 && isMoney(t.price))
        .map((t) => ({ minQty: intOf(t.minQty), unitPrice: money(t.price, v.currency) }));
      b.priceTiers = tiers;
      // The list and cards show a range: lowest and highest tier price.
      if (tiers.length) {
        const prices = tiers.map((t) => t.unitPrice.amountMinor);
        b.priceMin = { amountMinor: Math.min(...prices), currency: v.currency };
        b.priceMax = { amountMinor: Math.max(...prices), currency: v.currency };
      }
    } else {
      b.priceTiers = [];
    }
  }
  return b;
}

export type Errors = Record<string, string>;

/** Draft rules (PRD-02 / PRD-04): name and category, plus the format of anything filled in. */
export function draftErrors(v: FormValues, attrDefs: readonly CategoryAttribute[]): Errors {
  const e: Errors = {};
  const name = v.name.trim();
  if (name.length < 3) e.name = name ? "Use at least 3 characters." : "Enter a product name.";
  else if (name.length > 160) e.name = "Use at most 160 characters.";
  if (!v.categoryId && !v.topCategoryId) e.categoryId = "Pick a category.";
  if (v.hsCode.trim() && !hsCodeSchema.safeParse(v.hsCode.trim()).success)
    e.hsCode = "Use an HS code like 6305.10.";
  if (v.keywords.length > 20) e.keywords = "Use at most 20 keywords.";
  for (const d of attrDefs) {
    const raw = v.attributes[d.key];
    if ((d.type === "number" || d.type === "unit") && typeof raw === "string" && raw.trim() && !Number.isFinite(Number(raw.replace(/,/g, ""))))
      e[`attributes.${d.key}`] = `Enter ${d.name} as a number.`;
  }
  const intField = (k: "moq" | "availableQty" | "monthlyCapacity" | "leadTimeDays", label: string) => {
    if (v[k].trim() && !isInt(v[k])) e[k] = `Enter the ${label} as a whole number.`;
  };
  intField("moq", "minimum order quantity");
  intField("availableQty", "available quantity");
  intField("monthlyCapacity", "supply ability");
  intField("leadTimeDays", "lead time");
  if (v.moq.trim() && isInt(v.moq) && intOf(v.moq) < 1) e.moq = "The minimum order is at least 1.";
  if (v.leadTimeDays.trim() && isInt(v.leadTimeDays) && (intOf(v.leadTimeDays) < 1 || intOf(v.leadTimeDays) > 365))
    e.leadTimeDays = "Enter between 1 and 365 days.";
  if (v.priceMin.trim() && !isMoney(v.priceMin)) e.priceMin = "Enter a price like 1.65.";
  if (v.priceMax.trim() && !isMoney(v.priceMax)) e.priceMax = "Enter a price like 1.65.";
  if (v.priceType === "range" && isMoney(v.priceMin) && isMoney(v.priceMax) && Number(v.priceMin) > Number(v.priceMax))
    e.priceMax = "The maximum price must be at least the minimum.";
  v.tiers.forEach((t, i) => {
    if (t.minQty.trim() && !isInt(t.minQty)) e[`priceTiers.${i}.minQty`] = "Enter a whole number.";
    if (t.price.trim() && !isMoney(t.price)) e[`priceTiers.${i}.unitPrice`] = "Enter a price like 1.65.";
    const prev = v.tiers[i - 1];
    if (prev && isInt(prev.minQty) && isInt(t.minQty) && intOf(t.minQty) <= intOf(prev.minQty))
      e[`priceTiers.${i}.minQty`] = "Each tier starts above the previous one.";
  });
  if (v.videoUrl.trim() && !/^https:\/\/\S+$/i.test(v.videoUrl.trim()))
    e.videoUrl = "Enter a full link that starts with https://.";
  v.customSpecs.forEach((c, i) => {
    if ((c.name.trim() && !c.value.trim()) || (!c.name.trim() && c.value.trim()))
      e[`customSpecs.${i}`] = "Fill in both the name and the value, or remove the row.";
  });
  return e;
}

/** Submit rules (PRD-05, BR-PRD-04/05/06): everything above plus the required listing content. */
export function submitErrors(v: FormValues, attrDefs: readonly CategoryAttribute[]): Errors {
  const e = draftErrors(v, attrDefs);
  if (!v.description.replace(/<[^>]*>/g, "").trim()) e.description = "Add a description.";
  for (const d of attrDefs) {
    const raw = v.attributes[d.key];
    const empty = raw === undefined || (Array.isArray(raw) ? raw.length === 0 : !raw.trim());
    if (d.required && empty) e[`attributes.${d.key}`] = `${d.name} is required.`;
  }
  if (!v.priceType) e.priceType = "Pick a price type.";
  if (v.priceType === "fixed" && !v.priceMin.trim()) e.priceMin = "Enter the price.";
  if (v.priceType === "range") {
    if (!v.priceMin.trim()) e.priceMin = "Enter the minimum price.";
    if (!v.priceMax.trim()) e.priceMax = "Enter the maximum price.";
  }
  if (v.priceType === "tiered") {
    if (v.tiers.length === 0) e.priceTiers = "Add at least one price tier.";
    v.tiers.forEach((t, i) => {
      if (!t.minQty.trim()) e[`priceTiers.${i}.minQty`] = "Enter the minimum quantity.";
      if (!t.price.trim()) e[`priceTiers.${i}.unitPrice`] = "Enter the unit price.";
    });
  }
  if (!v.moq.trim()) e.moq = "Enter the minimum order quantity.";
  if (!v.unit.trim()) e.unit = "Pick the unit.";
  if (v.images.length < 3) e.images = `Add at least 3 images (${v.images.length} so far).`;
  if (!v.leadTimeDays.trim()) e.leadTimeDays = "Enter the lead time.";
  return e;
}

/** The step a field (or server issue path) belongs to. */
export function stepOf(key: string): StepIndex {
  const k = key.split(".")[0]!;
  if (["name", "categoryId", "description", "keywords", "hsCode"].includes(k)) return 0;
  if (["attributes", "customSpecs", "materials", "certifications"].includes(k)) return 1;
  if (
    ["currency", "priceType", "priceMin", "priceMax", "priceTiers", "moq", "unit", "availableQty", "monthlyCapacity", "incoterms"].includes(k)
  )
    return 2;
  return 3;
}

/** Server issue paths (`priceMax.currency`, `certifications.2`) -> form error keys. */
export function errorsFromIssues(issues: readonly { path: string; message: string }[]): Errors {
  const e: Errors = {};
  for (const i of issues) {
    let k = i.path.replace(/^data\./, "");
    if (/^(priceMin|priceMax)\.currency$/.test(k)) k = k.split(".")[0]!;
    if (/^priceTiers\.\d+\.unitPrice\.currency$/.test(k)) k = k.replace(/\.currency$/, "");
    if (/^(certifications|keywords|images|documents|exportMarkets|incoterms)\.\d+/.test(k)) k = k.split(".")[0]!;
    if (!k) k = "form";
    if (!e[k]) e[k] = i.message;
  }
  return e;
}

/** Visible labels for the error summary. */
export function fieldLabel(key: string, attrDefs: readonly CategoryAttribute[]): string {
  const fixed: Record<string, string> = {
    name: "Product name",
    categoryId: "Category",
    description: "Description",
    keywords: "Keywords",
    hsCode: "HS code",
    materials: "Materials",
    certifications: "Certifications",
    currency: "Currency",
    priceType: "Price type",
    priceMin: "Price",
    priceMax: "Maximum price",
    priceTiers: "Price tiers",
    moq: "MOQ",
    unit: "Unit",
    availableQty: "Available quantity",
    monthlyCapacity: "Supply ability / month",
    incoterms: "Incoterms",
    images: "Product images",
    videoUrl: "Video link",
    documents: "Documents",
    leadTimeDays: "Lead time",
    packaging: "Packaging",
    portOfLoading: "Port of loading",
    exportMarkets: "Export markets",
    samplePolicy: "Sample policy",
  };
  if (fixed[key]) return fixed[key];
  const attr = /^attributes\.(.+)$/.exec(key);
  if (attr) return attrDefs.find((d) => d.key === attr[1])?.name ?? attr[1]!;
  const tier = /^priceTiers\.(\d+)\.(minQty|unitPrice)$/.exec(key);
  if (tier) return `Price tier ${Number(tier[1]) + 1} ${tier[2] === "minQty" ? "minimum quantity" : "unit price"}`;
  const spec = /^customSpecs\.(\d+)/.exec(key);
  if (spec) return `Custom specification ${Number(spec[1]) + 1}`;
  return key;
}
