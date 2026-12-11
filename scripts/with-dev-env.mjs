#!/usr/bin/env node
// Runs a command with the Vercel Development environment loaded from .vercel/.env.development.local (ADR-013).
// That file is written by `pnpm env:pull` and points at the cloud development resources only: the Neon database
// `tenzen-dev` and the private Blob store `tenzen-dev-files`. It never holds staging or production credentials
// (those resources are connected to the Preview environment only). Values are never printed.
// The file deliberately lives outside apps/web: Next.js auto-loads apps/web/.env*.local, which would leak the dev
// database and Blob token into local test builds (`next start` in Playwright). Only commands run through this
// wrapper (`pnpm dev`, `pnpm db:dev:*`) see it.
//   node scripts/with-dev-env.mjs <cmd...>
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/pg.mjs";

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("usage: with-dev-env.mjs <cmd...>");
  process.exit(2);
}
const file = join(ROOT, ".vercel", ".env.development.local");
if (!existsSync(file)) {
  console.error("with-dev-env: .vercel/.env.development.local is missing. Run `pnpm env:pull` first (needs `vercel login`).");
  process.exit(2);
}
const loaded = {};
const before = { ...process.env };
process.loadEnvFile(file);
for (const [k, v] of Object.entries(process.env)) if (before[k] !== v) loaded[k] = v;
for (const k of Object.keys(loaded)) {
  if (k in before) process.env[k] = before[k]; // an explicitly exported variable wins over the file
}
if (process.env.APP_ENV !== "development") {
  console.error(`with-dev-env: refusing to run: APP_ENV is "${process.env.APP_ENV ?? ""}", expected "development".`);
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  console.error("with-dev-env: DATABASE_URL is not set in .vercel/.env.development.local. Run `pnpm env:pull` again.");
  process.exit(2);
}
const r = spawnSync(args[0], args.slice(1), { cwd: ROOT, stdio: "inherit", env: process.env });
process.exit(r.status ?? 1);
