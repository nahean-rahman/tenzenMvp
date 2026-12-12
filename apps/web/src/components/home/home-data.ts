import { randomUUID } from "node:crypto";
import { cache } from "react";
import { assertPublicPageRead, loaderErrorRef } from "@/server/http/page-rate-limit";
import { getCurrentUser } from "@/server/guards";
import { catalogDeps } from "@/server/services/catalog/deps";
import { catalogHome } from "@/server/services/catalog/home";
import { getFlags } from "@/server/flags";
import { popularSearches } from "@/server/services/search-log";

// In-process read of CATL-01 for the server-rendered homepage (ADR-007 §1: the same service and the same BR-DISC-05
// visibility module as GET /api/v1/catalog/home; rendered per request, no ISR). `cache` dedupes the call between the
// hero trust line and the sections within one request.

export type CatalogHome = Awaited<ReturnType<typeof catalogHome>>;
export type HomeLoad = { ok: true; data: CatalogHome } | { ok: false; ref: string };

/**
 * WF-001 hero chips (BR-DISC-09, B-60, FF_DISCOVERY_PERSONALIZATION): the same `popularSearches` CATL-01 returns, read
 * on its own so the hero does not wait for the sections. [] while the flag is off or on any error (chips are optional).
 */
export const loadPopularSearches = cache(async (): Promise<string[]> => {
  try {
    return await popularSearches(await getFlags());
  } catch {
    return [];
  }
});

export const loadHome = cache(async (): Promise<HomeLoad> => {
  try {
    await assertPublicPageRead();
    const ctx = await getCurrentUser();
    const deps = await catalogDeps(ctx?.user.currency);
    return { ok: true, data: await catalogHome(deps, ctx) };
  } catch (e) {
    const ref = loaderErrorRef("home", e, () => `ERR-${randomUUID().slice(0, 8).toUpperCase()}`);
    return { ok: false, ref };
  }
});

