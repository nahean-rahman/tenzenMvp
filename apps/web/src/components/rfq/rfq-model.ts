// Form model for the RFQ create wizard (WF-014 / WF-015; spec 04 §9, CTO D1). Pure functions, unit-tested
// (rfq-model.test.ts): form values ↔ the contract's RfqFields (RFQ-01/02, packages/shared rfqCreateSchema /
// rfqUpdateSchema), the per-field diff the autosave sends (BR-GEN-13, ADR-005), blur-first field checks that mirror
// the shared schema, and the RFQ-03 completeness rules (title, category, description, quantity, unit, an invited
// supplier when visibility is `invited`). No rule here goes beyond the contract.
import { formatDate, formatMoney, rfqUpdateSchema, type Currency } from "@tenzen/shared";
import {
  formatCount,
  formatQuantity,
  lineTotalMinor,
  parseQuantityInput,
  richTextToPlain,
} from "@tenzen/ui";
import { unitLabel } from "@/components/discovery/catalog-view";
import type { Rfq, SupplierRef } from "./api";
import {
  FREQUENCY_LABELS,
  PAYMENT_LABELS,
  SHIPPING_METHOD_LABELS,
  VISIBILITY_LABELS,
  type Incoterm,
  type RfqFrequency,
  type RfqPaymentPreference,
  type RfqShippingMethod,
  type RfqVisibility,
  type StepIndex,
} from "./labels";

/** An attachment shown in the wizard (stored on the RFQ, or uploaded in this session). */
export interface AttachmentRef {
  uploadId: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  contentUrl?: string;
}

export interface FormValues {
  title: string;
  categoryId: string | null;
  /** Rich text HTML (sanitised again by the server). */
  description: string;
  attachments: AttachmentRef[];
  sampleRequired: boolean;
  /** Raw text of the quantity input ("20,000"). */
  quantity: string;
  unit: string;
  /** Target unit price in minor units as a decimal string (JSON-comparable), or null. */
  targetMinor: string | null;
  currency: Currency;
  frequency: RfqFrequency | "";
  destinationCountry: string;
  destinationPort: string;
  incoterm: Incoterm | "";
  /** ISO date or "". */
  requiredBy: string;
  shippingMethod: RfqShippingMethod | "";
  packaging: string;
  paymentPreference: RfqPaymentPreference | "";
  /** Quote deadline as an ISO date (end of that day, UTC) or "" (publish + 30 days, BR-RFQ-04). */
  deadline: string;
  visibility: RfqVisibility;
  invited: SupplierRef[];
  certifications: string[];
}

export type FieldKey = keyof FormValues;
export type Errors = Partial<Record<FieldKey, string>>;

/** Which step holds each field (spec 04 §9 step contents). `currency` travels with the target price. */
export const FIELD_STEP: Record<FieldKey, StepIndex> = {
  title: 0,
  categoryId: 0,
  description: 0,
  attachments: 0,
  sampleRequired: 0,
  quantity: 1,
  unit: 1,
  targetMinor: 1,
  currency: 1,
  frequency: 1,
  destinationCountry: 2,
  destinationPort: 2,
  incoterm: 2,
  requiredBy: 2,
  shippingMethod: 2,
  packaging: 2,
  paymentPreference: 3,
  deadline: 3,
  visibility: 3,
  invited: 3,
  certifications: 3,
};

/** Visible field labels (error summary, conflict comparison). */
export const FIELD_LABELS: Record<FieldKey, string> = {
  title: "Product name",
  categoryId: "Category",
  description: "Description and specifications",
  attachments: "Attachments",
  sampleRequired: "Sample required",
  quantity: "Quantity",
  unit: "Unit",
  targetMinor: "Target unit price",
  currency: "Currency",
  frequency: "Order frequency",
  destinationCountry: "Destination country",
  destinationPort: "Destination port or city",
  incoterm: "Incoterm preference",
  requiredBy: "Required delivery date",
  shippingMethod: "Shipping method",
  packaging: "Packaging requirements",
  paymentPreference: "Payment preference",
  deadline: "Quote deadline",
  visibility: "Supplier visibility",
  invited: "Invited suppliers",
  certifications: "Certifications required",
};

const FIELD_ORDER = Object.keys(FIELD_STEP) as FieldKey[];

export function emptyValues(currency: Currency): FormValues {
  return {
    title: "",
    categoryId: null,
    description: "",
    attachments: [],
    sampleRequired: false,
    quantity: "",
    unit: "",
    targetMinor: null,
    currency,
    frequency: "",
    destinationCountry: "",
    destinationPort: "",
    incoterm: "",
    requiredBy: "",
    shippingMethod: "",
    packaging: "",
    paymentPreference: "",
    deadline: "",
    visibility: "all_verified",
    invited: [],
    certifications: [],
  };
}

