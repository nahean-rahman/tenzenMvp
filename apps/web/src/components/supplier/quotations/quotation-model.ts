// Form model for the supplier quotation composer (WF-047; spec 05 §9). Pure functions, unit-tested
// (quotation-model.test.ts): form values ↔ the contract's QuotationFields (SQT-02 create, SQT-04 draft autosave with
// ADR-005 `editVersion`, SQT-07 revise; packages/shared quotationCreateSchema / quotationUpdateSchema), the per-field
// diff the autosave sends (BR-GEN-13), blur-first field checks that mirror the shared schema, and the SQT-05
// completeness rules (quantity ≥ 1, unit, unit price > 0). The total shown here is a preview: the server computes the
// stored total (BR-QT-08). No rule here goes beyond the contract.
import { formatDate, formatMoney, type Currency } from "@tenzen/shared";
import type {
  FieldIssue,
  Money,
  QuotationFieldsBody,
  QuotationTerms,
  TradeAttachment,
} from "./api";

/** An attachment shown in the composer (stored on the quotation, or uploaded in this visit). */
export interface AttachmentRef {
  uploadId: string;
  fileName: string;
  sizeBytes: number | null;
  contentType: string | null;
  contentUrl?: string;
}

export interface FormValues {
  /** Own catalog product, or null for a custom item described in the notes (05 §9). */
  product: { id: string; name: string } | null;
  quantity: number | null;
  unit: string;
  currency: Currency;
  /** Unit price in minor units as a decimal string (JSON-comparable), or null. */
  unitPriceMinor: string | null;
  /** Freight (FF_QUOTATION_TEMPLATES only, BR-QT-11) in minor units, or null. */
  freightMinor: string | null;
  /** Raw text of the MOQ / lead-time inputs (validated on blur, sent as integers). */
  moq: string;
  leadTimeDays: string;
  incoterm: string;
  port: string;
  paymentTerms: string;
  /** ISO date (valid through the end of that day, UTC; BR-QT-13) or "" (submission + 14 days, BR-QT-02). */
  validUntil: string;
  sampleTerms: string;
  notes: string;
  attachments: AttachmentRef[];
}

export type FieldKey =
  | "product"
  | "quantity"
  | "unit"
  | "unitPrice"
  | "freight"
  | "moq"
  | "leadTimeDays"
  | "incoterm"
  | "port"
  | "paymentTerms"
  | "validUntil"
  | "sampleTerms"
  | "notes"
  | "attachments";
export type Errors = Partial<Record<FieldKey, string>>;

export const FIELD_KEYS: readonly FieldKey[] = [
  "product",
  "quantity",
  "unit",
  "unitPrice",
  "freight",
  "moq",
  "leadTimeDays",
  "incoterm",
  "port",
  "paymentTerms",
  "validUntil",
  "sampleTerms",
  "notes",
  "attachments",
];

export const FIELD_LABELS: Record<FieldKey, string> = {
  product: "Product",
  quantity: "Quantity",
  unit: "Unit",
  unitPrice: "Unit price",
  freight: "Freight",
  moq: "MOQ",
  leadTimeDays: "Lead time (days)",
  incoterm: "Incoterm",
  port: "Port",
  paymentTerms: "Payment terms",
  validUntil: "Quote valid until",
  sampleTerms: "Sample cost and time",
  notes: "Notes to buyer",
  attachments: "Attachments",
};

/** Maximum lengths from QuotationFields (docs/api/openapi.yaml). */
export const MAX_LENGTH = {
  unit: 20,
  port: 120,
  paymentTerms: 500,
  sampleTerms: 1000,
  notes: 5000,
} as const;
export const MAX_ATTACHMENTS = 10;
/** BR-QT-02: an empty validity becomes the submission date + 14 days. */
export const DEFAULT_VALIDITY_DAYS = 14;

export function emptyValues(currency: Currency): FormValues {
  return {
    product: null,
    quantity: null,
    unit: "",
    currency,
    unitPriceMinor: null,
    freightMinor: null,
    moq: "",
    leadTimeDays: "",
    incoterm: "",
    port: "",
    paymentTerms: "",
    validUntil: "",
    sampleTerms: "",
    notes: "",
    attachments: [],
  };
}

