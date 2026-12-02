import { describe, expect, it } from "vitest";
import type { BuyerOrder } from "@tenzen/shared";
import {
  PAYMENT_TERMS_OPTIONS,
  addressLine,
  checkoutStep,
  lineView,
  moveToRfqHref,
  parseQuantity,
  paymentTermsLabel,
  stepHref,
} from "./model";

type Line = BuyerOrder["lines"][number];
const line = (over: Partial<Line> = {}): Line => ({
  id: "6f1c2c1e-9a55-4c5e-8b0a-1d7a5c0f0a01",
  product: {
    id: "PRD-4401",
    name: "Natural Jute Shopping Bag",
    slug: "natural-jute-bag",
    public: true,
  },
  name: "Natural Jute Shopping Bag",
  quantity: 500,
  unit: "pcs",
  unitPrice: { amountMinor: 145, currency: "USD" },
  lineTotal: { amountMinor: 72_500, currency: "USD" },
  moq: 1000,
  belowMoq: true,
  ...over,
});

describe("checkout model (WF-020…022, T4-23)", () => {
  it("reads ?step= strictly; anything else is the cart", () => {
    expect(checkoutStep("review")).toBe("review");
    expect(checkoutStep(["confirm", "review"])).toBe("confirm");
    expect(checkoutStep("cart")).toBe("cart");
    expect(checkoutStep("pay")).toBe("cart");
    expect(checkoutStep(undefined)).toBe("cart");
  });

  it("builds step URLs for one supplier's Draft", () => {
    expect(stepHref("cart")).toBe("/buyer/orders/new?from=cart");
    expect(stepHref("review", "ORD-24031")).toBe("/buyer/orders/new?step=review&order=ORD-24031");
    expect(stepHref("confirm", "ORD-24031")).toBe("/buyer/orders/new?step=confirm&order=ORD-24031");
  });

  it("maps an API line to the table view with minor units and the product link", () => {
    const v = lineView(line());
    expect(v).toMatchObject({
      productId: "PRD-4401",
      href: "/p/natural-jute-bag-PRD-4401",
      unitPriceMinor: 145,
      lineTotalMinor: 72_500,
      belowMoq: true,
      moq: 1000,
    });
    expect(lineView(line({ product: null })).href).toBeNull();
    expect(
      lineView(line({ product: { id: "PRD-1", name: "x", slug: "x", public: false } })).href,
    ).toBeNull();
  });

  it("prefills Move to RFQ with the supplier, the below-MOQ product and its MOQ", () => {
    const href = moveToRfqHref("SUP-1001", [line({ belowMoq: false, name: "Other" }), line()]);
    const u = new URL(href!, "https://x.test");
    expect(u.pathname).toBe("/buyer/rfqs/new");
    expect(u.searchParams.get("supplier")).toBe("SUP-1001");
    expect(u.searchParams.get("q")).toBe("Natural Jute Shopping Bag");
    expect(u.searchParams.get("quantity")).toBe("1000");
    expect(moveToRfqHref("SUP-1001", [line({ belowMoq: false })])).toBeNull();
  });

  it("parses whole quantities in the ORD-02 range only", () => {
    expect(parseQuantity("2,000")).toBe(2000);
    expect(parseQuantity(" 7 ")).toBe(7);
    expect(parseQuantity("0")).toBeNull();
    expect(parseQuantity("1.5")).toBeNull();
    expect(parseQuantity("-3")).toBeNull();
    expect(parseQuantity("")).toBeNull();
    expect(parseQuantity("100000001")).toBeNull();
  });

  it("offers exactly the BR-PAY-10 payment terms with labels", () => {
    expect(PAYMENT_TERMS_OPTIONS.map((o) => o.value).sort()).toEqual([
      "dp",
      "lc_at_sight",
      "tt",
      "tt_30_70",
    ]);
    expect(paymentTermsLabel("tt_30_70")).toBe("30/70 T/T");
    expect(paymentTermsLabel("card")).toBeNull();
    expect(paymentTermsLabel(null)).toBeNull();
  });

  it("formats an address on one line", () => {
    expect(
      addressLine({ line1: "Am Sandtorkai 41", city: "Hamburg", postcode: "20457", country: "DE" }),
    ).toBe("Am Sandtorkai 41, 20457 Hamburg, DE");
  });
});
