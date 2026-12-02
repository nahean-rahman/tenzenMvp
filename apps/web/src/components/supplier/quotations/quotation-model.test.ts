import { describe, expect, it } from "vitest";
import { quotationUpdateSchema } from "@tenzen/shared";
import type { QuotationTerms } from "./api";
import {
  acknowledge,
  addDaysIso,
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
