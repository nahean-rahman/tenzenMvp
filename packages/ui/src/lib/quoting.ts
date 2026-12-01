/**
 * Pure helpers for the M3 quoting components (T3-20). No React, no network. Money is always minor units (bigint)
 * with an ISO currency; nothing here converts between currencies.
 */
import { formatDate, formatMoney, type Currency } from "@tenzen/shared";

/* -------------------------------------------------------------- Money input */
/** Both supported currencies (USD, BDT) use 2 minor digits (packages/shared/src/money.ts). */
const MINOR_DIGITS: Record<Currency, number> = { USD: 2, BDT: 2 };

export type MoneyParseResult = { ok: true; minor: bigint | null } | { ok: false; error: string };

/**
 * Parses what a person typed into a money field into minor units. Accepts `1234`, `1,234.5`, `1234.50`, an optional
 * leading currency symbol/code and surrounding spaces. Empty input is `{ ok: true, minor: null }`. Negative amounts,
 * more decimals than the currency has, and anything else are errors with plain, non-blaming text.
 */
export function parseMoneyInput(text: string, currency: Currency): MoneyParseResult {
  const digits = MINOR_DIGITS[currency];
  const s = text
    .trim()
    .replace(/^(\$|USD|BDT|৳)\s*/i, "")
    .replace(/\s+/g, "");
  if (s === "") return { ok: true, minor: null };
  if (s.startsWith("-")) return { ok: false, error: "Enter an amount of zero or more." };
  // Grouping commas only between digit groups of three (1,234,567.89) or none at all.
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d*))?$/.exec(s);
  if (!m) return { ok: false, error: "Enter an amount using numbers only, for example 1,250.00." };
  const frac = m[2] ?? "";
  if (frac.length > digits)
    return { ok: false, error: `Use at most ${digits} decimal places, for example 1.25.` };
  const whole = BigInt((m[1] as string).replace(/,/g, ""));
  const minor = whole * 10n ** BigInt(digits) + BigInt(frac.padEnd(digits, "0") || "0");
  if (minor > BigInt(Number.MAX_SAFE_INTEGER))
    return { ok: false, error: "This amount is too large." };
  return { ok: true, minor };
}

/** Minor units → the editable text shown in a money field after blur: `1,234.50` (no symbol; the field shows the currency). */
export function formatMoneyInput(
  minor: bigint | number | null | undefined,
  currency: Currency,
): string {
  if (minor === null || minor === undefined) return "";
  return formatMoney({ amountMinor: minor, currency }).replace(/^-?(\$|[A-Z]{3} )/, (p) =>
    p.startsWith("-") ? "-" : "",
  );
}

/** Parses a whole-number quantity (`20,000` → 20000). Empty → null; anything else → error. */
export function parseQuantityInput(
  text: string,
): { ok: true; value: number | null } | { ok: false; error: string } {
  const s = text.trim().replace(/\s+/g, "");
  if (s === "") return { ok: true, value: null };
  if (!/^(\d{1,3}(?:,\d{3})+|\d+)$/.test(s))
    return { ok: false, error: "Enter a whole number, for example 1,500." };
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isSafeInteger(n)) return { ok: false, error: "This quantity is too large." };
  if (n === 0) return { ok: false, error: "Enter a quantity of at least 1." };
  return { ok: true, value: n };
}

/**
 * Quantity × unit price in minor units (BR-QT-08). Exact bigint arithmetic, never floats. Null when either side is
 * missing. The server recomputes the total on submit; this is the live preview only.
 */
export function lineTotalMinor(
  quantity: number | bigint | null | undefined,
  unitPriceMinor: number | bigint | null | undefined,
): bigint | null {
  if (quantity === null || quantity === undefined) return null;
  if (unitPriceMinor === null || unitPriceMinor === undefined) return null;
  return BigInt(quantity) * BigInt(unitPriceMinor);
}

/** Sums minor-unit amounts; null entries count as zero, but the result is null when every entry is null. */
export function sumMinor(values: readonly (bigint | number | null | undefined)[]): bigint | null {
  let seen = false;
  let total = 0n;
  for (const v of values) {
    if (v === null || v === undefined) continue;
    seen = true;
    total += BigInt(v);
  }
  return seen ? total : null;
}

/* --------------------------------------------------------- Comparison (BR-QT-10) */
export type BestLabel = "Lowest" | "Fastest";

