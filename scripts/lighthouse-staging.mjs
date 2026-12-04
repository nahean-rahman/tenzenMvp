#!/usr/bin/env node
// Lighthouse gate for staging (T6-13, decision D4). Runs Lighthouse (Node API) on four pages:
//   home    /                         (WF-001)
//   search  /search?q=jute            (WF-003; "jute" has seeded results, see e2e/marketplace/seo.spec.ts)
//   product /p/<slug>-PRD-5203        (WF-006; seeded product, canonical path resolved from /p/PRD-5203)
//   buyer   /buyer                    (WF-024 dashboard, signed in as the seeded buyer owner of BUY-2001)
// in two presets: `mobile` (Lighthouse default: Moto G Power emulation, simulated slow 4G) and `desktop`
// (lighthouse/core/config/desktop-config.js). The GATE is the mobile preset: performance >= 85 and accessibility >= 95
// on every page (median of LH_RUNS runs, default 3). Desktop and the best-practices / SEO scores are informational
// (staging is noindex on purpose, so SEO is capped there).
//
// Usage:  BASE_URL=https://… [VERCEL_AUTOMATION_BYPASS_SECRET=…] SEED_USER_PASSWORD=… node scripts/lighthouse-staging.mjs
// Optional env: LH_RUNS (mobile runs per page, default 3), LH_OUT (report dir, default lighthouse-reports).
//
// Chrome comes from Playwright (`pnpm exec playwright install chromium`), launched as a persistent context with a
// remote-debugging port so Lighthouse drives the same default browser context. Protected deployments: the bypass
// secret is exchanged once for Vercel's bypass cookie (x-vercel-set-bypass-cookie), so the secret is not attached to
// every request and never appears in a report. Neither the secret, the password nor the base URL host is printed.
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";
import { ReportGenerator } from "lighthouse/report/generator/report-generator.js";

const BASE = (process.env.BASE_URL ?? "").trim().replace(/\/+$/, "");
const BYPASS = process.env.VERCEL_AUTOMATION_BYPASS_SECRET ?? "";
const PASSWORD = process.env.SEED_USER_PASSWORD ?? "";
const RUNS = Math.max(1, Number.parseInt(process.env.LH_RUNS ?? "3", 10) || 3);
const OUT = path.resolve(process.env.LH_OUT ?? "lighthouse-reports");
const BUYER = "emma.schneider@example.test"; // seeded BUY-2001 owner (docs/DATABASE_SCHEMA.md "Seed accounts")
const PRODUCT = "PRD-5203"; // seeded, published (e2e/marketplace/t4-f7-image-renditions.spec.ts)
const GATE = { performance: 85, accessibility: 95 };
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"];

