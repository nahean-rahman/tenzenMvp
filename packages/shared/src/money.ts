import { z } from "zod";

/** Money is stored in minor units with an ISO currency. USD is the default; BDT is supported. */
export const CURRENCIES = ["USD", "BDT"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = "USD";
export const currencySchema = z.enum(CURRENCIES);

/** Minor-unit exponent per currency (both supported currencies use 2 decimals). */
const MINOR_DIGITS: Record<Currency, number> = { USD: 2, BDT: 2 };

/**
 * Largest money amount (minor units) the API accepts or computes: the safe-integer bound every money input already
 * has (`z.number().int().safe()`), so a stored amount always serialises exactly as a JSON number (security review M3
 * L-2). A technical bound, not a business limit.
 */
export const MONEY_MINOR_MAX = BigInt(Number.MAX_SAFE_INTEGER);

export const moneySchema = z.object({
  amountMinor: z
    .bigint()
    .or(z.number().int().safe())
    .transform((v) => BigInt(v)),
  currency: currencySchema.default(DEFAULT_CURRENCY),
});

export interface Money {
  amountMinor: bigint | number;
  currency?: Currency;
}

/** Converts a decimal major-unit amount (e.g. 12.34) to minor units without float drift. */
export function toMinor(major: string | number, currency: Currency = DEFAULT_CURRENCY): bigint {
  const digits = MINOR_DIGITS[currency];
  const s = typeof major === "number" ? major.toFixed(digits) : major.trim();
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new RangeError(`Invalid amount: ${s}`);
  const frac = (m[3] ?? "").padEnd(digits, "0").slice(0, digits);
  const minor = BigInt(m[2] as string) * 10n ** BigInt(digits) + BigInt(frac || "0");
  return m[1] ? -minor : minor;
}

/** Formats minor units for display, e.g. `$1,234.50` or `BDT 1,234.50`. */
export function formatMoney({ amountMinor, currency = DEFAULT_CURRENCY }: Money): string {
  const digits = MINOR_DIGITS[currency];
  const value = BigInt(amountMinor);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(digits);
  const whole = (abs / base).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % base).toString().padStart(digits, "0");
  const symbol = currency === "USD" ? "$" : `${currency} `;
  return `${negative ? "-" : ""}${symbol}${whole}.${frac}`;
}
