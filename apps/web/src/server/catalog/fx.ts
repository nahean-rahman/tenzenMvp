// FX-01 display rates on the server (D-07, BR-GEN-04, BR-DISC-01). Pure conversion lives in @tenzen/shared `FxTable`
// (exact bigint arithmetic shared with the frontend); this module loads the rates in force and builds the SQL used by
// price filters and price sorts, so stored product prices are never rewritten and the filter bounds stay sargable
// (ADR-006 §6). In-process TTL cache of 60 s (ADR-007 §1).
import { Prisma, type DbOrTx } from "@tenzen/db";
import { CURRENCIES, FxTable, type Currency, type FxRateRow } from "@tenzen/shared";
import { now, nowMs } from "../clock";
import { db } from "../db";

const TTL_MS = 60_000;
let cache: { at: number; table: FxTable } | undefined;

const isCurrency = (c: string): c is Currency => (CURRENCIES as readonly string[]).includes(c);

/** The latest effective rate per stored pair (effective_at <= now), as FX-01 rows (inverse directions derived). */
export async function loadFxTable(client: DbOrTx = db()): Promise<FxTable> {
  if (client === db() && cache && nowMs() - cache.at < TTL_MS) return cache.table;
  const rows = await client.$queryRaw<
    { base: string; quote: string; rate: string; effective_at: Date; source: string }[]
  >`
    SELECT DISTINCT ON (base, quote) base, quote, rate::text AS rate, effective_at, source
    FROM fx_rates WHERE effective_at <= ${now()} ORDER BY base, quote, effective_at DESC`;
  const table = new FxTable(
    rows.flatMap((r): FxRateRow[] => {
      const base = r.base.trim();
      const quote = r.quote.trim();
      if (!isCurrency(base) || !isCurrency(quote)) return [];
      return [
        { base, quote, rate: r.rate, effectiveAt: r.effective_at.toISOString(), source: r.source },
      ];
    }),
  );
  if (client === db()) cache = { at: nowMs(), table };
  return table;
}

/** Drops the cache (tests, and after Finance records a new rate). */
export function resetFxCache(): void {
  cache = undefined;
}

const ALIAS_RE = /^[a-z_][a-z0-9_]{0,30}$/;
function alias(a: string): Prisma.Sql {
  if (!ALIAS_RE.test(a)) throw new Error(`Invalid SQL alias: ${a}`);
  return Prisma.raw(a);
}

/**
 * BR-DISC-01 price filter on products alias `p`: the product's price range (lowest to highest unit price, tiers
 * included; a fixed price has max = min) overlaps [min, max] given in minor units of `display`. The bounds are
 * converted into each stored currency with `FxTable.storedBounds`, which is exact for the display rounding, so the
 * SQL agrees with `priceRangeMatches`. Products without a price never match a set filter; a stored currency with no
 * rate to `display` cannot be compared and is excluded. Returns TRUE when neither bound is set.
 */
export function priceFilterSql(
  fx: FxTable,
  filter: { min?: bigint | null; max?: bigint | null },
  display: Currency,
  p = "p",
): Prisma.Sql {
  const min = filter.min ?? null;
  const max = filter.max ?? null;
  if (min === null && max === null) return Prisma.sql`TRUE`;
  const a = alias(p);
  const arms = CURRENCIES.filter((c) => fx.has(c, display)).map((c) => {
    const b = fx.storedBounds({ min, max }, display, c);
    const lo =
      b.min === null
        ? Prisma.empty
        : Prisma.sql` AND COALESCE(${a}.price_max_minor, ${a}.price_min_minor) >= ${b.min}`;
    const hi = b.max === null ? Prisma.empty : Prisma.sql` AND ${a}.price_min_minor <= ${b.max}`;
    return Prisma.sql`(${a}.currency = ${c} AND ${a}.price_min_minor IS NOT NULL${lo}${hi})`;
  });
  return arms.length ? Prisma.sql`(${Prisma.join(arms, " OR ")})` : Prisma.sql`FALSE`;
}

/**
 * The product's lowest unit price converted to `display` minor units (NULL without a price or without a rate), for
 * `price_asc` / `price_desc` sorts (use with NULLS LAST). Rounds half away from zero like `FxTable.convert`.
 */
export function convertedMinPriceSql(fx: FxTable, display: Currency, p = "p"): Prisma.Sql {
  return convertedColumnSql(fx, display, p, Prisma.sql`${alias(p)}.price_min_minor`);
}

/**
 * The product's highest unit price (a fixed price has max = min) converted to `display` minor units, for the CATL-02
 * `priceRange` facet. Same rounding as `convertedMinPriceSql`.
 */
export function convertedMaxPriceSql(fx: FxTable, display: Currency, p = "p"): Prisma.Sql {
  const a = alias(p);
  return convertedColumnSql(fx, display, p, Prisma.sql`COALESCE(${a}.price_max_minor, ${a}.price_min_minor)`);
}

function convertedColumnSql(fx: FxTable, display: Currency, p: string, column: Prisma.Sql): Prisma.Sql {
  const a = alias(p);
  const arms = CURRENCIES.filter((c) => c !== display && fx.has(c, display)).map((c) => {
    const { num, den } = fx.exactRatio(c, display);
    const n = num.toString();
    const d = den.toString();
    return Prisma.sql` WHEN ${a}.currency = ${c} THEN FLOOR((2 * (${column})::numeric * ${n}::numeric + ${d}::numeric) / (2 * ${d}::numeric))::bigint`;
  });
  const more = arms.length ? Prisma.join(arms, "") : Prisma.empty;
  return Prisma.sql`(CASE WHEN ${a}.currency = ${display} THEN ${column}${more} ELSE NULL END)`;
}
