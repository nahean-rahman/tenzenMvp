import { createHash } from "node:crypto";
import type { PrismaClient } from "../src/generated/client";

export type Db = PrismaClient;

/** Fixed "now" of the fictional timeline so seeding is deterministic and idempotent. */
export const NOW = new Date("2026-11-29T09:00:00Z");

/** Deterministic UUID (version-5 layout) from a natural key, so re-seeding hits the same rows. */
export function uid(key: string): string {
  const h = createHash("sha1").update(`tenzen-seed:${key}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/** Date from `2026-11-18` or full ISO. Date-only strings are midnight UTC. */
export const d = (s: string): Date => new Date(s.length === 10 ? `${s}T00:00:00Z` : s);

/** Adds whole days to a date. */
export const addDays = (date: Date, days: number): Date =>
  new Date(date.getTime() + days * 86_400_000);

/** US dollars (or any major unit) to integer minor units without float drift. */
export const minor = (major: number): bigint => BigInt(Math.round(major * 100));

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function log(label: string, count: number): void {
  console.log(`seed: ${label.padEnd(26)} ${count}`);
}

/** Chunked createMany so large inserts stay under the bind-parameter limit. */
export async function insertMany<T>(
  label: string,
  rows: T[],
  fn: (batch: T[]) => Promise<{ count: number }>,
  size = 200,
): Promise<void> {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size));
  log(label, rows.length);
}

/**
 * Employee range from a headcount, using the app's `EMPLOYEE_RANGES` buckets (packages/shared schemas/m1.ts).
 * Earlier seeds wrote ranges outside that list, so the company form showed the field blank (UX review M1 UX-5).
 */
export function employeeRangeFor(staff: number): string {
  if (staff <= 50) return "1-50";
  if (staff <= 200) return "51-200";
  if (staff <= 500) return "201-500";
  if (staff <= 1000) return "501-1000";
  if (staff <= 5000) return "1001-5000";
  return "5000+";
}

/** Seeded category ids from slugs. `mainCategories` stores category ids (SUP-02 `mainCategoryIds`), not slugs. */
export const categoryIdsFor = (slugs: readonly string[]): string[] => slugs.map((slug) => uid(`cat:${slug}`));

/**
 * Raises id_counter[prefix] to at least the highest number among `publicIds` (e.g. KB-0113 → 113), so a public id the
 * database issues while seeding (because the app already used a seed number for another row) can never be a seed
 * number that is still to be inserted. Without it, re-seeding a database where tests or the app created rows first
 * could fail on the public_id unique key (API test runs reseed a shared database in file order).
 */
export async function raiseCounterAbove(db: Db, prefix: string, publicIds: readonly string[]): Promise<void> {
  const max = publicIds.reduce((m, id) => Math.max(m, Number(/([0-9]+)$/.exec(id)?.[1] ?? 0)), 0);
  if (max <= 0) return;
  await db.$executeRaw`INSERT INTO id_counter (prefix, value) VALUES (${prefix}, ${BigInt(max)})
    ON CONFLICT (prefix) DO UPDATE SET value = GREATEST(id_counter.value, EXCLUDED.value)`;
}
