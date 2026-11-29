// scripts/vercel-build.sh environment guard (M0 review: security M-6). Only the refusal paths are exercised here:
// they exit before any migration, seed or build step runs. The accepted path is the real Vercel preview build.
import { spawnSync } from "node:child_process";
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
