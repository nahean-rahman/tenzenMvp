// BR-DISC-19 (approved D-31, B-63, FF_GUEST_RECENTLY_VIEWED): a guest's recently viewed products live in this browser
// only (localStorage), at most GUEST_RECENT_MAX product ids, newest first, each with the time it was viewed. Nothing
// about a guest is stored on the server. After sign-in the list is merged into the buyer's RecentView through RECV-02
// `{ items }` and then cleared. Every read validates the stored value, so a damaged or foreign value is ignored.
/**
 * Mirrors GUEST_RECENT_MAX in @tenzen/shared (schemas/m2.ts); guest-recent.test.ts keeps them equal. Kept local because
 * this module runs in every marketplace page's client bundle, and importing it from @tenzen/shared pulled the zod
 * schema module into those bundles (bundle-budget, KNOWN_ISSUES Perf S1).
 */
export const GUEST_RECENT_MAX = 10;

export const GUEST_RECENT_KEY = "tenzen.recentlyViewed.v1";
const PRODUCT_ID = /^PRD-[0-9]{4,8}$/;

export interface GuestView {
  productId: string;
  viewedAt: string;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null; // storage disabled (privacy mode, blocked cookies)
  }
}

/** Pure: the valid, de-duplicated, newest-first list of at most GUEST_RECENT_MAX views in a stored value. */
export function parseGuestViews(raw: string | null): GuestView[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: GuestView[] = [];
  for (const v of value) {
    if (!v || typeof v !== "object") continue;
    const { productId, viewedAt } = v as Record<string, unknown>;
    if (typeof productId !== "string" || !PRODUCT_ID.test(productId) || seen.has(productId)) continue;
    if (typeof viewedAt !== "string" || Number.isNaN(Date.parse(viewedAt))) continue;
    seen.add(productId);
    out.push({ productId, viewedAt: new Date(viewedAt).toISOString() });
  }
  return out.sort((a, b) => b.viewedAt.localeCompare(a.viewedAt)).slice(0, GUEST_RECENT_MAX);
}

/** Pure: the list after viewing `productId` at `at` (moved to the front, capped at GUEST_RECENT_MAX). */
export function addGuestViewTo(list: readonly GuestView[], productId: string, at: Date): GuestView[] {
  if (!PRODUCT_ID.test(productId)) return [...list];
  return [{ productId, viewedAt: at.toISOString() }, ...list.filter((v) => v.productId !== productId)].slice(0, GUEST_RECENT_MAX);
}

export function readGuestViews(): GuestView[] {
  return parseGuestViews(storage()?.getItem(GUEST_RECENT_KEY) ?? null);
}

export function recordGuestView(productId: string, at = new Date()): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(GUEST_RECENT_KEY, JSON.stringify(addGuestViewTo(readGuestViews(), productId, at)));
  } catch {
    // quota or disabled storage: the strip is optional
  }
}

export function clearGuestViews(): void {
  try {
    storage()?.removeItem(GUEST_RECENT_KEY);
  } catch {
    // ignore
  }
}
