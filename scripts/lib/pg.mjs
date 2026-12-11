// Throwaway PostgreSQL for automated tests only (ADR-013, which supersedes ADR-003).
//
// Tenzen is cloud-first (D-30): development uses the Neon database `tenzen-dev` and staging uses `tenzen-staging`, both
// through the Vercel Marketplace. The Mac keeps no PostgreSQL database and runs no database service. The only local
// PostgreSQL is a temporary test server: startEphemeralCluster() runs initdb in a fresh OS temp directory on a free
// port bound to 127.0.0.1, and stop() shuts it down and deletes the directory. Nothing survives the run. The binaries
// come from the `embedded-postgres` devDependency, so nothing is installed on the machine. CI uses its `postgres:16`
// service container instead (DATABASE_URL set, see scripts/with-db.mjs).
// The credentials are fixed, non-secret values: the server only listens on 127.0.0.1 and lives for one run.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const USER = "postgres";
const PASSWORD = "postgres";
const TMP_PREFIX = "tenzen-test-pg-";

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

/** Connects to `url` exactly as given (`_database` is kept for call-site readability). */
export async function pgClient(_database, url) {
  if (!url) throw new Error("pgClient: a connection URL is required");
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

function freePort() {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", rej);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Deletes temp clusters left behind by a run that was killed (its postmaster is gone). */
function sweepStale() {
  let entries = [];
  try {
    entries = readdirSync(tmpdir()).filter((n) => n.startsWith(TMP_PREFIX));
  } catch {
    return;
  }
  for (const name of entries) {
    const dir = join(tmpdir(), name);
    try {
      const pidFile = join(dir, "data", "postmaster.pid");
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, "utf8").split("\n")[0]);
        if (pid && pidAlive(pid)) continue; // another run is using it
      } else if (Date.now() - statSync(dir).mtimeMs < 10 * 60_000) {
        continue; // a run that is still starting up
      }
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
}

/**
 * Starts a private, throwaway PostgreSQL server for one test run.
 * Returns { url, stop }: `url` points at the `postgres` database; `stop()` shuts the server down and deletes its files.
 */
export async function startEphemeralCluster() {
  sweepStale();
  const dir = mkdtempSync(join(tmpdir(), TMP_PREFIX));
  const data = join(dir, "data");
  const log = join(dir, "pg.log");
  let started = false;
  const stop = () => {
    if (started) {
      spawnSync(bin("pg_ctl"), ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "ignore" });
      started = false;
    }
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    execFileSync(bin("initdb"), ["-D", data, "-U", USER, "--auth=trust", "-E", "UTF8", "--locale=C"], {
      stdio: "pipe",
    });
    const port = await freePort();
    const opts = `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=200`;
    const r = spawnSync(bin("pg_ctl"), ["-D", data, "-o", opts, "-l", log, "-w", "-t", "60", "start"], {
      stdio: "pipe",
    });
    if (r.status !== 0) throw new Error(`pg_ctl start failed: ${r.stderr?.toString() || r.stdout?.toString()}`);
    started = true;
    return { url: `postgresql://${USER}:${PASSWORD}@127.0.0.1:${port}/postgres`, stop };
  } catch (e) {
    stop();
    throw e;
  }
}
