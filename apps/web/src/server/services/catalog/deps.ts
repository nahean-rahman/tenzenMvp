// Per-request facts shared by the public catalog services: the BR-DISC-05 visibility context (loaded fresh every
// request, ADR-007 §1), the public category tree, FX-01 display rates (60 s cache), flags (10 s cache) and synonyms
// (60 s cache). Page Server Components call the same services in-process (ADR-007 §1), so they share this loader.
import { resolveSession, type SessionContext } from "../../session";
import { loadFxTable } from "../../catalog/fx";
import { loadVisibility } from "../../catalog/visibility";
import { getFlags } from "../../flags";
import { loadSynonyms } from "../search/query";
import { displayCurrency } from "./cards";
import { loadPublicCategoryTree } from "./categories";
import type { ProductSearchDeps } from "./product-search";

export async function catalogDeps(currency?: string): Promise<ProductSearchDeps> {
  const ctx = await loadVisibility();
  const [tree, fx, flags, synonyms] = await Promise.all([
    loadPublicCategoryTree(ctx),
    loadFxTable(),
    getFlags(),
    loadSynonyms(),
  ]);
  return { ctx, tree, fx, flags, synonyms, display: displayCurrency(currency) };
}

/**
 * The caller's session on a public endpoint (`security: [{}, sessionCookie]`): null for guests and for any session the
 * protected routes would refuse (expired, idle staff, suspended). Never throws.
 */
export async function optionalSession(req: Request): Promise<SessionContext | null> {
  try {
    const r = await resolveSession(req.headers);
    return r.ctx ?? null;
  } catch {
    return null;
  }
}
