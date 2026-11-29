#!/usr/bin/env node
// Runs a command against a FRESH throwaway database with all migrations applied.
//   node scripts/with-db.mjs [--empty] [--keep] <cmd...>
//   --empty  do not apply migrations (used by the migration drift check)
//   --keep   use the persistent tenzen_dev database instead of a throwaway one (seeding)
// If DATABASE_URL is set (CI) it names the server to use; the host must be local. Never prints URLs.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { ROOT, pgClient, startCluster, urlFor } from "./lib/pg.mjs";

const args = process.argv.slice(2);
let empty = false,
  keep = false;
while (args[0]?.startsWith("--")) {
  const f = args.shift();
  if (f === "--empty") empty = true;
  else if (f === "--keep") keep = true;
  else {
    console.error(`with-db: unknown flag ${f}`);
    process.exit(2);
  }
}
if (args.length === 0) {
  console.error("usage: with-db.mjs [--empty] [--keep] <cmd...>");
  process.exit(2);
}

let serverUrl;
if (process.env.DATABASE_URL) {
  serverUrl = new URL(process.env.DATABASE_URL);
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(serverUrl.hostname)) {
    console.error(
      "with-db: refusing to create throwaway databases on a non-local DATABASE_URL host.",
    );
    process.exit(2);
  }
} else {
  await startCluster();
  serverUrl = new URL(urlFor("postgres"));
}

const dbName = keep
  ? "tenzen_dev"
  : `tenzen_run_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
const withDb = (name) => {
  const u = new URL(serverUrl);
  u.pathname = `/${name}`;
  return u.toString();
};
const runUrl = withDb(dbName);

const admin = await pgClient("postgres", withDb("postgres"));
if (!keep) await admin.query(`CREATE DATABASE ${dbName}`);
await admin.end();

async function drop() {
  if (keep) return;
  try {
    const c = await pgClient("postgres", withDb("postgres"));
    await c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await c.end();
  } catch (e) {
    console.error(`with-db: could not drop ${dbName}: ${e.message}`);
  }
}

const env = {
  ...process.env,
  DATABASE_URL: runUrl,
  DATABASE_URL_UNPOOLED: runUrl,
  APP_ENV: process.env.APP_ENV ?? "test",
  PRISMA_HIDE_UPDATE_MESSAGE: "1",
};
let code = 1;
try {
  if (!empty) {
    const m = spawnSync("pnpm", ["--filter", "@tenzen/db", "exec", "prisma", "migrate", "deploy"], {
      cwd: ROOT,
      env,
      stdio: "pipe",
    });
    if (m.status !== 0) {
      process.stderr.write(m.stdout?.toString() ?? "");
      process.stderr.write(m.stderr?.toString() ?? "");
      throw new Error("migrate deploy failed");
    }
  }
  code = await new Promise((resolve) => {
    const child = spawn(args[0], args.slice(1), { cwd: ROOT, env, stdio: "inherit" });
    const fwd = (sig) => () => child.kill(sig);
    process.on("SIGINT", fwd("SIGINT"));
    process.on("SIGTERM", fwd("SIGTERM"));
    child.on("exit", (c, sig) => resolve(c ?? (sig ? 1 : 0)));
    child.on("error", (e) => {
      console.error(`with-db: ${e.message}`);
      resolve(127);
    });
  });
} catch (e) {
  console.error(`with-db: ${e.message}`);
} finally {
  await drop();
}
process.exit(code);
