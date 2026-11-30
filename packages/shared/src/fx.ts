// Display-currency conversion (D-07, BR-GEN-04, BR-DISC-01, FX-01). Rates are display and reporting rates only:
// stored product prices are never rewritten. All arithmetic is exact (bigint rationals, no floats); results are
// rounded half away from zero to whole minor units. Shared by the server (filters, sorts, DisplayPrice) and the
// frontend (currency selector, price display) so both round the same way.
import type { Currency } from "./money";

/** One FX-01 row: `1 base = rate quote` (decimal string, e.g. "122.50000000"). */
export interface FxRateRow {
  base: Currency;
  quote: Currency;
  rate: string;
  effectiveAt: string;
  source: string;
}

/** A positive rational `num / den`. */
export interface Ratio {
  num: bigint;
  den: bigint;
}

const RATE_RE = /^(\d{1,12})(?:\.(\d{1,12}))?$/;

function parseRate(rate: string): Ratio {
  const m = RATE_RE.exec(rate.trim());
  if (!m) throw new RangeError(`Invalid FX rate: ${rate}`);
  const frac = m[2] ?? "";
  const num = BigInt(m[1]! + frac);
  if (num === 0n) throw new RangeError("FX rate must be positive");
  return { num, den: 10n ** BigInt(frac.length) };
}

/** Exact decimal string of a ratio with `places` decimals (half away from zero). */
function ratioToDecimal({ num, den }: Ratio, places = 8): string {
  const scale = 10n ** BigInt(places);
  const scaled = divRound(num * scale, den);
  const whole = scaled / scale;
  const frac = (scaled % scale).toString().padStart(places, "0");
  return `${whole}.${frac}`;
}

/** Integer division of non-negative-denominator values, rounded half away from zero. */
function divRound(n: bigint, d: bigint): bigint {
  const neg = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  const q = (2n * a + b) / (2n * b);
  return neg ? -q : q;
}

/** ceil(n / d) for d > 0. */
function divCeil(n: bigint, d: bigint): bigint {
  const q = n / d;
  return n % d !== 0n && n > 0n ? q + 1n : q;
}

/**
 * The display rates in force, one per direction. Built from the latest effective row per stored pair. When only one
 * direction is stored (the seed stores USD→BDT), the other is its exact inverse, as FX-01 reports it.
 */
export class FxTable {
  private readonly ratios = new Map<string, { ratio: Ratio; row: FxRateRow }>();

  constructor(rows: readonly FxRateRow[]) {
    const latest = new Map<string, FxRateRow>();
    for (const r of rows) {
      if (r.base === r.quote) continue;
      const key = `${r.base}:${r.quote}`;
      const prev = latest.get(key);
      if (!prev || Date.parse(r.effectiveAt) > Date.parse(prev.effectiveAt)) latest.set(key, r);
    }
    for (const [key, row] of latest) this.ratios.set(key, { ratio: parseRate(row.rate), row });
    for (const [, { ratio, row }] of [...this.ratios]) {
      const inverseKey = `${row.quote}:${row.base}`;
      if (this.ratios.has(inverseKey)) continue;
      const inv: Ratio = { num: ratio.den, den: ratio.num };
      this.ratios.set(inverseKey, {
        ratio: inv,
        row: {
          base: row.quote,
          quote: row.base,
          rate: ratioToDecimal(inv),
          effectiveAt: row.effectiveAt,
          source: row.source,
        },
      });
    }
  }

  /** FX-01 items: one row per direction, sorted by base then quote. */
  list(): FxRateRow[] {
    return [...this.ratios.values()]
      .map((v) => v.row)
      .sort((a, b) => (a.base + a.quote).localeCompare(b.base + b.quote));
  }

  /** The row used to convert `from` → `to`, or null when no rate exists (same currency also returns null). */
  rate(from: Currency, to: Currency): FxRateRow | null {
    return this.ratios.get(`${from}:${to}`)?.row ?? null;
  }

  has(from: Currency, to: Currency): boolean {
    return from === to || this.ratios.has(`${from}:${to}`);
  }

  /** The exact conversion ratio `from` → `to` (the inverse of a stored rate is exact, not the 8-decimal string). */
  exactRatio(from: Currency, to: Currency): Ratio {
    if (from === to) return { num: 1n, den: 1n };
    const r = this.ratios.get(`${from}:${to}`);
    if (!r) throw new FxRateMissingError(from, to);
    return r.ratio;
  }

