/** Recent searches live in localStorage only (WF-113): never sent to the server, never shared between browsers. */
export const RECENT_KEY = "tz.recentSearches";
export const RECENT_MAX = 8;

export type SearchScope = "products" | "suppliers";

export function parseRecent(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v
      .filter((x): x is string => typeof x === "string" && x.trim() !== "")
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

/** Newest first, case-insensitive de-duplication, capped at RECENT_MAX. */
export function addRecent(list: string[], query: string): string[] {
  const q = query.trim().replace(/\s+/g, " ");
  if (!q) return list;
  const rest = list.filter((x) => x.toLowerCase() !== q.toLowerCase());
  return [q, ...rest].slice(0, RECENT_MAX);
}

export function loadRecent(): string[] {
  try {
    return parseRecent(window.localStorage.getItem(RECENT_KEY));
  } catch {
    return [];
  }
}

export function saveRecent(list: string[]): void {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable (private mode): recents are a convenience only */
  }
}

export function searchHref(action: string, q: string, type?: SearchScope): string {
  const p = new URLSearchParams({ q: q.trim() });
  if (type) p.set("type", type);
  return `${action}?${p.toString()}`;
}

/** WF-113 (review UX-11): a category suggestion must lead to results, so categories with no public product are dropped. */
export function categoriesWithProducts<T extends { productCount: number }>(
  cats: readonly T[],
): T[] {
  return cats.filter((c) => c.productCount > 0);
}
