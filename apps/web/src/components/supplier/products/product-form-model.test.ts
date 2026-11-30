import { describe, expect, it } from "vitest";
import { productInputSchema, productUpdateSchema } from "@tenzen/shared";
import type { CategoryAttribute, Product } from "../api";
import {
  bodyFromValues,
  draftErrors,
  emptyValues,
  errorsFromIssues,
  fieldLabel,
  majorOf,
  stepOf,
  submitErrors,
  valuesFromProduct,
  type FormValues,
} from "./product-form-model";

const CAT = "7d0c8a3e-0d1c-4a3b-9a55-2a6d3c1b9e01";
const SUB = "7d0c8a3e-0d1c-4a3b-9a55-2a6d3c1b9e02";
const IMG = (n: number) => `7d0c8a3e-0d1c-4a3b-9a55-2a6d3c1b9f0${n}`;
const ATTRS: CategoryAttribute[] = [
  { key: "material", name: "Material", type: "text", required: true },
  { key: "gsm", name: "GSM", type: "number", required: false },
  { key: "print", name: "Print", type: "multiselect", options: ["1 colour", "2 colour"], required: false },
];

function complete(over: Partial<FormValues> = {}): FormValues {
  return {
    ...emptyValues(),
    name: "Laminated Jute Shopping Bag",
    topCategoryId: CAT,
    categoryId: SUB,
    description: "<p>Reinforced handles.</p>",
    attributes: { material: "Jute 10oz", gsm: "320", print: ["2 colour"] },
    priceType: "range",
    priceMin: "1.20",
    priceMax: "1.65",
    moq: "1,000",
    unit: "pc",
    leadTimeDays: "30",
    images: [1, 2, 3].map((n) => ({ uploadId: IMG(n), url: `/x/${n}`, name: `i${n}`, alt: "" })),
    ...over,
  };
}

describe("product form model (WF-040 / WF-041)", () => {
  it("builds a PRD-02 body the shared schema accepts, money in minor units", () => {
    const body = bodyFromValues(complete(), ATTRS);
    expect(body).toMatchObject({
      categoryId: SUB,
      priceMin: { amountMinor: 120, currency: "USD" },
      priceMax: { amountMinor: 165, currency: "USD" },
      moq: 1000,
      leadTimeDays: 30,
      attributes: { material: "Jute 10oz", gsm: 320, print: ["2 colour"] },
    });
    expect(productInputSchema.safeParse(body).success).toBe(true);
    expect(productUpdateSchema.safeParse({ ...body, version: 3 }).success).toBe(true);
  });

  it("tiered prices send ascending tiers and the lowest / highest price as the range", () => {
    const body = bodyFromValues(
      complete({
        priceType: "tiered",
        tiers: [
          { key: "a", minQty: "1000", price: "1.65" },
          { key: "b", minQty: "5000", price: "1.45" },
          { key: "c", minQty: "10000", price: "1.20" },
        ],
      }),
      ATTRS,
    );
    expect(body.priceTiers).toEqual([
      { minQty: 1000, unitPrice: { amountMinor: 165, currency: "USD" } },
      { minQty: 5000, unitPrice: { amountMinor: 145, currency: "USD" } },
      { minQty: 10000, unitPrice: { amountMinor: 120, currency: "USD" } },
    ]);
    expect(body.priceMin?.amountMinor).toBe(120);
    expect(body.priceMax?.amountMinor).toBe(165);
    expect(productUpdateSchema.safeParse({ ...body, version: 1 }).success).toBe(true);
  });

  it("a draft needs only name and category; formats are still checked", () => {
    expect(draftErrors({ ...emptyValues(), name: "Jute bag", topCategoryId: CAT }, ATTRS)).toEqual({});
    const e = draftErrors({ ...emptyValues(), name: "ab", hsCode: "12", moq: "1.5", videoUrl: "http://x" }, ATTRS);
    expect(Object.keys(e).sort()).toEqual(["categoryId", "hsCode", "moq", "name", "videoUrl"]);
  });

  it("submit rules mirror PRD-05: description, required attributes, price, MOQ, unit, 3 images, lead time", () => {
    expect(submitErrors(complete(), ATTRS)).toEqual({});
    const e = submitErrors(
      complete({ description: "<p> </p>", attributes: {}, priceMax: "", unit: "", images: [], leadTimeDays: "" }),
      ATTRS,
    );
    expect(Object.keys(e).sort()).toEqual([
      "attributes.material",
      "description",
      "images",
      "leadTimeDays",
      "priceMax",
      "unit",
    ]);
    expect(submitErrors(complete({ priceMin: "2.00", priceMax: "1.00" }), ATTRS).priceMax).toMatch(/at least/);
    const tiers = submitErrors(
      complete({ priceType: "tiered", tiers: [{ key: "a", minQty: "500", price: "1" }, { key: "b", minQty: "400", price: "1" }] }),
      ATTRS,
    );
    expect(tiers["priceTiers.1.minQty"]).toMatch(/above the previous/);
  });

  it("maps server issue paths to fields and steps", () => {
    const e = errorsFromIssues([
      { path: "priceMax.currency", message: "Use USD for every price." },
      { path: "certifications.1", message: "Add this certification to your company profile first." },
      { path: "attributes.material", message: "Material is required." },
      { path: "images", message: "Add at least 3 images." },
    ]);
    expect(Object.keys(e)).toEqual(["priceMax", "certifications", "attributes.material", "images"]);
    expect([stepOf("name"), stepOf("attributes.material"), stepOf("priceTiers.2.minQty"), stepOf("images")]).toEqual([0, 1, 2, 3]);
    expect(fieldLabel("attributes.gsm", ATTRS)).toBe("GSM");
    expect(fieldLabel("priceTiers.0.unitPrice", ATTRS)).toBe("Price tier 1 unit price");
  });

  it("an approved product edits its working revision snapshot over the live values", () => {
    const live = {
      id: "PRD-5101",
      status: "approved",
      category: { id: SUB, name: "Bags", path: ["Jute", "Bags"] },
      name: "Live name",
      description: null,
      keywords: [],
      hsCode: null,
      images: [{ uploadId: IMG(1), url: "https://x/1", alt: "front", position: 0 }],
      videoUrl: null,
      documents: [],
      attributes: {},
      customSpecs: [],
      materials: null,
      certifications: [],
      currency: "USD",
      priceType: "range",
      priceMin: { amountMinor: 110, currency: "USD" },
      priceMax: { amountMinor: 185, currency: "USD" },
      priceTiers: [],
      moq: 1000,
      unit: "pc",
      availableQty: null,
      monthlyCapacity: null,
      leadTimeDays: 30,
      leadTimeTiers: [],
      packaging: null,
      exportMarkets: [],
      portOfLoading: "Chattogram",
      incoterms: ["FOB"],
      samplePolicy: null,
      pendingRevision: { id: "r", status: "draft", submittedAt: null, snapshot: { name: "Revised name", moq: 2000 } },
    } as unknown as Product;
    const v = valuesFromProduct(live, () => CAT);
    expect(v).toMatchObject({ name: "Revised name", moq: "2000", priceMin: "1.10", priceMax: "1.85", topCategoryId: CAT, categoryId: SUB });
    expect(v.images[0]).toMatchObject({ uploadId: IMG(1), alt: "front" });
    expect(majorOf({ amountMinor: 5, currency: "USD" })).toBe("0.05");
  });
});
