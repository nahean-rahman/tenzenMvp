// URL state of the supplier RFQ feed (WF-046 `/supplier/rfqs`, `/supplier/rfqs/saved`; spec 05 §8 filters) and the
// SRFQ-01 query built from it. The page URL uses the API's own parameter names, so a shared link reproduces the feed.
// Pure: no React, no fetch (unit-tested in feed-query.test.ts). The server validates every value again.
import {
  SUPPLIER_RFQ_RESPONSE_STATUSES,
  SUPPLIER_RFQ_SORTS,
  type SUPPLIER_RFQ_VIEWS,
} from "@tenzen/shared";

export type FeedView = (typeof SUPPLIER_RFQ_VIEWS)[number];
export type FeedSort = (typeof SUPPLIER_RFQ_SORTS)[number];
export type ResponseStatus = (typeof SUPPLIER_RFQ_RESPONSE_STATUSES)[number];
/** `feed` = `/supplier/rfqs` (open RFQs), `saved` = `/supplier/rfqs/saved` (SRFQ-01 `saved=true`). */
export type FeedMode = "feed" | "saved";

export const FEED_PATH = "/supplier/rfqs";
export const SAVED_PATH = "/supplier/rfqs/saved";
export const PAGE_SIZE = 20;

export interface FeedFilters {
  /** Matching / All (05 §8 toggle). The server applies it to the plain feed only (T3-13), so saved ignores it. */
  view: FeedView;
  /** Category slug (subtree). */
  category: string | null;
  destinationCountry: string | null;
  buyerCountry: string | null;
  quantityMin: number | null;
  quantityMax: number | null;
  /** `YYYY-MM-DD`, whole UTC day, inclusive (T3-13). */
  deadlineBefore: string | null;
  /** `YYYY-MM-DD`, whole UTC day, inclusive (T3-13). */
  postedAfter: string | null;
  certifications: string[];
  responseStatus: ResponseStatus[];
  q: string;
  sort: FeedSort;
  /** "Hidden" list (SRFQ-01 `dismissed=true`): only while FF_RFQ_FEED_RULES is on. */
  hidden: boolean;
}

export const DEFAULT_FILTERS: FeedFilters = {
  view: "matching",
  category: null,
  destinationCountry: null,
  buyerCountry: null,
  quantityMin: null,
  quantityMax: null,
  deadlineBefore: null,
  postedAfter: null,
  certifications: [],
  responseStatus: [],
  q: "",
  sort: "posted_desc",
  hidden: false,
};

type Params = Pick<URLSearchParams, "get" | "getAll">;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const COUNTRY = /^[A-Z]{2}$/;
const SLUG = /^[a-z0-9-]{1,120}$/;

function day(v: string | null): string | null {
  if (!v || !ISO_DAY.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

function qty(v: string | null): number | null {
  if (!v || !/^\d{1,10}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= 1_000_000_000 ? n : null;
}

const country = (v: string | null) => (v && COUNTRY.test(v) ? v : null);

/** The feed state from a page query string; unknown or malformed values are dropped. */
export function parseFeedFilters(sp: Params, opts: { hiddenAllowed: boolean }): FeedFilters {
  const view = sp.get("view");
  const sort = sp.get("sort");
  const category = sp.get("category");
  const statuses = sp
    .getAll("responseStatus")
    .filter((s): s is ResponseStatus =>
      (SUPPLIER_RFQ_RESPONSE_STATUSES as readonly string[]).includes(s),
    );
  const certs = sp
    .getAll("certifications")
    .map((c) => c.trim())
    .filter((c) => c.length >= 1 && c.length <= 80);
  return {
    view: view === "all" ? "all" : "matching",
    category: category && SLUG.test(category) ? category : null,
    destinationCountry: country(sp.get("destinationCountry")),
    buyerCountry: country(sp.get("buyerCountry")),
    quantityMin: qty(sp.get("quantityMin")),
    quantityMax: qty(sp.get("quantityMax")),
    deadlineBefore: day(sp.get("deadlineBefore")),
    postedAfter: day(sp.get("postedAfter")),
    certifications: [...new Set(certs)].slice(0, 20),
    responseStatus: [...new Set(statuses)],
    q: (sp.get("q") ?? "").trim().slice(0, 200),
    sort:
      sort && (SUPPLIER_RFQ_SORTS as readonly string[]).includes(sort)
        ? (sort as FeedSort)
        : "posted_desc",
    hidden: opts.hiddenAllowed && sp.get("hidden") === "1",
  };
}

/** The filter parameters shared by the page URL and the API query (defaults omitted). */
function filterParams(f: FeedFilters): URLSearchParams {
  const sp = new URLSearchParams();
  if (f.category) sp.set("category", f.category);
  if (f.destinationCountry) sp.set("destinationCountry", f.destinationCountry);
  if (f.buyerCountry) sp.set("buyerCountry", f.buyerCountry);
  if (f.quantityMin !== null) sp.set("quantityMin", String(f.quantityMin));
  if (f.quantityMax !== null) sp.set("quantityMax", String(f.quantityMax));
  if (f.deadlineBefore) sp.set("deadlineBefore", f.deadlineBefore);
  if (f.postedAfter) sp.set("postedAfter", f.postedAfter);
  for (const c of f.certifications) sp.append("certifications", c);
  for (const s of f.responseStatus) sp.append("responseStatus", s);
  if (f.q) sp.set("q", f.q);
  if (f.sort !== "posted_desc") sp.set("sort", f.sort);
  return sp;
}

/** The page URL for a feed state (shareable; defaults omitted). */
export function feedHref(mode: FeedMode, f: FeedFilters): string {
  const sp = filterParams(f);
  if (mode === "feed") {
    if (f.hidden) sp.set("hidden", "1");
    else if (f.view !== "matching") sp.set("view", f.view);
  }
  const qs = sp.toString();
  const path = mode === "saved" ? SAVED_PATH : FEED_PATH;
  return qs ? `${path}?${qs}` : path;
}

/** The SRFQ-01 query string. `view` only for the plain feed (T3-13: the server ignores it with saved / dismissed). */
export function feedApiQuery(
  mode: FeedMode,
  f: FeedFilters,
  cursor: string | null,
  limit = PAGE_SIZE,
): string {
  const sp = filterParams(f);
  if (mode === "saved") sp.set("saved", "true");
  else if (f.hidden) sp.set("dismissed", "true");
  else sp.set("view", f.view);
  if (cursor) sp.set("cursor", cursor);
  sp.set("limit", String(limit));
  return sp.toString();
}

/** Number of narrowing filters (Matching / All, sort and Hidden are not counted). */
export function activeFilterCount(f: FeedFilters): number {
  return (
    (f.category ? 1 : 0) +
    (f.destinationCountry ? 1 : 0) +
    (f.buyerCountry ? 1 : 0) +
    (f.quantityMin !== null || f.quantityMax !== null ? 1 : 0) +
    (f.deadlineBefore ? 1 : 0) +
    (f.postedAfter ? 1 : 0) +
    f.certifications.length +
    f.responseStatus.length +
    (f.q ? 1 : 0)
  );
}

/** The state without any narrowing filter (keeps the mode's view, sort and Hidden). */
export const clearFilters = (f: FeedFilters): FeedFilters => ({
  ...DEFAULT_FILTERS,
  view: f.view,
  sort: f.sort,
  hidden: f.hidden,
});
