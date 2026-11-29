#!/usr/bin/env node
// Run under `with-db.mjs --empty`: applies ALL migrations to a fresh empty database, then fails if
// the resulting database differs from schema.prisma (drift) or required extensions are missing.
import { spawnSync } from "node:child_process";
import { ROOT, pgClient } from "./lib/pg.mjs";

if (!process.env.DATABASE_URL) {
  console.error("migrate-check: run via scripts/with-db.mjs --empty");
  process.exit(2);
}
const run = (label, args) => {
  console.log(`-- ${label}`);
  const r = spawnSync("pnpm", ["--filter", "@tenzen/db", "exec", "prisma", ...args], {
    cwd: ROOT,
    env: process.env,
    stdio: "inherit",
  });
  if (r.status !== 0) {
    console.error(`migrate-check FAILED at: ${label}`);
    process.exit(1);
  }
};
run("migrate deploy (all migrations, empty database)", ["migrate", "deploy"]);
run("migrate diff: database vs schema.prisma (must be empty)", [
  "migrate",
  "diff",
  "--from-config-datasource",
  "--to-schema",
  "prisma/schema.prisma",
  "--exit-code",
]);
const c = await pgClient("postgres", process.env.DATABASE_URL);
const { rows } = await c.query(
  "SELECT extname FROM pg_extension WHERE extname IN ('pg_trgm','citext') ORDER BY 1",
);
await c.end();
const have = rows.map((r) => r.extname).join(",");
if (have !== "citext,pg_trgm") {
  console.error(`migrate-check FAILED: extensions present: ${have || "none"}`);
  process.exit(1);
}
console.log(
  "migrate-check OK: migrations apply cleanly, no drift, extensions pg_trgm + citext present",
);
