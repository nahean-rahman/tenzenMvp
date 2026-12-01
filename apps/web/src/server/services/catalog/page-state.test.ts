// The pure page decisions the proxy's 404 probe shares with the pages (SEO-02): CATL-03 productPageState and the
// `/c/:category/:sub?` resolution. Same rule both ways, so the probe rewrites exactly the URLs the page would 404.
import { describe, expect, it } from "vitest";
import { visibilityContextOf } from "../../catalog/visibility";
import type { PublicCategory, PublicCategoryTree } from "./categories";
import { resolveCategoryPath } from "./categories";
import { productPageState } from "./detail";

describe("productPageState (CATL-03, BR-DISC-04/05, BR-SUP-01, BR-DISC-13)", () => {
  const ctx = visibilityContextOf([
    { id: "cat", parentId: null, status: "active", visibility: "public" },
    { id: "hidden", parentId: null, status: "active", visibility: "hidden" },
  ]);
  const live = { status: "approved", archivedAt: null, deletedAt: null, categoryId: "cat" };
  const verified = { status: "active", verificationLevel: "verified", deletedAt: null };
  const off = { FF_UNVERIFIED_PRODUCT_PAGE: false };
  const on = { FF_UNVERIFIED_PRODUCT_PAGE: true };

  it("a public product is available", () => {
    expect(productPageState(live, verified, ctx, true, off)).toBe("available");
  });
  it("a suspended supplier's live product shows the notice", () => {
    expect(productPageState(live, { ...verified, status: "suspended" }, ctx, true, off)).toBe(
      "supplier_suspended",
    );
  });
  it("an unverified active supplier's product is a page only while the flag is on", () => {
    const unv = { ...verified, verificationLevel: "unverified" };
    expect(productPageState(live, unv, ctx, true, off)).toBeNull();
    expect(productPageState(live, unv, ctx, true, on)).toBe("supplier_unverified");
    expect(productPageState(live, { ...unv, status: "pending" }, ctx, true, on)).toBeNull();
  });
  it("draft, archived, deleted, hidden-category and deleted-supplier products are 404", () => {
    expect(productPageState({ ...live, status: "draft" }, verified, ctx, true, on)).toBeNull();
    expect(
      productPageState({ ...live, archivedAt: new Date() }, verified, ctx, true, on),
    ).toBeNull();
    expect(
      productPageState({ ...live, deletedAt: new Date() }, verified, ctx, true, on),
    ).toBeNull();
    expect(
      productPageState({ ...live, categoryId: "hidden" }, verified, ctx, false, on),
    ).toBeNull();
    expect(
      productPageState(
        live,
        { ...verified, status: "suspended", deletedAt: new Date() },
        ctx,
        true,
        on,
      ),
    ).toBeNull();
  });
});

describe("resolveCategoryPath (`/c/:category/:sub?`, ADR-007 §4)", () => {
  const node = (id: string, slug: string, path: string[]): PublicCategory =>
    ({
      id,
      slug,
      name: slug,
      path: path.map((p) => ({ id: p, slug: p === "r" ? "garments" : "polo-shirts", name: p })),
    }) as unknown as PublicCategory;
  const root = node("r", "garments", ["r"]);
  const leaf = node("l", "polo-shirts", ["r", "l"]);
  const tree: PublicCategoryTree = {
    roots: [root],
    byId: new Map([
      ["r", root],
      ["l", leaf],
    ]),
    bySlug: new Map([
      ["garments", root],
      ["polo-shirts", leaf],
    ]),
  };
  it("resolves the canonical root and sub paths", () => {
    expect(resolveCategoryPath(tree, "garments", undefined)).toMatchObject({
      kind: "ok",
      canonicalPath: "/c/garments",
    });
    expect(resolveCategoryPath(tree, "garments", ["polo-shirts"])).toMatchObject({
      kind: "ok",
      canonicalPath: "/c/garments/polo-shirts",
    });
  });
  it("redirects a sub-category reached at the top level", () => {
    expect(resolveCategoryPath(tree, "polo-shirts", [])).toEqual({
      kind: "redirect",
      to: "/c/garments/polo-shirts",
    });
  });
  it("is not found for unknown slugs, a wrong parent and extra segments", () => {
    expect(resolveCategoryPath(tree, "nope", undefined).kind).toBe("not_found");
    expect(resolveCategoryPath(tree, "garments", ["nope"]).kind).toBe("not_found");
    expect(resolveCategoryPath(tree, "polo-shirts", ["polo-shirts"]).kind).toBe("not_found");
    expect(resolveCategoryPath(tree, "garments", ["polo-shirts", "x"]).kind).toBe("not_found");
  });
});