function fail(msg) {
  console.error(`lighthouse-staging: ${msg}`);
  process.exit(2);
}
if (!/^https?:\/\//.test(BASE)) fail("BASE_URL must be an absolute http(s) URL");
if (!PASSWORD) fail("SEED_USER_PASSWORD is required (the seeded buyer signs in for /buyer)");

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const score = (lhr, id) => {
  const s = lhr.categories[id]?.score;
  return typeof s === "number" ? Math.round(s * 100) : null;
};

// Reports must never carry request headers (bypass secret, session cookie): drop them before writing.
function scrub(lhr) {
  if (lhr.configSettings) lhr.configSettings.extraHeaders = null;
  return lhr;
}

const port = await freePort();
const userDataDir = await mkdtemp(path.join(tmpdir(), "lh-chrome-"));
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const context = await chromium.launchPersistentContext(userDataDir, {
  headless: true,
  args: [`--remote-debugging-port=${port}`],
});

let extraHeaders = null; // only used if the bypass cookie is not honoured
const results = [];
let exitCode = 0;

try {
  // Access to a protected deployment.
  if (BYPASS) {
    await context.request.get(`${BASE}/api/health`, {
      headers: { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" },
    });
    const probe = await context.request.get(`${BASE}/api/health`);
    if (probe.ok()) {
      console.log("access: Vercel bypass cookie set");
    } else {
      // Fallback: header on every request. Still scrubbed from the reports.
      extraHeaders = { "x-vercel-protection-bypass": BYPASS, "x-vercel-skip-toolbar": "1" };
      await context.setExtraHTTPHeaders(extraHeaders);
      console.log(
        `access: bypass cookie not honoured (status ${probe.status()}); sending the bypass header`,
      );
    }
  }
  const health = await context.request.get(`${BASE}/api/health`);
  if (!health.ok()) throw new Error(`GET /api/health returned ${health.status()}`);

  // Canonical product path (avoid measuring a redirect).
  const prod = await context.request.get(`${BASE}/p/${PRODUCT}`);
  if (!prod.ok()) throw new Error(`GET /p/${PRODUCT} returned ${prod.status()}`);
  const productPath = new URL(prod.url()).pathname;

  const pages = [
    { name: "home", path: "/" },
    { name: "search", path: "/search?q=jute" },
    { name: "product", path: productPath },
    { name: "buyer", path: "/buyer", auth: true },
  ];

  const runLighthouse = async (url, preset) => {
    const flags = {
      port,
      output: "json",
      logLevel: "error",
      onlyCategories: CATEGORIES,
      ...(extraHeaders ? { extraHeaders } : {}),
    };
    const res = await lighthouse(url, flags, preset === "desktop" ? desktopConfig : undefined);
    if (!res?.lhr) throw new Error(`no result for ${new URL(url).pathname}`);
    if (res.lhr.runtimeError)
      throw new Error(`${res.lhr.runtimeError.code}: ${res.lhr.runtimeError.message}`);
    return res.lhr;
  };

  let signedIn = false;
  for (const pg of pages) {
    if (pg.auth && !signedIn) {
      // Sign in after the public pages so they are measured as a guest. The session cookie lands in the shared
      // browser context; Lighthouse does not clear cookies.
      const res = await context.request.post(`${BASE}/api/auth/sign-in/email`, {
        data: { email: BUYER, password: PASSWORD },
        // Same-origin header, as a browser form post sends: the context carries cookies (Vercel bypass), and Better
        // Auth refuses a cookie-bearing POST with no Origin (403), as does the app's CSRF check for a foreign one.
        headers: { origin: new URL(BASE).origin },
      });
      if (res.status() !== 200) throw new Error(`seeded buyer sign-in returned ${res.status()}`);
      const dash = await context.request.get(`${BASE}${pg.path}`, { maxRedirects: 0 });
      if (dash.status() !== 200)
        throw new Error(`GET ${pg.path} as the buyer returned ${dash.status()} (expected 200)`);
      signedIn = true;
    }
    const url = `${BASE}${pg.path}`;
    for (const preset of ["mobile", "desktop"]) {
      const n = preset === "mobile" ? RUNS : 1;
      const runs = [];
      for (let i = 0; i < n; i++) runs.push(await runLighthouse(url, preset));
      // Median run by performance score; its report is the one kept.
      runs.sort((a, b) => (score(a, "performance") ?? -1) - (score(b, "performance") ?? -1));
      const lhr = scrub(runs[Math.floor(runs.length / 2)]);
      // The final URL must still be the page asked for (e.g. not bounced to sign-in).
      const finalPath = new URL(lhr.finalDisplayedUrl ?? lhr.finalUrl).pathname;
      const row = {
        page: pg.name,
        path: pg.path,
        preset,
        runs: n,
        finalPath,
        perf: score(lhr, "performance"),
        a11y: score(lhr, "accessibility"),
        bp: score(lhr, "best-practices"),
        seo: score(lhr, "seo"),
        perfRuns: runs.map((r) => score(r, "performance")),
      };
      row.gated = preset === "mobile";
      row.pass =
        !row.gated ||
        ((row.perf ?? 0) >= GATE.performance &&
          (row.a11y ?? 0) >= GATE.accessibility &&
          finalPath === new URL(url).pathname);
      results.push(row);
      const base = path.join(OUT, `${pg.name}-${preset}`);
      await writeFile(`${base}.json`, JSON.stringify(lhr));
      await writeFile(`${base}.html`, ReportGenerator.generateReport(lhr, "html"));
      console.log(
        `LIGHTHOUSE ${pg.name}:${preset} perf=${row.perf} a11y=${row.a11y} bp=${row.bp} seo=${row.seo}` +
          (n > 1 ? ` (perf runs ${row.perfRuns.join("/")}, median kept)` : "") +
          (finalPath !== new URL(url).pathname ? ` final=${finalPath}` : "") +
          (row.gated ? (row.pass ? " GATE=pass" : " GATE=FAIL") : " (informational)"),
      );
    }
  }
} catch (err) {
  console.error(`lighthouse-staging: ${err instanceof Error ? err.message : String(err)}`);
  exitCode = 2;
} finally {
  await context.close();
  await rm(userDataDir, { recursive: true, force: true });
}

if (exitCode === 0) {
  const failed = results.filter((r) => !r.pass);
  console.log("");
  console.log(
    `gate: mobile (Lighthouse default) performance >= ${GATE.performance}, accessibility >= ${GATE.accessibility}`,
  );
  console.log("| page | preset | perf | a11y | best-practices | seo | gate |");
  console.log("|---|---|---|---|---|---|---|");
  const lines = results.map(
    (r) =>
      `| ${r.page} (\`${r.path}\`) | ${r.preset} | ${r.perf} | ${r.a11y} | ${r.bp} | ${r.seo} | ${r.gated ? (r.pass ? "pass" : "FAIL") : "info"} |`,
  );
  for (const l of lines) console.log(l);
  await writeFile(path.join(OUT, "summary.json"), JSON.stringify({ gate: GATE, results }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [
      "## Lighthouse (staging)",
      `Gate: mobile preset, performance >= ${GATE.performance}, accessibility >= ${GATE.accessibility}. SEO is informational (staging is noindex).`,
      "",
      "| page | preset | perf | a11y | best-practices | seo | gate |",
      "|---|---|---|---|---|---|---|",
      ...lines,
      "",
    ].join("\n");
    await writeFile(process.env.GITHUB_STEP_SUMMARY, md, { flag: "a" });
  }
  if (failed.length) {
    console.log(`LIGHTHOUSE GATE: FAIL (${failed.map((r) => r.page).join(", ")})`);
    exitCode = 1;
  } else {
    console.log("LIGHTHOUSE GATE: PASS");
  }
}
process.exit(exitCode);
