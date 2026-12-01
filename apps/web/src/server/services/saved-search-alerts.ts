// CRON-09 saved-search alerts (WF-013, D-10; BR-DISC-17 proposed, B-62; the route answers 404 while FF_SAVED_SEARCHES
// is off). Pure function of the clock it is given (`at`), so tests drive it with any date; the route passes now() (or
// the `now` query parameter in development/test only).
// For each non-deleted saved search with alerts on, `kind = search` and a product query, whose owner is an active user
// still holding `account.saved.manage` (a buyer membership):
//   - count public products (BR-DISC-05) matching the stored query with `publishedAt` in (lastRunAt, at] (or after the
//     search's creation on the first run). Matching is CATL-02 itself (the shared `searchProducts` service, newest
//     first), so an alert counts exactly what "Run" will show;
//   - add the count to `newMatchCount`, set `lastRunAt = at`;
//   - when the count is above 0: one in-app notification `saved_search.new_matches` plus email when the user's
//     `saved_search.alert` switches allow (BR-NOT-17; sandboxed on staging, BR-NOT-18), and one audit row
//     `saved_search.alerted` (actor kind system).
// Idempotent: the update is conditional on the lastRunAt it read, and a re-run for the same window finds nothing new.
// Bounded (security review M2 L-6): one run handles at most ALERT_RUN_MAX_SEARCHES searches and stops starting new ones
// after ALERT_RUN_TIME_BUDGET_MS; due searches are taken least recently run first, so the ones left over keep their
// old lastRunAt and are first in line on the next run (their window then simply covers more days). Each search reads
// at most ALERT_MAX_PAGES pages of CATL-02, so the count is capped at ALERT_MAX_PAGES × 48 per run.
import { catalogProductsQuerySchema } from "@tenzen/shared";
import { SYSTEM_ACTOR, audit } from "../audit";
import { db } from "../db";
import { ApiError } from "../http/errors";
import { dispatchNotification, flushNotificationEmails, type PendingNotificationEmail } from "../notify/registry";
import { catalogDeps } from "./catalog/deps";
import { searchProducts, type ProductSearchDeps } from "./catalog/product-search";
import type { CronResult } from "./document-expiry";
import { asQueryParams, storedQueryOf } from "./saved-searches";

export const SAVED_SEARCH_ALERTS_JOB = "saved-search-alerts";
const PAGE_SIZE = 48;
/** CATL-02 pages read per saved search per run (security review M2 L-6; was 100). */
export const ALERT_MAX_PAGES = 5;
/**
 * The most new matches one run counts per saved search (ALERT_MAX_PAGES × 48 = 240; reviewer R-8). A run that reaches
 * it may have missed more, so the notification says "240+" and the audit row carries `capped: true`.
 */
export const ALERT_MAX_MATCHES_PER_RUN = ALERT_MAX_PAGES * PAGE_SIZE;
/** Saved searches handled per run; the rest wait for the next run (least recently run first). */
export const ALERT_RUN_MAX_SEARCHES = 200;
/** No new search is started after this much wall time in one run (the serverless function limit is higher). */
export const ALERT_RUN_TIME_BUDGET_MS = 45_000;
const MAX_AFFECTED_IDS = 500;

export interface AlertRunBudget {
  maxSearches?: number;
  timeBudgetMs?: number;
  /** Wall clock for the time budget (tests inject one); the job clock `at` stays the alert window's end. */
  elapsedClock?: () => number;
}

/**
 * Public products matching `params` (CATL-02 parameters) first published in (since, until]. Walks CATL-02 newest first
 * and stops at the first product published at or before `since`. A stored query that no longer validates (e.g. its
 * category was hidden since) matches nothing.
 */