const attachmentRef = (a: TradeAttachment): AttachmentRef => ({
  uploadId: a.uploadId,
  fileName: a.fileName,
  sizeBytes: a.sizeBytes,
  contentType: a.contentType,
  contentUrl: a.contentUrl,
});

/** The stored terms as form values (SQT-03 detail or a version). */
export function valuesFromTerms(t: QuotationTerms, fallbackCurrency: Currency = "USD"): FormValues {
  return {
    product: t.product ? { id: t.product.id, name: t.product.name } : null,
    quantity: t.quantity,
    unit: t.unit ?? "",
    currency: t.unitPrice?.currency ?? t.total?.currency ?? fallbackCurrency,
    unitPriceMinor: t.unitPrice ? String(t.unitPrice.amountMinor) : null,
    freightMinor: t.freight && t.freight.amountMinor !== 0 ? String(t.freight.amountMinor) : null,
    moq: t.moq === null ? "" : String(t.moq),
    leadTimeDays: t.leadTimeDays === null ? "" : String(t.leadTimeDays),
    incoterm: t.incoterm ?? "",
    port: t.port ?? "",
    paymentTerms: t.paymentTerms ?? "",
    validUntil: t.validUntil ?? "",
    sampleTerms: t.sampleTerms ?? "",
    notes: t.notes ?? "",
    attachments: t.attachments.map(attachmentRef),
  };
}

// ---- Field checks (blur-first) ------------------------------------------------------------------------------------

