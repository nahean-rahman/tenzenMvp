// apps/web/vercel.json production Cron block (infra review F9). Vercel Cron runs only on production deployments and
// calls each path with GET and `Authorization: Bearer $CRON_SECRET`. Every /api/cron/* route is scheduled except
// CRON-06 clearance-eligibility: FF_AUTO_CLEAR stays off (B-14), so it must never be scheduled. Pushes to `main`
// stay undeployable (`git.deploymentEnabled.main: false`) until the founder flips it at release.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const config = JSON.parse(readFileSync(fileURLToPath(new URL("../vercel.json", import.meta.url)), "utf8")) as {
  crons?: { path: string; schedule: string }[];
  git?: { deploymentEnabled?: Record<string, boolean> };
};
const cronDir = fileURLToPath(new URL("./app/api/cron/", import.meta.url));
const routes = readdirSync(cronDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(`${cronDir}${d.name}/route.ts`))
  .map((d) => d.name)
  .sort();
const NEVER_SCHEDULED = ["clearance-eligibility"];

describe("apps/web/vercel.json", () => {
  const crons = config.crons ?? [];

  it("schedules every cron route except clearance-eligibility, once each", () => {
    const paths = crons.map((c) => c.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect([...paths].sort()).toEqual(routes.filter((r) => !NEVER_SCHEDULED.includes(r)).map((r) => `/api/cron/${r}`));
    for (const r of NEVER_SCHEDULED) expect(paths.join(" ")).not.toContain(r);
  });

  it("uses five-field cron schedules; the hourly jobs share one window (:05-:09)", () => {
    for (const c of crons) expect(c.schedule, c.path).toMatch(/^\S+ \S+ \S+ \S+ \S+$/);
    const hourly = crons.filter((c) => / \* \* \* \*$/.test(c.schedule));
    expect(hourly.length).toBeGreaterThan(0);
    for (const c of hourly) {
      const minute = Number(c.schedule.split(" ")[0]);
      expect(minute, c.path).toBeGreaterThanOrEqual(5);
      expect(minute, c.path).toBeLessThanOrEqual(9);
    }
  });

  it("every scheduled route exports GET (Vercel Cron calls GET)", () => {
    for (const c of crons) {
      const src = readFileSync(`${cronDir}${c.path.replace("/api/cron/", "")}/route.ts`, "utf8");
      expect(src, c.path).toMatch(/export const GET\b/);
    }
  });

  it("keeps pushes to main undeployable until the founder flips it at release", () => {
    expect(config.git?.deploymentEnabled?.main).toBe(false);
  });
});