/** The form values of a stored RFQ (RFQ-05), e.g. the draft reloaded or the INQ-08 prefill. */
export function valuesFromRfq(r: Rfq): FormValues {
  return {
    title: r.title ?? "",
    categoryId: r.category?.id ?? null,
    description: r.description ?? "",
    attachments: r.attachments.map((a) => ({
      uploadId: a.uploadId,
      fileName: a.fileName,
      sizeBytes: a.sizeBytes,
      contentType: a.contentType,
      contentUrl: a.contentUrl,
    })),
    sampleRequired: r.sampleRequired,
    quantity: r.quantity === null ? "" : String(r.quantity),
    unit: r.unit ?? "",
    targetMinor: r.targetUnitPrice ? String(r.targetUnitPrice.amountMinor) : null,
    currency: r.targetUnitPrice?.currency ?? r.currency,
    frequency: r.frequency ?? "",
    destinationCountry: r.destinationCountry ?? "",
    destinationPort: r.destinationPort ?? "",
    incoterm: r.incoterm ?? "",
    requiredBy: r.requiredBy ?? "",
    shippingMethod: r.shippingMethod ?? "",
    packaging: r.packaging ?? "",
    paymentPreference: r.paymentPreference ?? "",
    deadline: r.deadline ? r.deadline.slice(0, 10) : "",
    visibility: r.visibility,
    invited: r.invitedSuppliers.map((s) => ({
      id: s.id,
      name: s.name,
      verificationLevel: s.verificationLevel,
    })),
    certifications: [...r.certificationsRequired],
  };
}

/**
 * Home RFQ band (spec 04 §1 item 9) → wizard prefill. `?quantity=` fills the Quantity field only when it is a valid
 * whole number the field would accept; otherwise nothing is carried (the buyer types it).
 */
export function prefillQuantity(raw: string | null | undefined): string | null {
  const s = raw?.trim().slice(0, 20) ?? "";
  if (!s) return null;
  const r = parseQuantityInput(s);
  return r.ok && r.value !== null ? String(r.value) : null;
}

/**
 * `?destination=` → the Destination country field when it names one of the picker's countries (ISO code or English
 * name, any case); free text that names no country (a city, a port) is not carried.
 */
export function prefillCountry(
  raw: string | null | undefined,
  options: readonly { value: string; label: string }[],
): string | null {
  const s = raw?.trim().slice(0, 80).toLowerCase() ?? "";
  if (!s) return null;
  const hit = options.find((o) => o.value.toLowerCase() === s || o.label.toLowerCase() === s);
  return hit?.value ?? null;
}

/** Parsed quantity or null (empty / not a whole number). */
export function quantityOf(v: FormValues): number | null {
  const r = parseQuantityInput(v.quantity);
  return r.ok ? r.value : null;
}

/** Deadline date → the instant sent to the API: the end of that day in UTC (shown back as the same date). */
export const deadlineInstant = (isoDate: string) => `${isoDate}T23:59:59.000Z`;

/**
 * The RfqFields a single form field maps to (RFQ-01 / RFQ-02 body keys). `invited` maps to `invitedSupplierIds` only
 * while visibility is `invited` (the contract refuses invites otherwise); `currency` is part of `targetUnitPrice`.
 */
