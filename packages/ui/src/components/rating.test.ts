// Server-render checks for the supplier rating components (BR-ORD-26, FF_SUPPLIER_REVIEWS; D-31).
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RatingSummary, Stars, ratingText } from "./rating";
import { SupplierCard } from "./discovery-cards";

describe("RatingSummary / Stars", () => {
  it("renders nothing without a rating; value with one decimal and an accessible sentence", () => {
    expect(renderToStaticMarkup(h(RatingSummary, { rating: null }))).toBe("");
    expect(renderToStaticMarkup(h(RatingSummary, { rating: { average: 4, count: 0 } }))).toBe("");
    const html = renderToStaticMarkup(h(RatingSummary, { rating: { average: 4.25, count: 12 } }));
    expect(html).toContain("4.3");
    expect(html).toContain("· 12 reviews");
    expect(html).toContain("Rated 4.3 out of 5 from 12 reviews");
    expect(
      renderToStaticMarkup(
        h(RatingSummary, { rating: { average: 5, count: 1 }, variant: "compact" }),
      ),
    ).toContain("(1)");
    expect(ratingText(5)).toBe("5.0");
  });

  it("Stars announces N out of 5 and fills N stars", () => {
    const html = renderToStaticMarkup(h(Stars, { value: 3 }));
    expect(html).toContain('aria-label="3 out of 5 stars"');
    expect(html.match(/fill-brand-orange/g)).toHaveLength(3);
  });

  it("SupplierCard shows the rating only when given", () => {
    const base = {
      name: "Rupsha Jute (fictional)",
      href: "/s/x",
      verificationLevel: "verified" as const,
    };
    expect(renderToStaticMarkup(h(SupplierCard, base))).not.toContain("supplier-card-rating");
    expect(
      renderToStaticMarkup(h(SupplierCard, { ...base, rating: { average: 4.4, count: 7 } })),
    ).toContain("Rated 4.4 out of 5 from 7 reviews");
  });
});
