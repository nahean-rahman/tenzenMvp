#!/usr/bin/env node
// Runs Playwright. With PLAYWRIGHT_BASE_URL (preview/staging) no DB or server is started.
// Otherwise a throwaway migrated database is created, seeded with the fictional sample data (packages/db/seed, so
// journeys can sign in with seed accounts and see seeded categories), and playwright.config.ts builds + starts the app.
// E2E_GREP (regex) selects tests by tag; Playwright exits non-zero if nothing matches.
import { spawnSync } from "node:child_process";
import { ROOT } from "./lib/pg.mjs";

const extra = process.argv.slice(2);
const pw = ["pnpm", "exec", "playwright", "test", ...extra];
// `sh -c '<seed> && exec "$@"' sh <playwright...>` seeds the same throwaway DB, then hands over to Playwright.
const seedThenRun = ["sh", "-c", 'pnpm --filter @tenzen/db db:seed && exec "$@"', "sh", ...pw];
const cmd = process.env.PLAYWRIGHT_BASE_URL ? pw : ["node", "scripts/with-db.mjs", ...seedThenRun];
const r = spawnSync(cmd[0], cmd.slice(1), { cwd: ROOT, stdio: "inherit", env: process.env });
process.exit(r.status ?? 1);