  /**
   * Converts minor units `from` → `to` (both currencies use 2 minor digits, money.ts), rounded half away from zero.
   * Throws FxRateMissingError when no rate is stored for the pair.
   */
  convert(amountMinor: bigint, from: Currency, to: Currency): bigint {
    if (from === to) return amountMinor;
    const { num, den } = this.exactRatio(from, to);
    return divRound(amountMinor * num, den);
  }

  /**
   * BR-DISC-01 price filter: converts display-currency bounds into bounds on the STORED amount in `stored`, so SQL
   * compares the raw `price_*_minor` columns (sargable). Exact for the rounding of `convert`:
   *   convert(x) >= min  ⇔  x >= minStored        convert(x) <= max  ⇔  x <= maxStored
   * for every non-negative integer x. A null bound stays null (open).
   */
  storedBounds(
    bounds: { min?: bigint | null; max?: bigint | null },
    display: Currency,
    stored: Currency,
  ): { min: bigint | null; max: bigint | null } {
    const min = bounds.min ?? null;
    const max = bounds.max ?? null;
    if (display === stored) return { min, max };
    // convert(x) = round(x·r) with r = num/den, x ≥ 0.
    //   round(x·r) ≥ m  ⇔  x·r ≥ m − ½  ⇔  x ≥ (2m − 1)·den / (2·num)
    //   round(x·r) ≤ M  ⇔  x·r < M + ½  ⇔  x < (2M + 1)·den / (2·num)
    const { num, den } = this.exactRatio(stored, display);
    const lo = min === null ? null : min <= 0n ? 0n : divCeil((2n * min - 1n) * den, 2n * num);
    const hi = max === null ? null : divCeil((2n * max + 1n) * den, 2n * num) - 1n;
    return { min: lo, max: hi };
  }

  /** components/schemas/DisplayPrice for a stored price range. */
  displayPrice(
    p: { currency: Currency; minMinor: bigint | null; maxMinor: bigint | null },
    display: Currency,
  ): DisplayPrice {
    const same = p.currency === display;
    const rate = same ? null : this.rate(p.currency, display);
    if (!same && !rate) {
      // No rate stored: show the stored currency rather than a wrong number.
      return {
        currency: p.currency,
        min: p.minMinor === null ? null : { amountMinor: p.minMinor, currency: p.currency },
        max: p.maxMinor === null ? null : { amountMinor: p.maxMinor, currency: p.currency },
        converted: false,
        fxRate: null,
        fxEffectiveAt: null,
      };
    }
    const conv = (v: bigint | null) =>
      v === null ? null : { amountMinor: this.convert(v, p.currency, display), currency: display };
    return {
      currency: display,
      min: conv(p.minMinor),
      max: conv(p.maxMinor),
      converted: !same,
      fxRate: rate?.rate ?? null,
      fxEffectiveAt: rate?.effectiveAt ?? null,
    };
  }
}

export interface DisplayPrice {
  currency: Currency;
  min: { amountMinor: bigint; currency: Currency } | null;
  max: { amountMinor: bigint; currency: Currency } | null;
  converted: boolean;
  fxRate: string | null;
  fxEffectiveAt: string | null;
}

export class FxRateMissingError extends Error {
  constructor(
    readonly from: Currency,
    readonly to: Currency,
  ) {
    super(`No FX display rate for ${from}→${to}`);
    this.name = "FxRateMissingError";
  }
}

/**
 * BR-DISC-01: does a stored price range overlap the display-currency filter [min, max]? The in-memory twin of the SQL
 * filter built from `storedBounds` (a fixed price has max = min; a product without a price never matches a set
 * filter). Used by tests and single-row checks.
 */
export function priceRangeMatches(
  fx: FxTable,
  p: { currency: Currency; minMinor: bigint | null; maxMinor: bigint | null },
  filter: { min?: bigint | null; max?: bigint | null },
  display: Currency,
): boolean {
  const fMin = filter.min ?? null;
  const fMax = filter.max ?? null;
  if (fMin === null && fMax === null) return true;
  if (p.minMinor === null) return false;
  const lo = fx.convert(p.minMinor, p.currency, display);
  const hi = fx.convert(p.maxMinor ?? p.minMinor, p.currency, display);
  return (fMin === null || hi >= fMin) && (fMax === null || lo <= fMax);
}
