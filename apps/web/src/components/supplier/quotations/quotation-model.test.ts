import { describe, expect, it } from "vitest";
import { quotationUpdateSchema } from "@tenzen/shared";
import type { QuotationTerms } from "./api";
import {
  acknowledge,
  addDaysIso,
  applyTemplate,
  templateTermsFromValues,
  allErrors,
  changedFields,
  createBody,
  diffBody,
  emptyValues,
  errorsFromIssues,
  fieldError,
  mergeLocal,
  previewTotalMinor,
  valuesFromTerms,
  versionDiffRows,
  type FormValues,
} from "./quotation-model";

const NOW = new Date("2026-12-01T10:00:00Z");
const off = { freight: false };

const terms = (over: Partial<QuotationTerms> = {}): QuotationTerms => ({
  product: null,
  quantity: 2000,
  unit: "pcs",
  unitPrice: { amountMinor: 145, currency: "USD" },
  freight: null,
  total: { amountMinor: 290000, currency: "USD" },
  moq: 500,
  leadTimeDays: 30,
  incoterm: "FOB",
  port: "Chattogram",
  paymentTerms: "30% deposit",
  validUntil: "2026-12-20",
  sampleTerms: null,
  notes: null,
  attachments: [],
  ...over,
});

const filled = (): FormValues => valuesFromTerms(terms());

describe("quotation form model", () => {
  it("maps stored terms to form values and back without changes", () => {
    const v = filled();
    expect(v.unitPriceMinor).toBe("145");
    expect(v.moq).toBe("500");
    expect(changedFields(v, valuesFromTerms(terms()))).toEqual([]);
  });

  it("sends only the changed fields, as the contract's SQT-04 body", () => {
    const saved = filled();
    const cur = { ...saved, unitPriceMinor: "150", leadTimeDays: "21", port: "  " };
    const { body, fields } = diffBody(saved, cur, {}, off);
    expect(fields.sort()).toEqual(["leadTimeDays", "port", "unitPrice"].sort());
    expect(body).toEqual({
      unitPrice: { amountMinor: 150, currency: "USD" },
      leadTimeDays: 21,
      port: null,
    });
    expect(quotationUpdateSchema.safeParse({ editVersion: 3, ...body }).success).toBe(true);
  });

  it("holds back a field with an error until it is fixed", () => {
    const saved = filled();
    const cur = { ...saved, moq: "abc", notes: "Natural jute" };
    const errors = allErrors(cur, { complete: false }, NOW);
    expect(errors.moq).toBeTruthy();
    const { fields } = diffBody(saved, cur, errors, off);
    expect(fields).toEqual(["notes"]);
  });

  it("creates with every filled field and acknowledges only what was sent", () => {
    const cur = { ...emptyValues("USD"), quantity: 10, unit: "kg" };
    const { body, fields } = createBody(cur, {}, off);
    expect(body).toEqual({ quantity: 10, unit: "kg" });
    const ack = acknowledge(emptyValues("USD"), cur, fields);
    expect(changedFields(ack, cur)).toEqual([]);
  });

  it("checks completeness for submit (quantity, unit, unit price above zero)", () => {
    const e = allErrors({ ...emptyValues("USD"), unitPriceMinor: "0" }, { complete: true }, NOW);
    expect(Object.keys(e).sort()).toEqual(["quantity", "unit", "unitPrice"]);
    expect(allErrors(filled(), { complete: true }, NOW)).toEqual({});
  });

  it("rejects a validity before today (UTC) and accepts today", () => {
    expect(fieldError("validUntil", { ...filled(), validUntil: "2026-11-30" }, NOW)).toBeTruthy();
    expect(fieldError("validUntil", { ...filled(), validUntil: "2026-12-01" }, NOW)).toBeNull();
    expect(addDaysIso("2026-12-25", 14)).toBe("2027-01-08");
  });

  it("previews the total as quantity × unit price in minor units (freight only with the flag)", () => {
    const v = { ...filled(), freightMinor: "1000" };
    expect(previewTotalMinor(v, off)).toBe(290000n);
    expect(previewTotalMinor(v, { freight: true })).toBe(291000n);
    expect(previewTotalMinor({ ...v, quantity: null }, off)).toBeNull();
  });

  it("does not send freight while FF_QUOTATION_TEMPLATES is off", () => {
    const saved = filled();
    const { body } = diffBody(saved, { ...saved, freightMinor: "500" }, {}, off);
    expect(body).toEqual({});
  });

  it("keeps my changes on top of the latest version after a conflict", () => {
    const base = filled();
    const mine = { ...base, notes: "Mine" };
    const latest = { ...base, port: "Mongla" };
    const merged = mergeLocal(latest, base, mine);
    expect(merged.port).toBe("Mongla");
    expect(merged.notes).toBe("Mine");
  });

  it("maps server issue paths to fields", () => {
    expect(
      errorsFromIssues([
        { path: "unitPrice.amountMinor", message: "Too small" },
        { path: "attachmentUploadIds.0", message: "Not ready" },
        { path: "productId", message: "Choose one of your own products." },
      ]),
    ).toEqual({
      unitPrice: "Too small",
      attachments: "Not ready",
      product: "Choose one of your own products.",
    });
  });

  it("builds version diff rows with the changed terms marked", () => {
    const rows = versionDiffRows(terms(), terms({ leadTimeDays: 20 }));
    const lead = rows.find((r) => r.key === "leadTimeDays")!;
    expect(lead).toMatchObject({ from: "30 days", to: "20 days", changed: true });
    expect(rows.filter((r) => r.changed).map((r) => r.key)).toEqual(["leadTimeDays"]);
  });
});

