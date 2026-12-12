// Feature-flag state of the app under test, read the way the server reads it (`feature_flags` overrides over the
// registry defaults for the server's APP_ENV, apps/web/src/server/flags.ts). Specs for a flagged behaviour (D-31 flags
// that are built but not switched on yet) assert the side of the flag the environment actually runs, so they pass
// before and after the flag is switched on. Locally it reads the database; remotely (preview / staging, no database)
// it uses the staging registry defaults, which the staging seed writes on every build and staging-cron checks
// (MUST_BE_ON / MUST_BE_OFF), so they are the flags the deployment runs.
import { resolveFlags, type AppEnv, type FlagKey } from "@tenzen/shared";
import { db } from "./auth/helpers";
import { REMOTE } from "./remote";

export async function flagOn(key: FlagKey): Promise<boolean> {
  if (REMOTE) return resolveFlags("staging", [])[key];
  const rows = await db.featureFlag.findMany({ select: { key: true, enabled: true } });
  return resolveFlags((process.env.APP_ENV ?? "test") as AppEnv, rows)[key];
}

/** Why a flag-on test does not run here. */
export const FLAG_OFF = (key: FlagKey) => `${key} is off in this environment; this test runs once it is switched on`;