/**
 * Indices of the best (smallest) values in a comparison row. Returns [] when fewer than two values are present, when
 * every present value is the same (nothing stands out), or when `currencies` are given and differ: a "Lowest" price
 * is only marked when every compared quotation uses the same currency, because the components never convert
 * (CTO contract choice for BR-QT-10). Ties for the best value are all marked.
 */
export function bestIndices(
  values: readonly (bigint | number | null | undefined)[],
  currencies?: readonly (Currency | null | undefined)[],
): number[] {
  if (currencies && !sameCurrency(currencies)) return [];
  const present = values
    .map((v, i) => (v === null || v === undefined ? null : { v: BigInt(v), i }))
    .filter((x): x is { v: bigint; i: number } => x !== null);
  if (present.length < 2) return [];
  let min = present[0]!.v;
  let max = present[0]!.v;
  for (const p of present) {
    if (p.v < min) min = p.v;
    if (p.v > max) max = p.v;
  }
  if (min === max) return [];
  return present.filter((p) => p.v === min).map((p) => p.i);
}

/** True when every listed currency is the same (empty list counts as the same). */
export function sameCurrency(currencies: readonly (Currency | null | undefined)[]): boolean {
  const set = new Set(currencies.filter(Boolean));
  return set.size <= 1;
}

/** How many quotations the comparison was given versus what it can show (2–4, spec 04 §10). */
export function compareCountState(n: number): "empty" | "too-few" | "ok" | "too-many" {
  if (n <= 0) return "empty";
  if (n === 1) return "too-few";
  return n > 4 ? "too-many" : "ok";
}

/* ------------------------------------------------------- Validity / deadlines */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;

/**
 * The instant a validity date or deadline ends. A date-only value (`2026-12-12`) is valid through the end of that day
 * in UTC and ends at 00:00 UTC the next day (BR-QT-13). A full ISO date-time ends at that exact instant (e.g. an RFQ
 * quote deadline the API already resolved). Returns null for unparseable input.
 */
export function deadlineInstant(value: string | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (d) return new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]) + 1));
  const t = new Date(value);
  return Number.isNaN(t.getTime()) ? null : t;
}

/** The date a person sees for a validity value: the date itself for date-only input (not the next day's 00:00). */
export function deadlineDisplayDate(value: string | Date): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim()))
    return formatDate(`${value.trim()}T00:00:00Z`);
  const t = deadlineInstant(value);
  return t ? formatDate(t) : "–";
}

export type DeadlineTone = "ok" | "soon" | "urgent" | "expired";

export interface DeadlineState {
  tone: DeadlineTone;
  /** Milliseconds left (0 when passed). */
  remainingMs: number;
  /** Short countdown: "12 days left", "1 day left", "5 h left", "35 min left", "Expired". */
  countdown: string;
}

/**
 * Countdown state at `now`. `soonDays` (default 3) turns the chip to a caution tone; under 24 h it is urgent; at or
 * after the end instant it is expired. Days round up (2.1 days left reads "3 days left" so it never understates).
 */
export function deadlineState(
  value: string | Date,
  now: Date | number,
  { soonDays = 3, expiredText = "Expired" }: { soonDays?: number; expiredText?: string } = {},
): DeadlineState | null {
  const end = deadlineInstant(value);
  if (!end) return null;
  const remainingMs = end.getTime() - (typeof now === "number" ? now : now.getTime());
  if (remainingMs <= 0) return { tone: "expired", remainingMs: 0, countdown: expiredText };
  if (remainingMs < HOUR) {
    const m = Math.max(1, Math.ceil(remainingMs / MINUTE));
    return { tone: "urgent", remainingMs, countdown: `${m} min left` };
  }
  if (remainingMs < DAY) {
    const h = Math.ceil(remainingMs / HOUR);
    return { tone: "urgent", remainingMs, countdown: `${h} h left` };
  }
  const days = Math.ceil(remainingMs / DAY);
  return {
    tone: days <= soonDays ? "soon" : "ok",
    remainingMs,
    countdown: `${days} day${days === 1 ? "" : "s"} left`,
  };
}

/** Milliseconds until the countdown text can next change (for scheduling the next tick; at least 1 s). */
export function nextTickMs(remainingMs: number): number {
  if (remainingMs <= 0) return 0;
  const unit = remainingMs < HOUR ? MINUTE : remainingMs < DAY ? HOUR : DAY;
  const rest = remainingMs % unit;
  return Math.max(1000, Math.min(rest === 0 ? unit : rest, MINUTE));
}
