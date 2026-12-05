// scripts/vercel-build.sh environment guard (M0 review: security M-6): the refusal paths exit before any migration,
// seed or build step runs. The accepted path runs against a stub `pnpm` that only records each call and the
// DATABASE_URL it saw (T6-22, performance P3: seed and renditions backfill on DATABASE_URL_UNPOOLED; seed failure is
// fatal, backfill failure only warns). The real accepted path is the Vercel preview build.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../../../scripts/vercel-build.sh", import.meta.url));

function run(vars: Record<string, string>) {
  const childEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: "/usr/bin:/bin", ...vars };
  const r = spawnSync("bash", [script], {
    // A PATH without pnpm: if a guard ever failed to stop the script, the build step would fail loudly instead.
    env: childEnv,
    encoding: "utf8",
    timeout: 20_000,
  });
  return { status: r.status, stderr: r.stderr };
}

describe("vercel-build.sh refuses unsafe environments", () => {
  it("refuses production deployments", () => {
    const r = run({ VERCEL_ENV: "production", APP_ENV: "production" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/production deployments are founder-only/);
  });
  it("requires APP_ENV=staging on preview deployments", () => {
    for (const APP_ENV of ["", "development", "test", "production"]) {
      const r = run({ VERCEL_ENV: "preview", APP_ENV });
      expect(r.status, `APP_ENV=${APP_ENV || "(unset)"}`).toBe(1);
      expect(r.stderr).toMatch(/APP_ENV=staging/);
    }
  });
  it("refuses an unknown or missing VERCEL_ENV", () => {
    for (const VERCEL_ENV of ["", "development", "bogus"]) {
      const r = run({ VERCEL_ENV, APP_ENV: "staging" });
      expect(r.status, `VERCEL_ENV=${VERCEL_ENV || "(unset)"}`).toBe(1);
      expect(r.stderr).toMatch(/VERCEL_ENV/);
    }
  });
});

describe("vercel-build.sh on an accepted preview build (stub pnpm)", () => {
  const POOLED = "postgresql://app:x@ep-fictional-pooler.example.test/db";
  const DIRECT = "postgresql://app:x@ep-fictional.example.test/db";

  /** Runs the script with a stub pnpm that logs `<args>|<DATABASE_URL>` and fails when its args match `failOn`. */
  function runStub(vars: Record<string, string>, failOn = "") {
    const dir = mkdtempSync(join(tmpdir(), "vercel-build-"));
    const log = join(dir, "calls.log");
    try {
      writeFileSync(
        join(dir, "pnpm"),
        `#!/bin/sh\necho "$*|\${DATABASE_URL:-}" >> "${log}"\ncase "$*" in *${failOn || "__never__"}*) exit 3;; esac\nexit 0\n`,
      );
      chmodSync(join(dir, "pnpm"), 0o755);
      writeFileSync(log, "");
      const r = spawnSync("bash", [script], {
        env: { NODE_ENV: "test", PATH: `${dir}:/usr/bin:/bin`, VERCEL_ENV: "preview", APP_ENV: "staging", DATABASE_URL: POOLED, ...vars },
        encoding: "utf8",
        timeout: 20_000,
      });
      const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => {
        const [args, url] = l.split("|");
        return { args: args!, url: url! };
      });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const urlOf = (calls: { args: string; url: string }[], part: string) => calls.find((c) => c.args.includes(part))?.url;

  it("seed and backfill use DATABASE_URL_UNPOOLED; generate, migrate and build keep DATABASE_URL", () => {
    const r = runStub({ DATABASE_URL_UNPOOLED: DIRECT, VERCEL_GIT_COMMIT_REF: "develop" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls.map((c) => c.args)).toEqual([
      "--filter @tenzen/db db:generate",
      "--filter @tenzen/db db:migrate:deploy",
      "--filter @tenzen/db db:seed",
      "exec tsx src/server/images/backfill-cli.ts",
      "--filter @tenzen/web build",
    ]);
    expect(urlOf(r.calls, "db:seed")).toBe(DIRECT);
    expect(urlOf(r.calls, "backfill-cli")).toBe(DIRECT);
    for (const step of ["db:generate", "db:migrate:deploy", "@tenzen/web build"]) expect(urlOf(r.calls, step), step).toBe(POOLED);
    // Neither URL is printed.
    expect(r.stdout + r.stderr).not.toContain("ep-fictional");
  });

  it("without DATABASE_URL_UNPOOLED every step keeps DATABASE_URL", () => {
    const r = runStub({ RENDITIONS_BACKFILL: "1" });
    expect(r.status, r.stderr).toBe(0);
    expect(new Set(r.calls.map((c) => c.url))).toEqual(new Set([POOLED]));
    expect(r.calls).toHaveLength(5);
  });

  it("a failed seed stops the build; a failed backfill only warns and the build still runs", () => {
    const seed = runStub({ DATABASE_URL_UNPOOLED: DIRECT, VERCEL_GIT_COMMIT_REF: "develop" }, "db:seed");
    expect(seed.status).toBe(3);
    expect(seed.calls.map((c) => c.args).at(-1)).toBe("--filter @tenzen/db db:seed");
    const backfill = runStub({ DATABASE_URL_UNPOOLED: DIRECT, VERCEL_GIT_COMMIT_REF: "develop" }, "backfill-cli");
    expect(backfill.status).toBe(0);
    expect(backfill.stdout).toContain("WARNING renditions backfill: exited non-zero");
    expect(backfill.calls.map((c) => c.args).at(-1)).toBe("--filter @tenzen/web build");
  });
});
