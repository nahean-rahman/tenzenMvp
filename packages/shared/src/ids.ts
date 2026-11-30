import { z } from "zod";

/** Public ID prefixes (CLAUDE.md "Fixed domain rules"). */
export const ID_PREFIXES = [
  "ORD",
  "RFQ",
  "INQ",
  "QT",
  "SHP",
  "TKT",
  "DSP",
  "SUP",
  "BUY",
  "PRD",
  "INV",
  "STL",
] as const;

export type IdPrefix = (typeof ID_PREFIXES)[number];

export const idPrefixSchema = z.enum(ID_PREFIXES);

/** Formats a public ID such as `ORD-24018` from a prefix and a counter value. */
export function formatPublicId(prefix: IdPrefix, value: number | bigint): string {
  if (value < 0) throw new RangeError("ID counter value must be non-negative");
  return `${prefix}-${value.toString()}`;
}

const ID_RE = new RegExp(`^(${ID_PREFIXES.join("|")})-(\\d+)$`);

/** Parses a public ID; returns null when it is not a valid `PREFIX-digits` ID. */
export function parsePublicId(id: string): { prefix: IdPrefix; value: bigint } | null {
  const m = ID_RE.exec(id);
  if (!m) return null;
  return { prefix: m[1] as IdPrefix, value: BigInt(m[2] as string) };
}

/** Zod schema for a public ID, optionally limited to one prefix. */
export function publicIdSchema(prefix?: IdPrefix) {
  return z.string().refine(
    (s) => {
      const p = parsePublicId(s);
      return p !== null && (prefix === undefined || p.prefix === prefix);
    },
    { message: prefix ? `Expected an ID like ${prefix}-12345` : "Invalid public ID" },
  );
}
