// SEO-02 (see not-found-target.ts): would the page for this URL answer 404? Each family asks the same checks its page
// uses, so the proxy rewrites exactly the URLs the page would 404 and no others. A hidden product and an unknown id
// therefore get the same server-rendered body (BR-DISC-04 / BR-SUP-02: existence is not revealed).
// - /p: parseSlugId, then CATL-03's productPageState (detail.ts) over the live row and the BR-DISC-05 facts.
// - /s: parseSupplierSlugId, then BR-SUP-02 isSupplierProfileReachable (CATL-06's first check).
// - /c: resolveCategoryPath over the public category tree (a redirect is not a 404).
// - /help: the page's slug check, then HELP-02's published filter.
// - /collections: FF_COLLECTIONS, then CATL-08's served filter (BR-DISC-15).
// - /legal: the static D-19 document list.
// Any failure answers null: the request goes on to the page, which decides as before.
import { parseSlugId } from "@/components/product/product-view";
import { parseSupplierSlugId } from "@/components/discovery/supplier-profile-view";
import { legalDoc } from "@/components/content/legal-docs";
import { getEnv } from "@/env";
import {
  isCategoryIdPublic,
  isSupplierProfileReachable,
  loadVisibility,
} from "../catalog/visibility";
import { db } from "../db";
import { getFlags } from "../flags";
import { consumePublicPageRead } from "../http/page-rate-limit";
import { loadPublicCategoryTreeWithoutCounts, resolveCategoryPath } from "../services/catalog/categories";
import { optionalSession } from "../services/catalog/deps";
import { productPageState } from "../services/catalog/detail";
import { isCollectionServed } from "../services/discovery-hub";
import { isHelpArticlePublished } from "../services/help";
import { isHelpSlug, type NotFoundTarget } from "./not-found-target";

async function productMissing(segment: string): Promise<boolean> {
  const parsed = parseSlugId(segment);
  if (!parsed) return true;
  const p = await db().product.findUnique({
    where: { publicId: parsed.id },
    select: {
      status: true,
      archivedAt: true,
      deletedAt: true,
      categoryId: true,
      supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
    },
  });
  if (!p) return true;
  const [ctx, flags] = await Promise.all([loadVisibility(), getFlags()]);
  // The public tree holds exactly the categories isCategoryIdPublic accepts (publicCategoryWhere), so this is the same
  // `categoryPublic` productDetail computes.
  return (
    productPageState(p, p.supplier, ctx, isCategoryIdPublic(p.categoryId, ctx), flags) === null
  );
}

async function supplierMissing(segment: string): Promise<boolean> {
  const parsed = parseSupplierSlugId(segment);
  if (!parsed) return true;
  const s = await db().supplierCompany.findUnique({
    where: { publicId: parsed.id },
    select: { status: true, deletedAt: true },
  });
  return !s || !isSupplierProfileReachable(s);
}

async function categoryMissing(category: string, sub: string[]): Promise<boolean> {
  if (sub.length > 1) return true;
  // Path resolution needs no product counts (performance review M2 S3).
  const tree = await loadPublicCategoryTreeWithoutCounts(await loadVisibility());
  return resolveCategoryPath(tree, category, sub).kind === "not_found";
}

/** True when the page for `target` would answer 404, false when it would not, null when unknown. */
export async function pageWouldNotFound(target: NotFoundTarget): Promise<boolean | null> {
  try {
    switch (target.family) {
      case "product":
        return await productMissing(target.segment);
      case "supplier":
        return await supplierMissing(target.segment);
      case "category":
        return await categoryMissing(target.category, target.sub);
      case "help":
        return !isHelpSlug(target.slug) || !(await isHelpArticlePublished(target.slug));
      case "collection":
        return !(await getFlags()).FF_COLLECTIONS || !(await isCollectionServed(target.slug));
      case "legal":
        return legalDoc(target.slug) === null;
    }
  } catch (e) {
    console.error("[not-found-probe]", e);
    return null;
  }
}

/**
 * Security review M2 M-2: the page's loader would have spent one `public-read` unit on this request; the rewritten
 * 404 never runs it, so the probe spends it instead (same subject as the API). False when the caller is over budget:
 * the request then goes on to the page, whose loader refuses it.
 */
export async function spendNotFoundRead(req: Request): Promise<boolean> {
  try {
    const session = await optionalSession(req);
    const d = await consumePublicPageRead(req.headers, session, { appEnv: getEnv().APP_ENV });
    return !d || d.allowed;
  } catch (e) {
    console.error("[not-found-probe] rate limit", e);
    return false;
  }
}