describe("quotation templates (FF_QUOTATION_TEMPLATES, B-08)", () => {
  const today = "2026-12-12";
  const filled = (): FormValues => ({
    ...emptyValues("USD"),
    product: { id: "PRD-1", name: "Jute bag" },
    quantity: 1000,
    unit: "pcs",
    unitPriceMinor: "250",
    moq: "500",
    notes: "Keep me",
  });

  it("Use: sets only the terms the template has; never product, quantity or unit price; validity from today", () => {
    const { values, skipped } = applyTemplate(
      filled(),
      { incoterm: "FOB", port: "Chattogram", paymentTerms: "30% advance", moq: null, notes: "", validityDays: 30, freight: { amountMinor: 115000, currency: "USD" } },
      { freight: true, today },
    );
    expect(values).toMatchObject({
      product: { id: "PRD-1" },
      quantity: 1000,
      unitPriceMinor: "250",
      moq: "500",
      notes: "Keep me",
      incoterm: "FOB",
      port: "Chattogram",
      paymentTerms: "30% advance",
      validUntil: "2027-01-11",
      freightMinor: "115000",
    });
    expect(skipped).toEqual([]);
  });

  it("Use: the template currency applies only before a price is typed; freight in another currency is skipped", () => {
    const priced = applyTemplate(filled(), { currency: "BDT", freight: { amountMinor: 5000, currency: "BDT" } }, { freight: true, today });
    expect(priced.values.currency).toBe("USD");
    expect(priced.values.freightMinor).toBeNull();
    expect(priced.skipped).toEqual(["freight"]);
    const fresh = applyTemplate(emptyValues("USD"), { currency: "BDT", freight: { amountMinor: 5000, currency: "BDT" } }, { freight: true, today });
    expect(fresh.values).toMatchObject({ currency: "BDT", freightMinor: "5000" });
    // Freight line off: never applied.
    expect(applyTemplate(emptyValues("USD"), { freight: { amountMinor: 1, currency: "USD" } }, { freight: false, today }).skipped).toEqual(["freight"]);
  });

  it("Save Current as Template: terms only, empty → null, validity as days from today (1…365), freight with the line on", () => {
    const v = { ...filled(), incoterm: "CIF", port: " Hamburg ", validUntil: "2026-12-26", freightMinor: "9900" };
    expect(templateTermsFromValues(v, { freight: true, today })).toEqual({
      unit: "pcs",
      moq: 500,
      leadTimeDays: null,
      incoterm: "CIF",
      port: "Hamburg",
      paymentTerms: null,
      sampleTerms: null,
      notes: "Keep me",
      validityDays: 14,
      currency: "USD",
      freight: { amountMinor: 9900, currency: "USD" },
    });
    const t = templateTermsFromValues({ ...v, validUntil: "2026-12-12" }, { freight: false, today });
    expect(t.validityDays).toBeNull();
    expect("freight" in t).toBe(false);
  });
});