/** Today's date in UTC (`YYYY-MM-DD`): the contract compares `validUntil` with the UTC day. */
export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` plus `days` (UTC). */
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const intPattern = /^\d+$/;
const parseIntText = (s: string): number | null => {
  const t = s.replace(/,/g, "").trim();
  return t === "" || !intPattern.test(t) ? null : Number(t);
};

/** Format errors for one field (what the shared schema would reject); `null` = fine. Empty is always fine here. */
export function fieldError(k: FieldKey, v: FormValues, now: Date = new Date()): string | null {
  switch (k) {
    case "unit":
      return v.unit.trim().length > MAX_LENGTH.unit
        ? `Use ${MAX_LENGTH.unit} characters or fewer.`
        : null;
    case "moq": {
      if (v.moq.trim() === "") return null;
      const n = parseIntText(v.moq);
      return n === null || n < 1 ? "Enter a whole number of 1 or more." : null;
    }
    case "leadTimeDays": {
      if (v.leadTimeDays.trim() === "") return null;
      const n = parseIntText(v.leadTimeDays);
      return n === null || n < 1 || n > 3650
        ? "Enter a whole number of days from 1 to 3,650."
        : null;
    }
    case "port":
    case "paymentTerms":
    case "sampleTerms":
    case "notes":
      return v[k].trim().length > MAX_LENGTH[k]
        ? `Use ${MAX_LENGTH[k].toLocaleString("en-US")} characters or fewer.`
        : null;
    case "validUntil":
      if (v.validUntil === "") return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.validUntil)) return "Enter a date.";
      return v.validUntil < todayUtc(now) ? "Choose today or a later date." : null;
    case "attachments":
      return v.attachments.length > MAX_ATTACHMENTS
        ? `Attach up to ${MAX_ATTACHMENTS} files.`
        : null;
    default:
      return null;
  }
}

/** SQT-05 completeness (quantity ≥ 1, unit, unit price > 0): the fields a submit or revise needs. */
export function completenessErrors(v: FormValues): Errors {
  const e: Errors = {};
  if (v.quantity === null || v.quantity < 1) e.quantity = "Enter the quantity you are quoting.";
  if (v.unit.trim() === "") e.unit = "Enter the unit, for example pcs or kg.";
  if (v.unitPriceMinor === null || BigInt(v.unitPriceMinor) <= 0n)
    e.unitPrice = "Enter a unit price above zero.";
  return e;
}

/** Every format error, plus the completeness errors when `complete`. */
export function allErrors(v: FormValues, opts: { complete: boolean }, now?: Date): Errors {
  const e: Errors = opts.complete ? completenessErrors(v) : {};
  for (const k of FIELD_KEYS) {
    if (e[k]) continue;
    const m = fieldError(k, v, now);
    if (m) e[k] = m;
  }
  return e;
}

/** Field key for a server issue path (`unitPrice.amountMinor` → unitPrice). */
export function fieldOfIssuePath(path: string): FieldKey | null {
  const head = path.replace(/^body\./, "").split(/[.[]/)[0] ?? "";
  if (head === "productId") return "product";
  if (head === "attachmentUploadIds") return "attachments";
  return (FIELD_KEYS as readonly string[]).includes(head) ? (head as FieldKey) : null;
}

export function errorsFromIssues(issues: readonly FieldIssue[]): Errors {
  const out: Errors = {};
  for (const i of issues) {
    const k = fieldOfIssuePath(i.path);
    if (k && !out[k]) out[k] = i.message;
  }
  return out;
}

// ---- Values → contract body ---------------------------------------------------------------------------------------

const text = (s: string) => (s.trim() === "" ? null : s.trim());
const money = (minor: string | null, currency: Currency) =>
  minor === null ? null : { amountMinor: Number(minor), currency };

/** The body entries for one field (Money as integer minor units; empty text = null). */
export function fieldBody(
  k: FieldKey,
  v: FormValues,
  opts: { freight: boolean },
): QuotationFieldsBody {
  switch (k) {
    case "product":
      return { productId: v.product?.id ?? null };
    case "quantity":
      return { quantity: v.quantity };
    case "unit":
      return { unit: text(v.unit) };
    case "unitPrice":
      return { unitPrice: money(v.unitPriceMinor, v.currency) };
    case "freight":
      return opts.freight ? { freight: money(v.freightMinor, v.currency) } : {};
    case "moq":
      return { moq: parseIntText(v.moq) };
    case "leadTimeDays":
      return { leadTimeDays: parseIntText(v.leadTimeDays) };
    case "incoterm":
      return { incoterm: v.incoterm || null };
    case "port":
    case "paymentTerms":
    case "sampleTerms":
    case "notes":
      return { [k]: text(v[k]) };
    case "validUntil":
      return { validUntil: v.validUntil || null };
    case "attachments":
      return { attachmentUploadIds: v.attachments.map((a) => a.uploadId) };
  }
}

/** Comparable form of one field (what decides "changed"). */
function comparable(k: FieldKey, v: FormValues): string {
  switch (k) {
    case "product":
      return v.product?.id ?? "";
    case "quantity":
      return v.quantity === null ? "" : String(v.quantity);
    case "unitPrice":
      return v.unitPriceMinor === null ? "" : `${v.unitPriceMinor} ${v.currency}`;
    case "freight":
      return v.freightMinor === null ? "" : `${v.freightMinor} ${v.currency}`;
    case "attachments":
      return v.attachments.map((a) => a.uploadId).join(",");
    case "moq":
    case "leadTimeDays":
      return String(parseIntText(v[k]) ?? v[k].trim());
    default:
      return v[k].trim();
  }
}

/** Fields whose value differs between `a` and `b`. */
export function changedFields(a: FormValues, b: FormValues): FieldKey[] {
  return FIELD_KEYS.filter((k) => comparable(k, a) !== comparable(k, b));
}

/**
 * The body for the fields changed since the last acknowledged save, skipping fields with errors (they are sent once
 * fixed). Returns the fields it covers, so the acknowledgement marks only those as saved.
 */
export function diffBody(
  saved: FormValues,
  cur: FormValues,
  errors: Errors,
  opts: { freight: boolean },
): { body: QuotationFieldsBody; fields: FieldKey[] } {
  const fields = changedFields(saved, cur).filter(
    (k) => !errors[k] && (k !== "freight" || opts.freight),
  );
  let body: QuotationFieldsBody = {};
  for (const k of fields) body = { ...body, ...fieldBody(k, cur, opts) };
  return { body, fields };
}

/** SQT-02 body: every filled-in field without an error (the server prefills the rest from the source). */
export function createBody(
  cur: FormValues,
  errors: Errors,
  opts: { freight: boolean },
): { body: QuotationFieldsBody; fields: FieldKey[] } {
  return diffBody(emptyValues(cur.currency), cur, errors, opts);
}

/** After a save: the fields sent are now stored with the values that were sent. */
export function acknowledge(
  saved: FormValues,
  sent: FormValues,
  fields: readonly FieldKey[],
): FormValues {
  const next = { ...saved };
  for (const k of fields) copyField(next, sent, k);
  return next;
}

function copyField(into: FormValues, from: FormValues, k: FieldKey) {
  switch (k) {
    case "unitPrice":
      into.unitPriceMinor = from.unitPriceMinor;
      into.currency = from.currency;
      return;
    case "freight":
      into.freightMinor = from.freightMinor;
      return;
    default:
      (into as unknown as Record<string, unknown>)[k] = from[k];
  }
}

/** Keep-my-changes after a conflict: the latest stored values plus this page's unsaved edits. */
export function mergeLocal(
  latest: FormValues,
  savedBase: FormValues,
  mine: FormValues,
): FormValues {
  const out = { ...latest };
  for (const k of changedFields(savedBase, mine)) copyField(out, mine, k);
  return out;
}

// ---- Display -----------------------------------------------------------------------------------------------------

export const moneyText = (m: Money | null | undefined) =>
  m ? formatMoney({ amountMinor: BigInt(m.amountMinor), currency: m.currency }) : null;

export const minorText = (minor: string | null, currency: Currency) =>
  minor === null ? null : formatMoney({ amountMinor: BigInt(minor), currency });

/** "24 Nov 2026" for an ISO date (`YYYY-MM-DD`). */
export const dateText = (iso: string | null | undefined) =>
  iso ? formatDate(`${iso.slice(0, 10)}T00:00:00Z`) : null;

export const quantityText = (n: number | null, unit: string | null | undefined) =>
  n === null ? null : `${n.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}`;

/** Preview total = quantity × unit price (+ freight with the flag on); the server's total is authoritative. */
export function previewTotalMinor(v: FormValues, opts: { freight: boolean }): bigint | null {
  if (v.quantity === null || v.unitPriceMinor === null) return null;
  const sub = BigInt(v.quantity) * BigInt(v.unitPriceMinor);
  return opts.freight && v.freightMinor !== null ? sub + BigInt(v.freightMinor) : sub;
}

/** Plain text per term (VersionDiff rows and the summary): one place so versions compare the same way. */
export function termRows(
  t: QuotationTerms,
): { key: string; label: string; value: string | null }[] {
  return [
    { key: "product", label: "Product", value: t.product?.name ?? "Custom item" },
    { key: "quantity", label: "Quantity", value: quantityText(t.quantity, t.unit) },
    { key: "unitPrice", label: "Unit price", value: moneyText(t.unitPrice) },
    ...(t.freight ? [{ key: "freight", label: "Freight", value: moneyText(t.freight) }] : []),
    { key: "total", label: "Total", value: moneyText(t.total) },
    { key: "moq", label: "MOQ", value: t.moq === null ? null : t.moq.toLocaleString("en-US") },
    {
      key: "leadTimeDays",
      label: "Lead time",
      value:
        t.leadTimeDays === null
          ? null
          : `${t.leadTimeDays} ${t.leadTimeDays === 1 ? "day" : "days"}`,
    },
    {
      key: "shipping",
      label: "Shipping terms",
      value: [t.incoterm, t.port].filter(Boolean).join(" · ") || null,
    },
    { key: "paymentTerms", label: "Payment terms", value: t.paymentTerms },
    { key: "validUntil", label: "Valid until", value: dateText(t.validUntil) },
    { key: "sampleTerms", label: "Sample cost and time", value: t.sampleTerms },
    { key: "notes", label: "Notes to buyer", value: t.notes },
    {
      key: "attachments",
      label: "Attachments",
      value: t.attachments.length ? t.attachments.map((a) => a.fileName).join(", ") : null,
    },
  ];
}

/** VersionDiff rows between two versions (BR-QT-05): every term, `changed` by plain-text comparison. */
export function versionDiffRows(from: QuotationTerms, to: QuotationTerms) {
  const before = new Map(termRows(from).map((r) => [r.key, r]));
  const rows = termRows(to);
  // A term only the older version had (freight cleared) still shows as a change.
  for (const r of termRows(from))
    if (!rows.some((x) => x.key === r.key)) rows.push({ ...r, value: null });
  return rows.map((r) => {
    const b = before.get(r.key)?.value ?? null;
    return {
      key: r.key,
      label: r.label,
      from: b ?? "—",
      to: r.value ?? "—",
      changed: b !== r.value,
    };
  });
}

// ---- Quotation templates (FF_QUOTATION_TEMPLATES, B-08 / BR-QT-11; SQT-09…12) ---------------------------------------

/** components/schemas/QuotationTemplateTerms as SQT-09 returns them (null / absent = the template does not set it). */
export interface TemplateTerms {
  unit?: string | null;
  moq?: number | null;
  leadTimeDays?: number | null;
  incoterm?: string | null;
  port?: string | null;
  paymentTerms?: string | null;
  sampleTerms?: string | null;
  notes?: string | null;
  freight?: Money | null;
  validityDays?: number | null;
  currency?: Currency | null;
}

/** Whole UTC days from `from` to `to` (`YYYY-MM-DD`). */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * "Use" a template (B-08: it prefills terms, never the product, quantity or unit price): every term the template sets
 * replaces the form's; terms it leaves empty keep what the form has. `validityDays` sets "valid until" to today + n
 * (UTC). The template's currency applies only while no unit price is entered (a typed price is never re-labelled);
 * its freight only when its currency is the form's (otherwise it is skipped and named in `skipped`). Freight needs
 * the freight line (`opts.freight`, the same flag).
 */
export function applyTemplate(
  v: FormValues,
  t: TemplateTerms,
  opts: { freight: boolean; today: string },
): { values: FormValues; skipped: FieldKey[] } {
  const next: FormValues = { ...v };
  const skipped: FieldKey[] = [];
  const text = (x: string | null | undefined) => (x !== null && x !== undefined && x.trim() !== "" ? x : null);
  if (text(t.unit)) next.unit = t.unit!;
  if (t.moq != null) next.moq = String(t.moq);
  if (t.leadTimeDays != null) next.leadTimeDays = String(t.leadTimeDays);
  if (text(t.incoterm)) next.incoterm = t.incoterm!;
  if (text(t.port)) next.port = t.port!;
  if (text(t.paymentTerms)) next.paymentTerms = t.paymentTerms!;
  if (text(t.sampleTerms)) next.sampleTerms = t.sampleTerms!;
  if (text(t.notes)) next.notes = t.notes!;
  if (t.validityDays != null) next.validUntil = addDaysIso(opts.today, t.validityDays);
  if (t.currency && v.unitPriceMinor === null) next.currency = t.currency;
  if (t.freight) {
    if (opts.freight && t.freight.currency === next.currency) next.freightMinor = String(t.freight.amountMinor);
    else skipped.push("freight");
  }
  return { values: next, skipped };
}

/**
 * "Save Current as Template" (SQT-10 `terms`): the form's terms, without product, quantity or unit price (B-08).
 * Empty fields are sent as null; "valid until" becomes `validityDays` counted from today (UTC), kept only within the
 * contract's 1…365; freight only with the freight line on.
 */
export function templateTermsFromValues(v: FormValues, opts: { freight: boolean; today: string }): TemplateTerms {
  const int = (s: string) => {
    const t = s.replace(/,/g, "").trim();
    return /^\d+$/.test(t) ? Number(t) : null;
  };
  const text = (s: string) => (s.trim() === "" ? null : s.trim());
  const days = v.validUntil ? daysBetween(opts.today, v.validUntil) : null;
  return {
    unit: text(v.unit),
    moq: int(v.moq),
    leadTimeDays: int(v.leadTimeDays),
    incoterm: text(v.incoterm),
    port: text(v.port),
    paymentTerms: text(v.paymentTerms),
    sampleTerms: text(v.sampleTerms),
    notes: text(v.notes),
    validityDays: days !== null && days >= 1 && days <= 365 ? days : null,
    currency: v.currency,
    ...(opts.freight
      ? { freight: v.freightMinor !== null ? { amountMinor: Number(v.freightMinor), currency: v.currency } : null }
      : {}),
  };
}
