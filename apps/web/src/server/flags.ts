// Feature-flag service backed by the `feature_flags` table (rows are explicit overrides of the registry
// defaults in @tenzen/shared: D-10 and approved flags on outside production; in production only the released
// PRODUCTION_FLAGS list (D-32) is on, and an override row can never switch an approved-off flag on).
import { db } from "./db";
import { resolveFlags, type FlagKey } from "@tenzen/shared";
import { getEnv } from "@/env";
import { nowMs } from "./clock";

const TTL_MS = 10_000;
let cache: { at: number; flags: Record<FlagKey, boolean> } | undefined;

export async function getFlags(): Promise<Record<FlagKey, boolean>> {
  if (cache && nowMs() - cache.at < TTL_MS) return cache.flags;
  const rows = await db().featureFlag.findMany({ select: { key: true, enabled: true } });
  const flags = resolveFlags(getEnv().APP_ENV, rows);
  cache = { at: nowMs(), flags };
  return flags;
}

export async function isEnabled(key: FlagKey): Promise<boolean> {
  return (await getFlags())[key];
}

/** Drops the cache (tests, and after an admin changes a flag). */
export function resetFlagCache(): void {
  cache = undefined;
}
