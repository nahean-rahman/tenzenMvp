import type { Prisma, PrismaClient } from "./generated/client";

/** Anything that can run a query: the client or the transaction handle inside `$transaction`. */
export type DbOrTx = PrismaClient | Prisma.TransactionClient;

/** Prefixes that have a counter in `id_counter` and a generated `public_id` column. */
export const PUBLIC_ID_PREFIXES = [
  "BUY",
  "SUP",
  "PRD",
  "INQ",
  "RFQ",
  "QT",
  "ORD",
  "SHP",
  "STL",
  "INV",
  "VC",
  "DSP",
  "TKT",
  "KB",
  "FR",
] as const;
export type PublicIdPrefix = (typeof PUBLIC_ID_PREFIXES)[number];

/** Matches a public ID such as `ORD-24018` (digits are zero-padded to at least four). */
export const PUBLIC_ID_RE = /^([A-Z]{2,4})-(\d{4,})$/;

/**
 * Issues the next public ID for a prefix through the SQL function `next_public_id`.
 * Call it with the transaction handle so a rolled-back transaction returns its number. Columns already
 * default to this function, so most inserts do not need to call it explicitly.
 */
export async function nextPublicId(prefix: PublicIdPrefix, tx: DbOrTx): Promise<string> {
  if (!PUBLIC_ID_PREFIXES.includes(prefix)) throw new Error(`unknown public id prefix: ${prefix}`);
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT next_public_id(${prefix}) AS id`;
  const id = rows[0]?.id;
  if (!id) throw new Error("next_public_id returned no row");
  return id;
}

/** Splits `ORD-24018` into its prefix and number, or returns null when the format is wrong. */
export function parsePublicId(value: string): { prefix: string; number: number } | null {
  const m = PUBLIC_ID_RE.exec(value);
  return m ? { prefix: m[1]!, number: Number(m[2]) } : null;
}
