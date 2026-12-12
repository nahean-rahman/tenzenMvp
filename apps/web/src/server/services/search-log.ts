// B-60 / BR-DISC-09 (approved D-31, FF_DISCOVERY_PERSONALIZATION): the search log behind the WF-001 popular-search
// chips. "Chips = the most frequent searches of the last 30 days (no user data kept)":
//   * one `search_logs` row per search a visitor runs: CATL-02 / CATL-05 (API and the server-rendered /search page),
//     first page only, with words. Paging, re-sorting and filter clicks on later pages are not new searches.
//   * the row holds the normalised words (ADR-006 §3 parse: lower-cased, trimmed, ≤ 100 characters), the scope, the
//     result count and the time. Never a user, company, session, IP or user-agent.
//   * chips = the POPULAR_SEARCH_LIMIT most frequent product searches of the last 30 days that found something
//     (a chip that leads to an empty page is no help), ties alphabetical.
// The write never fails the search: a logging error is swallowed.
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { normaliseQuery } from "./search/query";

export const POPULAR_SEARCH_WINDOW_DAYS = 30;
/** WF-001 shows four chips under the hero search box. */
export const POPULAR_SEARCH_LIMIT = 4;

export type SearchScope = "products" | "suppliers";

/** The stored form of a query: the ADR-006 §3 normalisation (no synonym expansion), or null when nothing is left. */
export function normaliseSearch(q: string | undefined | null): string | null {
  if (!q) return null;
  const text = normaliseQuery(q).q;
  return text ? text.slice(0, 100) : null;
}

/**
 * Records one search when FF_DISCOVERY_PERSONALIZATION is on, the query has words and it is the first page. Returns
 * whether a row was written (tests).
 */
export async function recordSearch(input: { q?: string | null; page?: number | null; scope: SearchScope; total: number }): Promise<boolean> {
  try {
    if ((input.page ?? 1) !== 1) return false;
    const query = normaliseSearch(input.q);
    if (!query) return false;
    if (!(await getFlags()).FF_DISCOVERY_PERSONALIZATION) return false;
    await db().searchLog.create({
      data: { query, scope: input.scope, resultCount: Math.max(0, Math.trunc(input.total)), createdAt: now() },
    });
    return true;
  } catch {
    return false;
  }
}

/** WF-001 chips: the most frequent product searches with results in the last 30 days (empty while the flag is off). */
export async function popularSearches(flags: { FF_DISCOVERY_PERSONALIZATION: boolean }, limit = POPULAR_SEARCH_LIMIT): Promise<string[]> {
  if (!flags.FF_DISCOVERY_PERSONALIZATION) return [];
  const since = new Date(now().getTime() - POPULAR_SEARCH_WINDOW_DAYS * 86_400_000);
  const rows = await db().$queryRaw<{ query: string }[]>`
    SELECT query FROM search_logs
    WHERE created_at >= ${since} AND created_at <= ${now()} AND scope = 'products' AND result_count > 0
    GROUP BY query
    ORDER BY count(*) DESC, query ASC
    LIMIT ${limit}`;
  return rows.map((r) => r.query);
}
