import { describe, expect, it } from "vitest";
import { rfqCreateSchema, rfqUpdateSchema } from "@tenzen/shared";
import type { Rfq } from "./api";
import {
  acknowledge,
  changedFields,
  createBody,
  deadlineInstant,
  diffBody,
  emptyValues,
  estimatedTotalText,
  fieldError,
  fieldOfIssuePath,
  mergeLocal,
  prefillCountry,
  prefillQuantity,
  quantityText,
  requiredError,
  stepErrors,
  targetText,
  valuesFromRfq,
  type FormValues,
} from "./rfq-model";

const base = (): FormValues => ({
  ...emptyValues("USD"),
  title: "Organic cotton tote bag",
  categoryId: "0b0c7a1e-5d55-4b8e-9b7e-3a1d2b3c4d5e",
  description: "<p>38 × 42 cm, 10 oz canvas</p>",
  quantity: "20,000",
  unit: "pc",
  targetMinor: "110",
});

const rfq = (over: Partial<Rfq> = {}): Rfq => ({
  id: "RFQ-9001",
  status: "draft",
  version: 3,
  title: "Jute shopping bags",
  category: { id: "0b0c7a1e-5d55-4b8e-9b7e-3a1d2b3c4d5e", name: "Jute Bags" },
  description: "<p>Natural jute</p>",
  attachments: [
    {
      uploadId: "7f0c7a1e-5d55-4b8e-9b7e-3a1d2b3c4d5e",
      fileName: "spec.pdf",
      contentType: "application/pdf",
      sizeBytes: 2048,
      contentUrl: "/api/v1/files/x",
    },
  ],
  sampleRequired: true,
  quantity: 5000,
  unit: "pc",
  targetUnitPrice: { amountMinor: 95, currency: "USD" },
  currency: "USD",
  frequency: "recurring",
  destinationCountry: "DE",
  destinationPort: "Hamburg",
  incoterm: "FOB",
  requiredBy: "2027-02-15",
  shippingMethod: "sea_fcl",
  packaging: null,
  paymentPreference: "tt_30_70",
  deadline: "2026-12-31T23:59:59.000Z",
  visibility: "invited",
  invitedSuppliers: [{ id: "SUP-1001", name: "Fixture Ltd", verificationLevel: "verified" }],
  certificationsRequired: ["GOTS"],
  sourceInquiryId: null,
  updatedAt: "2026-11-30T10:00:00.000Z",
  ...over,
});

