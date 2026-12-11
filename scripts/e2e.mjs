#!/usr/bin/env node
// Runs Playwright. With PLAYWRIGHT_BASE_URL (preview/staging) no DB or server is started.
// Otherwise a throwaway migrated database is created, seeded with the fictional sample data (packages/db/seed, so
// journeys can sign in with seed accounts and see seeded categories), and playwright.config.ts builds + starts the app.
// E2E_GREP (regex) selects tests by tag; Playwright exits non-zero if nothing matches.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/pg.mjs";

// ADR-013: Next.js auto-loads apps/web/.env* files into `next build` / `next start`. A local run must only ever see the
// throwaway test database and the local test file driver, never cloud credentials (the dev env lives in
// .vercel/.env.development.local and is loaded only by `pnpm dev`). Refuse to run if such a file exists.
if (!process.env.PLAYWRIGHT_BASE_URL) {
  const leaked = readdirSync(join(ROOT, "apps", "web")).filter((f) => f.startsWith(".env") && f !== ".env.example");
  if (leaked.length > 0) {
    console.error(
      `e2e: refusing to run: apps/web/${leaked.join(", apps/web/")} would be loaded by Next.js into the test build. ` +
        "Move it out (the dev environment belongs in .vercel/.env.development.local, see docs/ENVIRONMENT_SETUP.md).",
    );
    process.exit(2);
  }
}

const extra = process.argv.slice(2);
const pw = ["pnpm", "exec", "playwright", "test", ...extra];
// `sh -c '<seed> && exec "$@"' sh <playwright...>` seeds the same throwaway DB, then hands over to Playwright.
const seedThenRun = ["sh", "-c", 'pnpm --filter @tenzen/db db:seed && exec "$@"', "sh", ...pw];
const cmd = process.env.PLAYWRIGHT_BASE_URL ? pw : ["node", "scripts/with-db.mjs", ...seedThenRun];
const r = spawnSync(cmd[0], cmd.slice(1), { cwd: ROOT, stdio: "inherit", env: process.env });
process.exit(r.status ?? 1);