export function fieldBody(k: FieldKey, v: FormValues): Record<string, unknown> {
  switch (k) {
    case "title":
      return { title: v.title.trim() };
    case "categoryId":
      return { categoryId: v.categoryId };
    case "description":
      return { description: v.description };
    case "attachments":
      return { attachmentUploadIds: v.attachments.map((a) => a.uploadId) };
    case "sampleRequired":
      return { sampleRequired: v.sampleRequired };
    case "quantity":
      return { quantity: quantityOf(v) };
    case "unit":
      return { unit: v.unit || null };
    case "targetMinor":
    case "currency":
      return {
        targetUnitPrice:
          v.targetMinor === null
            ? null
            : { amountMinor: Number(v.targetMinor), currency: v.currency },
      };
    case "frequency":
      return { frequency: v.frequency || null };
    case "destinationCountry":
      return { destinationCountry: v.destinationCountry || null };
    case "destinationPort":
      return { destinationPort: v.destinationPort.trim() || null };
    case "incoterm":
      return { incoterm: v.incoterm || null };
    case "requiredBy":
      return { requiredBy: v.requiredBy || null };
    case "shippingMethod":
      return { shippingMethod: v.shippingMethod || null };
    case "packaging":
      return { packaging: v.packaging.trim() || null };
    case "paymentPreference":
      return { paymentPreference: v.paymentPreference || null };
    case "deadline":
      return { deadline: v.deadline ? deadlineInstant(v.deadline) : null };
    case "visibility":
      return { visibility: v.visibility };
    case "invited":
      return v.visibility === "invited" ? { invitedSupplierIds: v.invited.map((s) => s.id) } : {};
    case "certifications":
      return { certificationsRequired: v.certifications };
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Fields whose API value differs between two value sets (what an autosave would send). */
export function changedFields(base: FormValues, next: FormValues): FieldKey[] {
  return FIELD_ORDER.filter((k) => !same(fieldBody(k, base), fieldBody(k, next)));
}

/**
 * The partial RfqUpdate body for the fields that changed since the last save, leaving out fields with a client-side
 * error (they are sent once fixed). Switching visibility to `invited` sends the invite list with it.
 */
export function diffBody(
  saved: FormValues,
  current: FormValues,
  errors: Errors = {},
): { body: Record<string, unknown>; fields: FieldKey[] } {
  const fields = changedFields(saved, current).filter((k) => !errors[k]);
  if (
    fields.includes("visibility") &&
    current.visibility === "invited" &&
    !fields.includes("invited")
  ) {
    if (!errors.invited) fields.push("invited");
  }
  const body: Record<string, unknown> = {};
  for (const k of fields) Object.assign(body, fieldBody(k, current));
  return { body, fields };
}

/** The RfqCreate body for a first save: every set, valid field (RFQ-01 needs only `title`). */
export function createBody(current: FormValues, errors: Errors = {}) {
  const empty = emptyValues(current.currency);
  const { body, fields } = diffBody(empty, current, errors);
  body.title = current.title.trim();
  return { body, fields: fields.includes("title") ? fields : (["title", ...fields] as FieldKey[]) };
}

/** `saved` with the listed fields taken from `sent` (what the server acknowledged). */
export function acknowledge(
  saved: FormValues,
  sent: FormValues,
  fields: readonly FieldKey[],
): FormValues {
  const out = { ...saved } as Record<FieldKey, unknown>;
  for (const k of fields) {
    out[k] = sent[k];
    if (k === "targetMinor") out.currency = sent.currency;
    if (k === "currency") out.targetMinor = sent.targetMinor;
  }
  return out as unknown as FormValues;
}

/**
 * Merge after a 409 stale_version (ADR-005): start from the latest stored values and re-apply the fields this page
 * changed since its last successful save ("Keep my changes").
 */
export function mergeLocal(latest: FormValues, saved: FormValues, local: FormValues): FormValues {
  const out = { ...latest } as Record<FieldKey, unknown>;
  for (const k of changedFields(saved, local)) {
    out[k] = local[k];
    if (k === "targetMinor" || k === "currency") {
      out.targetMinor = local.targetMinor;
      out.currency = local.currency;
    }
  }
  return out as unknown as FormValues;
}

// ---- Validation ------------------------------------------------------------------------------------------------

const shape = rfqUpdateSchema.shape;
const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

/** UTC calendar date of `now` (YYYY-MM-DD). */
export const todayUtc = (now: Date = new Date()) => now.toISOString().slice(0, 10);

/**
 * Format checks for one field, mirroring the shared RfqFields schema; null when valid. Empty optional fields are
 * valid here; RFQ-03 completeness is `requiredError`. Messages say how to fix, never blame (spec 10).
 */
export function fieldError(k: FieldKey, v: FormValues, now: Date = new Date()): string | null {
  switch (k) {
    case "title": {
      const t = v.title.trim();
      if (t === "") return null;
      if (t.length < 3) return "Use at least 3 characters for the product name.";
      if (t.length > 200) return "Shorten the product name to 200 characters or fewer.";
      return null;
    }
    case "description":
      return v.description.length > 20000
        ? "Shorten the specifications to fit 20,000 characters, including formatting."
        : null;
    case "attachments":
      return v.attachments.length > 10 ? "Attach up to 10 files." : null;
    case "quantity": {
      const r = parseQuantityInput(v.quantity);
      if (!r.ok) return r.error;
      return r.value !== null && !ok(shape.quantity, r.value)
        ? "Enter a quantity up to 1,000,000,000."
        : null;
    }
    case "destinationPort":
      return v.destinationPort.trim().length > 120
        ? "Shorten the port or city to 120 characters."
        : null;
    case "packaging":
      return v.packaging.trim().length > 1000
        ? "Shorten the packaging requirements to 1,000 characters."
        : null;
    case "requiredBy":
      return v.requiredBy && !ok(shape.requiredBy, v.requiredBy)
        ? "Choose a date from the calendar."
        : null;
    case "deadline":
      if (!v.deadline) return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.deadline)) return "Choose a date from the calendar.";
      return v.deadline < todayUtc(now)
        ? "Choose today or a later date for the quote deadline."
        : null;
    case "invited":
      return v.invited.length > 50 ? "Invite up to 50 suppliers." : null;
    case "certifications":
      if (v.certifications.length > 20) return "List up to 20 certifications.";
      return v.certifications.some((c) => c.length > 80)
        ? "Keep each certification to 80 characters."
        : null;
    default:
      return null;
  }
}