describe("RFQ wizard model (WF-014/015, RFQ-01/02)", () => {
  it("round-trips a stored RFQ into form values", () => {
    const v = valuesFromRfq(rfq());
    expect(v.quantity).toBe("5000");
    expect(v.targetMinor).toBe("95");
    expect(v.deadline).toBe("2026-12-31");
    expect(v.invited.map((s) => s.id)).toEqual(["SUP-1001"]);
    expect(changedFields(v, valuesFromRfq(rfq()))).toEqual([]);
  });

  it("sends only changed fields, each valid for the shared RfqUpdate schema", () => {
    const saved = valuesFromRfq(rfq());
    const cur = {
      ...saved,
      title: "Jute bags, laminated",
      quantity: "6,000",
      deadline: "2027-01-10",
    };
    const { body, fields } = diffBody(saved, cur);
    expect(fields).toEqual(["title", "quantity", "deadline"]);
    expect(body).toEqual({
      title: "Jute bags, laminated",
      quantity: 6000,
      deadline: deadlineInstant("2027-01-10"),
    });
    expect(rfqUpdateSchema.safeParse({ ...body, version: 3 }).success).toBe(true);
  });

  it("keeps fields with a client error out of the autosave until fixed", () => {
    const saved = valuesFromRfq(rfq());
    const cur = { ...saved, title: "ab", packaging: "Polybag" };
    const { fields } = diffBody(saved, cur, stepErrors("all", cur, { complete: false }));
    expect(fields).toEqual(["packaging"]);
  });

  it("sends invites only with visibility invited, and with the switch to invited", () => {
    const saved = { ...base(), visibility: "all_verified" as const, invited: [] };
    const picked = {
      ...saved,
      invited: [{ id: "SUP-1001", name: "F", verificationLevel: "verified" as const }],
    };
    expect(diffBody(saved, picked).fields).toEqual([]);
    const switched = { ...picked, visibility: "invited" as const };
    const { body } = diffBody(saved, switched);
    expect(body).toEqual({ visibility: "invited", invitedSupplierIds: ["SUP-1001"] });
    expect(rfqUpdateSchema.safeParse({ ...body, version: 1 }).success).toBe(true);
  });

  it("builds a valid RfqCreate body from the first values (title required)", () => {
    const v = { ...emptyValues("BDT"), title: "Leather wallets" };
    const { body } = createBody(v);
    expect(body).toEqual({ title: "Leather wallets" });
    const full = createBody(base()).body;
    expect(full).toMatchObject({ title: "Organic cotton tote bag", quantity: 20000, unit: "pc" });
    expect(full.targetUnitPrice).toEqual({ amountMinor: 110, currency: "USD" });
    expect(rfqCreateSchema.safeParse(full).success).toBe(true);
  });

  it("merges after a stale version: latest values plus this page's own edits", () => {
    const saved = valuesFromRfq(rfq());
    const local = { ...saved, title: "Mine", targetMinor: "120" };
    const latest = { ...saved, packaging: "Theirs", title: "Theirs" };
    const merged = mergeLocal(latest, saved, local);
    expect(merged.title).toBe("Mine");
    expect(merged.targetMinor).toBe("120");
    expect(merged.packaging).toBe("Theirs");
  });

  it("acknowledges exactly the sent fields", () => {
    const saved = emptyValues("USD");
    const sent = { ...base() };
    const ack = acknowledge(saved, sent, ["title", "targetMinor"]);
    expect(ack.title).toBe(sent.title);
    expect(ack.targetMinor).toBe("110");
    expect(ack.quantity).toBe("");
  });

  it("checks formats on blur and RFQ-03 completeness on submit", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    const v = { ...emptyValues("USD"), title: "ab", quantity: "12x", deadline: "2026-11-29" };
    expect(fieldError("title", v)).toMatch(/at least 3/);
    expect(fieldError("quantity", v)).toMatch(/whole number/);
    expect(fieldError("deadline", v, now)).toMatch(/today or a later date/);
    expect(fieldError("deadline", { ...v, deadline: "2026-11-30" }, now)).toBeNull();
    expect(requiredError("categoryId", v)).toBe("Choose a category.");
    expect(requiredError("description", { ...v, description: "<p> </p>" })).not.toBeNull();
    expect(requiredError("invited", { ...v, visibility: "invited" })).toMatch(
      /Invite at least one/,
    );
    expect(Object.keys(stepErrors(0, base(), { complete: true }))).toEqual([]);
    expect(Object.keys(stepErrors(1, { ...base(), unit: "" }, { complete: true }))).toEqual([
      "unit",
    ]);
  });

  it("formats the summary rail values", () => {
    expect(quantityText(base())).toBe("20,000 Pieces");
    expect(targetText(base())).toBe("$1.10 / Piece");
    expect(estimatedTotalText(base())).toBe("$22,000.00");
  });

  it("maps API issue paths to form fields", () => {
    expect(fieldOfIssuePath("invitedSupplierIds.0")).toBe("invited");
    expect(fieldOfIssuePath("targetUnitPrice.amountMinor")).toBe("targetMinor");
    expect(fieldOfIssuePath("attachmentUploadIds")).toBe("attachments");
    expect(fieldOfIssuePath("nope")).toBeNull();
  });
});

describe("home RFQ band prefill (spec 04 §1 item 9 → /rfq/new → wizard)", () => {
  const countries = [
    { value: "DE", label: "Germany" },
    { value: "US", label: "United States" },
  ];
  it("carries a whole-number quantity the Quantity field accepts, else nothing", () => {
    expect(prefillQuantity("20000")).toBe("20000");
    expect(prefillQuantity(" 20,000 ")).toBe("20000");
    for (const bad of [null, undefined, "", "0", "1.5", "abc", "-3", "99999999999999999999"])
      expect(prefillQuantity(bad), String(bad)).toBeNull();
  });
  it("maps a destination naming a country (code or English name) to its ISO code, else nothing", () => {
    expect(prefillCountry("Germany", countries)).toBe("DE");
    expect(prefillCountry(" united states ", countries)).toBe("US");
    expect(prefillCountry("de", countries)).toBe("DE");
    for (const bad of [null, "", "Hamburg", "Germ"])
      expect(prefillCountry(bad, countries)).toBeNull();
  });
});
