// In-process reads for the product detail page `/p/:slug-:id` (WF-006/007, ADR-007 §1): CATL-03 (`productDetail`),
// CATL-04 (`relatedFor`) and the caller's SAVE-01 heart state, through the same services and BR-DISC-05 visibility
// module as the /api/v1 handlers. `cache` shares one read between generateMetadata and the page.
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { assertPublicPageRead, loaderErrorRef } from "@/server/http/page-rate-limit";
import { can } from "@tenzen/shared";
import { getCurrentUser } from "@/server/guards";
import { ApiError } from "@/server/http/errors";
import { catalogDeps } from "@/server/services/catalog/deps";
import { productDetail, relatedFor } from "@/server/services/catalog/detail";
import { featuredProducts } from "@/server/services/catalog/home";
import { listSavedItems } from "@/server/services/saved-items";

export type ProductDetailDto = Awaited<ReturnType<typeof productDetail>>;
export type AvailableDetail = Extract<
  ProductDetailDto,
  { state: "available" | "supplier_unverified" }
>;
export type RelatedDto = Awaited<ReturnType<typeof relatedFor>>;

const errorRef = () => `ERR-${randomUUID().slice(0, 8).toUpperCase()}`;

export type ProductLoad =
  | { kind: "ok"; detail: ProductDetailDto; deps: Awaited<ReturnType<typeof catalogDeps>> }
  | { kind: "not_found" }
  | { kind: "error"; ref: string };

/** CATL-03 in the viewer's display currency (`?currency=`, else the account currency, else USD). */
export const loadProduct = cache(
  async (publicId: string, currency: string | undefined): Promise<ProductLoad> => {
    try {
      await assertPublicPageRead();
      const session = await getCurrentUser();
      const deps = await catalogDeps(currency ?? session?.user.currency);
      return { kind: "ok", detail: await productDetail(publicId, deps), deps };
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 422))
        return { kind: "not_found" };
      const ref = loaderErrorRef("product", e, errorRef);
      return { kind: "error", ref };
    }
  },
);

/** CATL-04 related products and similar suppliers; null on failure (the sections show their error state). */
export const loadRelated = cache(async (publicId: string, currency: string | undefined) => {
  const r = await loadProduct(publicId, currency);
  if (r.kind !== "ok" || r.detail.state !== "available") return { ok: true as const, data: null };
  try {
    return { ok: true as const, data: await relatedFor(publicId, r.deps) };
  } catch (e) {
    const ref = loaderErrorRef("product:related", e, errorRef);
    return { ok: false as const, ref };
  }
});

/**
 * Review R-1 (WF-006 unavailable state, ADR-007 §4): alternatives on the unavailable-product 404, the featured public
 * products (same visibility predicate as CATL-01). Never fails the 404 itself: `[]` on any error.
 */
export const loadUnavailableAlternatives = cache(async () => {
  try {
    await assertPublicPageRead();
    const session = await getCurrentUser();
    return await featuredProducts(await catalogDeps(session?.user.currency), 4);
  } catch (e) {
    loaderErrorRef("product:alternatives", e, errorRef);
    return [];
  }
});

/** SAVE-01 `itemIds` heart state: the saved-item id, or null (not saved, not allowed, or the read failed). */
export async function loadSavedId(productId: string): Promise<string | null> {
  const session = await getCurrentUser();
  if (!session || session.impersonation || !can(session.principal, "account.saved.manage"))
    return null;
  try {
    const page = await listSavedItems(session, {
      itemType: "product",
      itemIds: [productId],
      limit: 1,
    });
    return page.items.find((i) => i.itemId === productId)?.id ?? null;
  } catch (e) {
    console.error("[product:saved]", e);
    return null;
  }
}
