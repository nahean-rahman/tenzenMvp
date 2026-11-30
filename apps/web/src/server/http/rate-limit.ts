// Fixed-window limiter for /api/v1 (API_REFERENCE "Rate limits"), stored in `rate_limits` (one atomic upsert per
// request). Better Auth limits /api/auth/* itself with the same table.
import { nowMs } from "../clock";
import { db } from "../db";

export type RateClass = "public-read" | "public-file" | "read" | "write" | "upload" | "export" | "contact" | "auth" | "none";

export const RATE_CLASSES: Record<Exclude<RateClass, "none">, { max: number; windowSec: number }> = {
  auth: { max: 10, windowSec: 60 },
  contact: { max: 5, windowSec: 3600 },
  upload: { max: 30, windowSec: 60 },
  export: { max: 5, windowSec: 60 },
  "public-read": { max: 120, windowSec: 60 },
  // UPL-09 public file bytes (CTO decision D-28): immutable, CDN-cacheable bytes, one request per image on a listing,
  // so they get their own per-IP budget instead of spending the catalogue's `public-read` units.
  "public-file": { max: 600, windowSec: 60 },
  read: { max: 300, windowSec: 60 },
  write: { max: 60, windowSec: 60 },
};

export interface RateDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

export async function consumeRate(rateClass: RateClass, subject: string): Promise<RateDecision | null> {
  if (rateClass === "none") return null;
  const { max, windowSec } = RATE_CLASSES[rateClass];
  const t = nowMs();
  const windowStart = t - windowSec * 1000;
  const key = `v1:${rateClass}:${subject}`;
  const rows = await db().$queryRaw<{ count: number; last_request: bigint }[]>`
    INSERT INTO rate_limits (id, key, count, last_request)
    VALUES (gen_random_uuid(), ${key}, 1, ${t})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.last_request <= ${windowStart} THEN 1 ELSE rate_limits.count + 1 END,
      last_request = CASE WHEN rate_limits.last_request <= ${windowStart} THEN ${t} ELSE rate_limits.last_request END
    RETURNING count, last_request`;
  const row = rows[0];
  const count = row?.count ?? 1;
  const started = Number(row?.last_request ?? t);
  const resetSeconds = Math.max(1, Math.ceil((started + windowSec * 1000 - t) / 1000));
  return { allowed: count <= max, limit: max, remaining: Math.max(0, max - count), resetSeconds };
}
