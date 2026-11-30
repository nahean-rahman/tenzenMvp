/**
 * UX-37 (M1 UX review): ACAT-01 `productCount` counts a category's own (direct) products. In the console a parent's
 * figure is the total of its whole sub-tree, summed from the same response, with the direct count beside it when the
 * two differ, so "Garments & Textiles" no longer reads "0 products" while Knitwear and Denim hold products.
 */
export interface CountedCategory {
  productCount: number;
  children: readonly CountedCategory[];
}

export function totalProducts(c: CountedCategory): number {
  return c.children.reduce((n, k) => n + totalProducts(k), c.productCount);
}

/** `3 products (0 direct)`, or `3 products` when all are direct. `unit: false` drops the word (table cells). */
export function productCountText(c: CountedCategory, unit = true): string {
  const total = totalProducts(c);
  const main = unit ? `${total} ${total === 1 ? "product" : "products"}` : String(total);
  return total === c.productCount ? main : `${main} (${c.productCount} direct)`;
}
