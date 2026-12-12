// D-31 flag-gated journeys (B-32, B-40, B-84, B-85, B-86, B-87): the specs run when the flags they need are on in the
// run's database (the registry default plus any `feature_flags` row: D-31 approved flags default on outside
// production) and skip otherwise, so a run never flips a flag under another spec. `E2E_FORCE_FLAGS` (a comma-separated
// list, local runs only) writes `enabled = true` rows first, for checking a journey before its flag's default flips;
// use it only with `--grep` on these specs, since the rows apply to the whole run's database.

import { resolveFlags, type FlagKey } from "@tenzen/shared";
import { randomUUID } from "node:crypto";
import { db } from "../auth/helpers";

/** The app caches flags for 10 s (apps/web/src/server/flags.ts). */
const FLAG_CACHE_MS = 10_000;

/** True when every flag is on for the run (after applying E2E_FORCE_FLAGS). */
export async function flagsOn(keys: readonly FlagKey[]): Promise<boolean> {
  const forced = (process.env.E2E_FORCE_FLAGS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  let wrote = false;
  for (const key of forced) {
    const row = await db.featureFlag.findUnique({ where: { key } });
    if (row?.enabled) continue;
    // Parallel workers may write the same row at once: a lost race leaves the row written by the other one.
    await db.featureFlag
      .upsert({ where: { key }, create: { id: randomUUID(), key, enabled: true }, update: { enabled: true } })
      .catch(() => undefined);
    wrote = true;
  }
  // Give the server's flag cache time to see a row written just now.
  if (wrote) await new Promise((r) => setTimeout(r, FLAG_CACHE_MS + 500));
  const rows = await db.featureFlag.findMany({ select: { key: true, enabled: true } });
  const flags = resolveFlags("test", rows);
  return keys.every((k) => flags[k]);
}

export const flagsOffNote = (keys: readonly FlagKey[]) =>
  `${keys.join(" + ")} off in this run (D-31 release switch); set E2E_FORCE_FLAGS to check it locally`;

