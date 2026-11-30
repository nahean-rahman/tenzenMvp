// Shared helpers for the local embedded PostgreSQL cluster (ADR-003). Credentials are fixed,
// non-secret dev values for a cluster that only listens on 127.0.0.1.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PORT = 54329;
export const DATA_DIR = join(ROOT, ".local", "pg");
export const LOG_FILE = join(ROOT, ".local", "pg.log");
export const DEV_DATABASES = ["tenzen_dev", "tenzen_test"];
const USER = "postgres";
const PASSWORD = "postgres";

export function urlFor(database) {
  return `postgresql://${USER}:${PASSWORD}@localhost:${PORT}/${database}`;
}

export function binDir() {
  const req = createRequire(import.meta.url);
  const epPath = req.resolve("embedded-postgres");
  const epReq = createRequire(epPath);
  const platform = process.platform === "win32" ? "windows" : process.platform;
  const pkg = `@embedded-postgres/${platform}-${process.arch}`;
  let entry;
  try {
    entry = epReq.resolve(pkg); // <pkg>/dist/index.js (package.json is not exported)
  } catch {
    throw new Error(
      `Embedded PostgreSQL binaries for ${platform}-${process.arch} are not installed (${pkg}). Run pnpm install.`,
    );
  }
  return join(dirname(dirname(entry)), "native", "bin");
}

function bin(name) {
  return join(binDir(), process.platform === "win32" ? `${name}.exe` : name);
}

export async function pgClient(database = "postgres", url) {
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: url ?? urlFor(database) });
  await client.connect();
  return client;
}

export function isRunning() {
  if (!existsSync(join(DATA_DIR, "postmaster.pid"))) return false;
  const r = spawnSync(bin("pg_ctl"), ["-D", DATA_DIR, "status"], { stdio: "ignore" });
  return r.status === 0;
}

export function initCluster() {
  if (existsSync(join(DATA_DIR, "PG_VERSION"))) return;
  mkdirSync(dirname(DATA_DIR), { recursive: true });
  execFileSync(
    bin("initdb"),
    ["-D", DATA_DIR, "-U", USER, "--auth=trust", "-E", "UTF8", "--locale=C"],
    { stdio: "pipe" },
  );
}

export async function startCluster() {
  if (isRunning()) return false;
  initCluster();
  const opts = `-p ${PORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off -c synchronous_commit=off -c full_page_writes=off`;
  const r = spawnSync(
    bin("pg_ctl"),
    ["-D", DATA_DIR, "-o", opts, "-l", LOG_FILE, "-w", "-t", "60", "start"],
    { stdio: "pipe" },
  );
  if (r.status !== 0)
    throw new Error(`pg_ctl start failed: ${r.stderr?.toString() || r.stdout?.toString()}`);
  const c = await pgClient("postgres");
  try {
    for (const db of DEV_DATABASES) {
      const { rowCount } = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [db]);
      if (!rowCount) await c.query(`CREATE DATABASE ${db}`);
    }
  } finally {
    await c.end();
  }
  return true;
}

export function stopCluster() {
  if (!isRunning()) return false;
  const r = spawnSync(bin("pg_ctl"), ["-D", DATA_DIR, "-m", "fast", "-w", "stop"], {
    stdio: "pipe",
  });
  if (r.status !== 0) throw new Error(`pg_ctl stop failed: ${r.stderr?.toString()}`);
  return true;
}
