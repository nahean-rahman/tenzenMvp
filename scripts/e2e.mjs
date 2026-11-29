#!/usr/bin/env node
// Runs Playwright. With PLAYWRIGHT_BASE_URL (preview/staging) no DB or server is started.
// Otherwise a throwaway migrated database is created and playwright.config.ts builds + starts the app.
// E2E_GREP (regex) selects tests by tag; Playwright exits non-zero if nothing matches.
import { spawnSync } from "node:child_process";
import { ROOT } from "./lib/pg.mjs";

const extra = process.argv.slice(2);
const pw = ["pnpm", "exec", "playwright", "test", ...extra];
const cmd = process.env.PLAYWRIGHT_BASE_URL ? pw : ["node", "scripts/with-db.mjs", ...pw];
const r = spawnSync(cmd[0], cmd.slice(1), { cwd: ROOT, stdio: "inherit", env: process.env });
process.exit(r.status ?? 1);
