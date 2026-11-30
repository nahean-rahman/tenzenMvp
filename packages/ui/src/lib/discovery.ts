/**
 * Pure helpers for the public discovery components (T2-07, T2-08). No React, no network: these format values the
 * API already computed (prices arrive converted to the display currency by FX-01, BR-DISC-01) and build URLs.
 */
import { formatMoney, type Currency } from "@tenzen/shared";

/* ------------------------------------------------------------------ Numbers */
/** `1000` → `1,000` (en grouping, no locale dependency). */
export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return "–";
  const sign = n < 0 ? "-" : "";
  const [whole, frac] = Math.abs(n).toString().split(".");
  return `${sign}${(whole ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${frac ? `.${frac}` : ""}`;
}

/** A unit as the API sends it: singular and plural display labels (e.g. Piece / Pieces, Yard / Yards). */
export interface UnitLabel {
  one: string;
  other: string;
}

export const unitFor = (n: number, unit: UnitLabel | string): string =>
  typeof unit === "string" ? unit : n === 1 ? unit.one : unit.other;

/** `formatQuantity(1000, {one:"Piece", other:"Pieces"})` → `1,000 Pieces`. */
export function formatQuantity(n: number, unit: UnitLabel | string): string {
  return `${formatCount(n)} ${unitFor(n, unit)}`;
}

/* -------------------------------------------------------------------- Price */
/** A public price range already in the display currency (minor units). `approx` = converted with an FX display rate. */
export interface PriceRange {
  minMinor: number | bigint;
  maxMinor: number | bigint;
  currency: Currency;
  /** Singular unit the price is per, e.g. "Piece". */
  unit?: string;
  /** True when the server converted the stored price into the viewer's currency (BR-DISC-01, FX-01). */
  approx?: boolean;
}

/** `$1.20 – $1.65` (or `$1.20` when min = max). The unit suffix is separate so layouts can style it. */
export function formatPriceRange(
  p: Pick<PriceRange, "minMinor" | "maxMinor" | "currency">,
): string {
  const lo = BigInt(p.minMinor);
  const hi = BigInt(p.maxMinor);
  const [a, b] = lo <= hi ? [lo, hi] : [hi, lo];
  const min = formatMoney({ amountMinor: a, currency: p.currency });
  if (a === b) return min;
  return `${min} – ${formatMoney({ amountMinor: b, currency: p.currency })}`;
}

/** Full text for screen readers and titles: `About $1.20 to $1.65 per Piece`. */
export function priceRangeSpoken(p: PriceRange): string {
  const lo = BigInt(p.minMinor);
  const hi = BigInt(p.maxMinor);
  const [a, b] = lo <= hi ? [lo, hi] : [hi, lo];
  const fmt = (v: bigint) => formatMoney({ amountMinor: v, currency: p.currency });
  const core = a === b ? fmt(a) : `${fmt(a)} to ${fmt(b)}`;
  return `${p.approx ? "About " : ""}${core}${p.unit ? ` per ${p.unit}` : ""}`;
}

/* ---------------------------------------------------------------- Lead time */
/** `25–30 days`, `30 days`, `Up to 15 days`. */
export function formatLeadTime(minDays?: number | null, maxDays?: number | null): string {
  const lo = minDays ?? null;
  const hi = maxDays ?? null;
  if (lo == null && hi == null) return "–";
  if (lo == null) return `Up to ${hi} ${hi === 1 ? "day" : "days"}`;
  if (hi == null || hi === lo) return `${lo} ${lo === 1 ? "day" : "days"}`;
  return `${Math.min(lo, hi)}–${Math.max(lo, hi)} days`;
}

/* -------------------------------------------------------------------- Tiers */
export interface PriceTier {
  minQty: number;
  /** Inclusive upper bound; null = open ended (`10,000+`). */
  maxQty?: number | null;
  unitPriceMinor: number | bigint;
}

/** `1,000 – 4,999 Pieces`, `10,000+ Pieces`. */
export function tierQuantityLabel(t: PriceTier, unit: UnitLabel | string): string {
  const plural = unitFor(2, unit);
  if (t.maxQty == null) return `${formatCount(t.minQty)}+ ${plural}`;
  if (t.maxQty === t.minQty) return formatQuantity(t.minQty, unit);
  return `${formatCount(t.minQty)} – ${formatCount(t.maxQty)} ${plural}`;
}

/** Index of the tier that prices `qty`, or -1 (below the first tier / no quantity). Tiers may arrive unsorted. */
export function activeTierIndex(
  tiers: readonly PriceTier[],
  qty: number | null | undefined,
): number {
  if (qty == null || !Number.isFinite(qty) || qty <= 0) return -1;
  let best = -1;
  tiers.forEach((t, i) => {
    const inRange = qty >= t.minQty && (t.maxQty == null || qty <= t.maxQty);
    if (inRange && (best === -1 || t.minQty > tiers[best]!.minQty)) best = i;
  });
  return best;
}

/* ------------------------------------------------------------ Pagination URL */
/**
 * Href for page N of a public listing (ADR-007: `?page=N` links are crawlable; page 1 is the bare path so it matches
 * the canonical). Other query parameters keep their order; `page` is always last.
 */
