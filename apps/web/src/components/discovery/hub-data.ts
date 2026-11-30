import { randomUUID } from "node:crypto";
import { cache } from "react";
import { loaderErrorRef } from "@/server/http/page-rate-limit";
import { collectionQuerySchema, featuredSuppliersQuerySchema } from "@tenzen/shared";
import { getFlags } from "@/server/flags";
import { ApiError } from "@/server/http/errors";
import { featuredSuppliersHub, getCollection } from "@/server/services/discovery-hub";
import { loadCatalogContext } from "./category-data";

// In-process reads for the D-10 discovery screens (ADR-007 §1): WF-010 `/collections/:slug` (CATL-08, CATL-10 "more")
// and WF-011 `/suppliers/featured` (CATL-09). Both answer 404 while their flag is off, like the API routes
// (FF_COLLECTIONS, FF_FEATURED_SUPPLIERS_HUB; proposed BR-DISC-15 / BR-DISC-16, B-62, on in staging).

const errorRef = () => `ERR-${randomUUID().slice(0, 8).toUpperCase()}`;

export const COLLECTION_PAGE_SIZE = 24;

/** D-10 flags; off when the flag read fails (the screens then 404, as the API does). */
export const loadHubFlags = cache(async () => {
  try {
    const f = await getFlags();
    return {
      collections: f.FF_COLLECTIONS,
      featuredHub: f.FF_FEATURED_SUPPLIERS_HUB,
      rfq: f.FF_RELEASE_M3_QUOTING,
      quoteRequest: f.FF_PDP_REQUEST_QUOTE,
    };
  } catch {
    return { collections: false, featuredHub: false, rfq: false, quoteRequest: false };
  }
});

export type CollectionDto = Awaited<ReturnType<typeof getCollection>>;

export type CollectionLoad =
  | { kind: "ok"; collection: CollectionDto }
  | { kind: "not_found" }
  | { kind: "error"; ref: string };

/**
 * CATL-08: a served collection (published, inside its window) with a page of public products and up to 4 more
 * collections. Draft, archived, out-of-window, unknown, or the flag off → not found. An out-of-range `page` falls
 * back to the first page parameters (validation), never an error page.
 */
export const loadCollection = cache(
  async (
    slug: string,
    page: string | undefined,
    currency: string | undefined,
  ): Promise<CollectionLoad> => {
    if (!(await loadHubFlags()).collections) return { kind: "not_found" };
    const parsed = collectionQuerySchema.safeParse({
      page,
      pageSize: String(COLLECTION_PAGE_SIZE),
      ...(currency ? { currency } : {}),
    });
    const q = parsed.success
      ? parsed.data
      : collectionQuerySchema.parse({ pageSize: String(COLLECTION_PAGE_SIZE) });
    try {
      const { session } = await loadCatalogContext();
      const display = q.currency ?? session?.user.currency;
      return {
        kind: "ok",
        collection: await getCollection(slug, { ...q, ...(display ? { currency: display } : {}) }),
      };
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return { kind: "not_found" };
      const ref = loaderErrorRef("collection", e, errorRef);
      return { kind: "error", ref };
    }
  },
);

export type HubDto = Awaited<ReturnType<typeof featuredSuppliersHub>>;

export type HubLoad =
  | {
      kind: "ok";
      hub: HubDto;
      /** The `category` filter was not a public category (422): the unfiltered hub is shown with a warning. */
      invalidCategory: boolean;
      category: { slug: string; name: string } | null;
      /** Public top-level categories for the filter links. */
      categories: { slug: string; name: string }[];
    }
  | { kind: "not_found" }
  | { kind: "error"; ref: string };

export const HUB_LIMIT = 12;

/** CATL-09 featured + trending suppliers, optionally narrowed to a category subtree. */
export const loadHub = cache(async (category: string | undefined): Promise<HubLoad> => {
  if (!(await loadHubFlags()).featuredHub) return { kind: "not_found" };
  try {
    const { deps } = await loadCatalogContext();
    const categories = deps.tree.roots
      .filter((c) => c.count > 0)
      .map((c) => ({ slug: c.slug, name: c.name }));
    const parsed = featuredSuppliersQuerySchema.safeParse({
      limit: String(HUB_LIMIT),
      ...(category ? { category } : {}),
    });
    let invalidCategory = !parsed.success;
    let hub: HubDto;
    const q = parsed.success ? parsed.data : { limit: HUB_LIMIT };
    try {
      hub = await featuredSuppliersHub(q);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 422) throw e;
      invalidCategory = true;
      hub = await featuredSuppliersHub({ limit: HUB_LIMIT });
    }
    const node = !invalidCategory && category ? (deps.tree.bySlug.get(category) ?? null) : null;
    return {
      kind: "ok",
      hub,
      invalidCategory,
      category: node ? { slug: node.slug, name: node.name } : null,
      categories,
    };
  } catch (e) {
    const ref = loaderErrorRef("featured-suppliers", e, errorRef);
    return { kind: "error", ref };
  }
});