/** RFQ-03 completeness for one field (needed to submit, not to save a draft); null when met. */
export function requiredError(k: FieldKey, v: FormValues): string | null {
  switch (k) {
    case "title":
      return v.title.trim() === "" ? "Enter the product name." : null;
    case "categoryId":
      return v.categoryId ? null : "Choose a category.";
    case "description":
      return richTextToPlain(v.description).trim() === ""
        ? "Describe the product and the specifications suppliers should quote against."
        : null;
    case "quantity":
      return v.quantity.trim() === "" ? "Enter the quantity you need." : null;
    case "unit":
      return v.unit ? null : "Choose a unit.";
    case "invited":
      return v.visibility === "invited" && v.invited.length === 0
        ? "Invite at least one supplier, or choose who else can quote."
        : null;
    default:
      return null;
  }
}

/** Fields of `step` with a format error or, when `complete`, a missing required value. Ordered as on screen. */
export function stepErrors(
  step: StepIndex | "all",
  v: FormValues,
  opts: { complete: boolean; now?: Date },
): Errors {
  const out: Errors = {};
  for (const k of FIELD_ORDER) {
    if (step !== "all" && FIELD_STEP[k] !== step) continue;
    const e = fieldError(k, v, opts.now) ?? (opts.complete ? requiredError(k, v) : null);
    if (e) out[k] = e;
  }
  return out;
}

/** API issue paths (`title`, `invitedSupplierIds.0`, `targetUnitPrice.amountMinor`) → form field keys. */
export function fieldOfIssuePath(path: string): FieldKey | null {
  const head = path.replace(/^body\./, "").split(".")[0] ?? "";
  const map: Record<string, FieldKey> = {
    title: "title",
    categoryId: "categoryId",
    description: "description",
    attachmentUploadIds: "attachments",
    sampleRequired: "sampleRequired",
    quantity: "quantity",
    unit: "unit",
    targetUnitPrice: "targetMinor",
    frequency: "frequency",
    destinationCountry: "destinationCountry",
    destinationPort: "destinationPort",
    incoterm: "incoterm",
    requiredBy: "requiredBy",
    shippingMethod: "shippingMethod",
    packaging: "packaging",
    paymentPreference: "paymentPreference",
    deadline: "deadline",
    visibility: "visibility",
    invitedSupplierIds: "invited",
    certificationsRequired: "certifications",
  };
  return map[head] ?? null;
}

// ---- Display ---------------------------------------------------------------------------------------------------

/** "20,000 Pieces" or null. */
export function quantityText(v: FormValues): string | null {
  const q = quantityOf(v);
  if (q === null) return null;
  return v.unit ? formatQuantity(q, unitLabel(v.unit)) : formatCount(q);
}

/** "$1.10 / Piece" or null. */
export function targetText(v: FormValues): string | null {
  if (v.targetMinor === null) return null;
  const price = formatMoney({ amountMinor: BigInt(v.targetMinor), currency: v.currency });
  if (!v.unit) return price;
  const l = unitLabel(v.unit);
  return `${price} / ${typeof l === "string" ? l : l.one}`;
}

/** Quantity × target unit price (live estimate, minor units, no FX). */
export function estimatedTotalText(v: FormValues): string | null {
  const total = lineTotalMinor(
    quantityOf(v),
    v.targetMinor === null ? null : BigInt(v.targetMinor),
  );
  return total === null ? null : formatMoney({ amountMinor: total, currency: v.currency });
}

/** "24 Nov 2026" for an ISO date, or null. */
export const dateText = (iso: string) => (iso ? formatDate(`${iso}T00:00:00Z`) : null);

export const optionLabel = {
  frequency: (v: FormValues) => (v.frequency ? FREQUENCY_LABELS[v.frequency] : null),
  shipping: (v: FormValues) => (v.shippingMethod ? SHIPPING_METHOD_LABELS[v.shippingMethod] : null),
  payment: (v: FormValues) => (v.paymentPreference ? PAYMENT_LABELS[v.paymentPreference] : null),
  visibility: (v: FormValues) => VISIBILITY_LABELS[v.visibility],
};
