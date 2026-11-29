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
