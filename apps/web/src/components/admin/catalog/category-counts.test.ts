import { describe, expect, it } from "vitest";
import { productCountText, totalProducts } from "./category-counts";

const leaf = (productCount: number) => ({ productCount, children: [] });

describe("category product counts (UX-37)", () => {
  it("adds the products of every sub-category, at any depth", () => {
    const tree = { productCount: 0, children: [leaf(2), { productCount: 1, children: [leaf(4)] }] };
    expect(totalProducts(tree)).toBe(7);
  });

  it("labels the direct count when it differs from the total", () => {
    expect(productCountText({ productCount: 0, children: [leaf(2), leaf(1)] })).toBe("3 products (0 direct)");
    expect(productCountText({ productCount: 1, children: [leaf(0)] })).toBe("1 product");
    expect(productCountText(leaf(0))).toBe("0 products");
    expect(productCountText({ productCount: 2, children: [leaf(3)] }, false)).toBe("5 (2 direct)");
  });
});