export function pageHref(
  path: string,
  params: URLSearchParams | Record<string, string | readonly string[] | undefined> | string,
  page: number,
): string {
  const src =
    typeof params === "string" || params instanceof URLSearchParams
      ? new URLSearchParams(params)
      : toSearchParams(params);
  src.delete("page");
  if (page > 1) src.set("page", String(Math.floor(page)));
  const qs = src.toString();
  return qs ? `${path}?${qs}` : path;
}

function toSearchParams(
  rec: Record<string, string | readonly string[] | undefined>,
): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(rec)) {
    if (v == null || v === "") continue;
    if (typeof v === "string") sp.append(k, v);
    else for (const item of v) if (item !== "") sp.append(k, item);
  }
  return sp;
}

/** `Showing 25–48 of 312` numbers (1-based, clamped). `null` when there are no results. */
export function resultRange(
  page: number,
  pageSize: number,
  total: number,
): { from: number; to: number; total: number } | null {
  if (total <= 0 || pageSize <= 0) return null;
  const from = (Math.max(1, page) - 1) * pageSize + 1;
  if (from > total) return null;
  return { from, to: Math.min(total, from + pageSize - 1), total };
}

/* ------------------------------------------------------------------ Filters */
/** A numeric range typed by the user (MOQ, price in major units). Empty strings mean "no bound". */
export interface RangeDraft {
  min: string;
  max: string;
}

export type RangeParse =
  { ok: true; min: number | null; max: number | null } | { ok: false; error: string };

/** Parses and validates a min/max pair: non-negative numbers, at most `decimals` places, min ≤ max. */
export function parseRange(draft: RangeDraft, decimals = 0, label = "value"): RangeParse {
  const re = decimals > 0 ? new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`) : /^\d+$/;
  const read = (s: string): number | null | "bad" => {
    const t = s.trim().replace(/,/g, "");
    if (t === "") return null;
    return re.test(t) ? Number(t) : "bad";
  };
  const min = read(draft.min);
  const max = read(draft.max);
  const what = decimals > 0 ? "a number with up to " + decimals + " decimals" : "a whole number";
  if (min === "bad") return { ok: false, error: `Minimum ${label} must be ${what}.` };
  if (max === "bad") return { ok: false, error: `Maximum ${label} must be ${what}.` };
  if (min != null && max != null && min > max)
    return { ok: false, error: `Minimum ${label} can't be more than the maximum.` };
  return { ok: true, min, max };
}

/** Facet option with its server count (ADR-006 disjunctive counts). */
export interface FacetOptionCount {
  value: string;
  count?: number;
}

/**
 * Options to show for a long facet: all selected ones first-class, then the top options until `limit`. Selected
 * options are never hidden behind "Show more", so the active state is always visible.
 */
export function visibleFacetOptions<T extends FacetOptionCount>(
  options: readonly T[],
  selected: readonly string[],
  limit: number,
  expanded: boolean,
): { shown: T[]; hidden: number } {
  if (expanded || options.length <= limit) return { shown: [...options], hidden: 0 };
  const sel = new Set(selected);
  const head = options.slice(0, limit);
  const extraSelected = options.slice(limit).filter((o) => sel.has(o.value));
  const shown = [...head, ...extraSelected];
  return { shown, hidden: options.length - shown.length };
}

/* ---------------------------------------------------------------- Suggestions */
/** Splits `label` into parts where the first case-insensitive match of `query` is flagged (for <mark>-free bolding). */
export function highlightParts(label: string, query: string): { text: string; match: boolean }[] {
  const q = query.trim();
  if (!q) return [{ text: label, match: false }];
  const i = label.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return [{ text: label, match: false }];
  const parts = [
    { text: label.slice(0, i), match: false },
    { text: label.slice(i, i + q.length), match: true },
    { text: label.slice(i + q.length), match: false },
  ];
  return parts.filter((p) => p.text !== "");
}

/** Wrapping index step for galleries and roving focus. */
export function wrapIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((index + delta) % length) + length) % length;
}

/* --------------------------------------------------------------- Orange budget */
export type BarActionVariant = "primary" | "secondary" | "outline" | "ghost";

/**
 * Spec 02 §8 orange budget: at most one primary (orange) action per view region. Returns the variants to render:
 * the first primary stays, any later primary is downgraded to `outline` (and reported so dev builds can warn).
 */
export function enforceOrangeBudget<T extends { variant?: BarActionVariant }>(
  actions: readonly T[],
): { variants: BarActionVariant[]; downgraded: number } {
  let seen = false;
  let downgraded = 0;
  const variants = actions.map((a) => {
    const v = a.variant ?? "outline";
    if (v !== "primary") return v;
    if (!seen) {
      seen = true;
      return v;
    }
    downgraded += 1;
    return "outline" as const;
  });
  return { variants, downgraded };
}

/** Metric display: `null`/`undefined` (metric off or no data, FF_SUPPLIER_METRICS) renders as an em dash. */
export const metricText = (v: string | number | null | undefined): string =>
  v == null || v === "" ? "—" : String(v);