export async function countNewMatches(
  params: Record<string, string | string[]>,
  since: Date,
  until: Date,
  depsFor: (currency: string | undefined) => Promise<ProductSearchDeps>,
): Promise<number> {
  const parsed = catalogProductsQuerySchema.safeParse(params);
  if (!parsed.success) return 0;
  const deps = await depsFor(parsed.data.currency);
  let count = 0;
  for (let page = 1; page <= ALERT_MAX_PAGES; page++) {
    let result: { items?: unknown };
    try {
      result = await searchProducts({ ...parsed.data, sort: "newest", facets: false, page, pageSize: PAGE_SIZE }, deps);
    } catch (err) {
      if (err instanceof ApiError && err.code === "VALIDATION_FAILED") return 0;
      throw err;
    }
    const items = (result.items ?? []) as { publishedAt: string | null }[];
    for (const it of items) {
      if (!it.publishedAt) continue;
      const t = new Date(it.publishedAt).getTime();
      if (t <= since.getTime()) return count;
      if (t <= until.getTime()) count++;
    }
    if (items.length < PAGE_SIZE) return count;
  }
  return count;
}

export async function runSavedSearchAlerts(at: Date, budget: AlertRunBudget = {}): Promise<CronResult> {
  const maxSearches = budget.maxSearches ?? ALERT_RUN_MAX_SEARCHES;
  const timeBudgetMs = budget.timeBudgetMs ?? ALERT_RUN_TIME_BUDGET_MS;
  const elapsedClock = budget.elapsedClock ?? (() => performance.now());
  const startedAt = elapsedClock();
  // Due searches only (their window ends before `at`), least recently run first, at most one run's worth.
  const candidates = await db().savedSearch.findMany({
    where: {
      deletedAt: null,
      alertsEnabled: true,
      kind: "search",
      user: { status: "active", memberships: { some: { companyKind: "buyer" } } },
      // Product searches only: a supplier search is never run, so it must not hold a place in the queue.
      query: { path: ["type"], equals: "products" },
      OR: [{ lastRunAt: null, createdAt: { lt: at } }, { lastRunAt: { lt: at } }],
    },
    include: { user: { select: { id: true, email: true } } },
    orderBy: [{ lastRunAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }, { id: "asc" }],
    take: maxSearches,
  });

  const depsCache = new Map<string, Promise<ProductSearchDeps>>();
  const depsFor = (currency: string | undefined) => {
    const key = currency ?? "";
    if (!depsCache.has(key)) depsCache.set(key, catalogDeps(currency));
    return depsCache.get(key)!;
  };

  const affected: string[] = [];
  const emails: PendingNotificationEmail[] = [];
  let processed = 0;
  for (const s of candidates) {
    if (elapsedClock() - startedAt >= timeBudgetMs) break; // the rest stay due for the next run
    processed++;
    const query = storedQueryOf(s.query);
    if (query.type !== "products") continue;
    const since = s.lastRunAt ?? s.createdAt;
    if (since.getTime() >= at.getTime()) continue; // this window already ran (or the clock is behind it)
    const found = await countNewMatches(asQueryParams(query), since, at, depsFor);

    const sent = await db().$transaction(async (tx) => {
      const r = await tx.savedSearch.updateMany({
        where: { id: s.id, lastRunAt: s.lastRunAt, deletedAt: null, alertsEnabled: true },
        data: { lastRunAt: at, ...(found > 0 ? { newMatchCount: { increment: found } } : {}) },
      });
      if (r.count !== 1 || found === 0) return null; // another run took it, or nothing new
      const total = s.newMatchCount + found;
      const capped = found >= ALERT_MAX_MATCHES_PER_RUN;
      await audit(tx, {
        actor: SYSTEM_ACTOR,
        action: "saved_search.alerted",
        entityType: "SavedSearch",
        entityId: s.id,
        before: { newMatchCount: s.newMatchCount, lastRunAt: s.lastRunAt?.toISOString() ?? null },
        after: { newMatchCount: total, lastRunAt: at.toISOString(), newMatches: found, capped },
        metadata: { job: SAVED_SEARCH_ALERTS_JOB, userId: s.userId },
      });
      return dispatchNotification(
        tx,
        "saved_search.new_matches",
        [{ userId: s.user.id, email: s.user.email }],
        { savedSearchId: s.id, searchName: s.name, newMatches: found, capped },
        { savedSearchId: s.id, newMatches: found, capped },
      );
    });
    if (sent) {
      emails.push(...sent);
      affected.push(s.id);
    }
  }
  await flushNotificationEmails(emails);
  return {
    job: SAVED_SEARCH_ALERTS_JOB,
    ranAt: at.toISOString(),
    processed,
    affected: affected.length,
    affectedIds: affected.slice(0, MAX_AFFECTED_IDS),
  };
}
