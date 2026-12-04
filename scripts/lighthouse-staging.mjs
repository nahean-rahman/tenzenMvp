#!/usr/bin/env node
// Lighthouse gate for staging (T6-13, decision D4; supplier + admin dashboards added for M6 performance finding P2).
// Runs Lighthouse (Node API) on six pages:
//   home     /                         (WF-001)
//   search   /search?q=jute            (WF-003; "jute" has seeded results, see e2e/marketplace/seo.spec.ts)
//   product  /p/<slug>-PRD-5203        (WF-006; seeded product, canonical path resolved from /p/PRD-5203)
//   buyer    /buyer                    (WF-024 dashboard, signed in as the seeded buyer owner of BUY-2001)
//   supplier /supplier                 (WF-035 dashboard, signed in as the seeded supplier owner of SUP-1001)
//   admin    /admin                    (WF-058 dashboard, a 2FA-verified Operations staff fixture, see below)
// in two presets: `mobile` (Lighthouse default: Moto G Power emulation, simulated slow 4G) and `desktop`
// (lighthouse/core/config/desktop-config.js). The GATE is the mobile preset: performance >= 85 and accessibility >= 95
// on every page (median of LH_RUNS runs, default 3). Desktop and the best-practices / SEO scores are informational
// (staging is noindex on purpose, so SEO is capped there).
//
// Usage:  BASE_URL=https://… [VERCEL_AUTOMATION_BYPASS_SECRET=…] SEED_USER_PASSWORD=… TEST_SUPPORT_SECRET=…
//         node scripts/lighthouse-staging.mjs
// Optional env: LH_RUNS (mobile runs per page, default 3), LH_OUT (report dir, default lighthouse-reports).
//
// Each role (guest, buyer, supplier, admin) gets its own browser: a Playwright Chromium persistent context with its
// own profile and remote-debugging port, so Lighthouse drives that context and sessions never mix. Protected
// deployments: the bypass secret is exchanged once per browser for Vercel's bypass cookie
// (x-vercel-set-bypass-cookie), so the secret is not attached to every request and never appears in a report.
//
// Staff need 2FA and staging seed staff are never enrolled (e2e/remote.ts NEEDS_STAFF_FIXTURE), so the admin page
// uses a namespaced fixture from the non-production test-support API, as e2e/auth/staff-api.ts does: TSUP-03 `staff`
// fixture (role `operations`: holds admin.dashboard.view and the order/shipment widgets, without Super Admin's
// settings, roles and impersonation keys) with a per-run random password, TSUP-05 TOTP enrolment, the real staff
// sign-in (AUTH-02, portal `staff`) and TOTP verification (AUTH-10). The namespace is reset with TSUP-04 at the end,
// also when the run fails. Neither the secrets, the passwords, the TOTP secret nor the base URL host is printed.
import { Buffer } from "node:buffer";
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, request } from "@playwright/test";
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";
import { ReportGenerator } from "lighthouse/report/generator/report-generator.js";

const BASE = (process.env.BASE_URL ?? "").trim().replace(/\/+$/, "");
const BYPASS = process.env.VERCEL_AUTOMATION_BYPASS_SECRET ?? "";
const PASSWORD = process.env.SEED_USER_PASSWORD ?? "";
const TSUP_SECRET = process.env.TEST_SUPPORT_SECRET ?? "";
const RUNS = Math.max(1, Number.parseInt(process.env.LH_RUNS ?? "3", 10) || 3);
const OUT = path.resolve(process.env.LH_OUT ?? "lighthouse-reports");
const BUYER = "emma.schneider@example.test"; // seeded BUY-2001 owner (docs/DATABASE_SCHEMA.md "Seed accounts")
const SUPPLIER = "kamal.hossain@example.test"; // seeded SUP-1001 owner (same table; e2e/shell/helpers.ts)
const STAFF_ROLE = "operations";
const PRODUCT = "PRD-5203"; // seeded, published (e2e/marketplace/t4-f7-image-renditions.spec.ts)
const GATE = { performance: 85, accessibility: 95 };
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"];

function fail(msg) {
  console.error(`lighthouse-staging: ${msg}`);
  process.exit(2);
}
if (!/^https?:\/\//.test(BASE)) fail("BASE_URL must be an absolute http(s) URL");
if (!PASSWORD) fail("SEED_USER_PASSWORD is required (the seeded buyer and supplier sign in)");
if (TSUP_SECRET.length < 32)
  fail("TEST_SUPPORT_SECRET (>= 32 chars) is required (staff fixture for /admin)");

const ORIGIN = new URL(BASE).origin;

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

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) for a base32 secret, as e2e/auth/helpers.ts totp. */
function totp(secret, at = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of secret.replace(/[\s=]+/g, "").toUpperCase()) {
    const i = alphabet.indexOf(ch);
    if (i < 0) throw new Error("TSUP-05 returned a TOTP secret that is not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const offset = h[h.length - 1] & 0xf;
  return ((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

/** One browser per role: own profile, own debugging port, bypass cookie set. */
async function openBrowser() {
  const port = await freePort();
  const userDataDir = await mkdtemp(path.join(tmpdir(), "lh-chrome-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: true,
    args: [`--remote-debugging-port=${port}`],
  });
  let extraHeaders = null; // only used if the bypass cookie is not honoured
  const close = async () => {
    await context.close().catch(() => {});
    await rm(userDataDir, { recursive: true, force: true });
  };
  try {
    if (BYPASS) {
      await context.request.get(`${BASE}/api/health`, {
        headers: { "x-vercel-protection-bypass": BYPASS, "x-vercel-set-bypass-cookie": "true" },
      });
      const probe = await context.request.get(`${BASE}/api/health`);
      if (!probe.ok()) {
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
  } catch (err) {
    await close();
    throw err;
  }
  return { context, port, extraHeaders, close };
}

// Test-support API client (TSUP-03/04/05): its own request context, never a page; the secret goes per call.
const tsup = await request.newContext({
  baseURL: BASE,
  extraHTTPHeaders: BYPASS ? { "x-vercel-protection-bypass": BYPASS } : {},
});
const tsupPost = (p, data) =>
  tsup.post(p, { headers: { "x-test-support-secret": TSUP_SECRET, origin: ORIGIN }, data });
const namespace = `ns-lighthouse-${randomBytes(4).toString("hex")}`;
let namespaceUsed = false;

/** Same-origin header, as a browser form post sends (Better Auth refuses a cookie-bearing POST with no Origin). */
async function authPost(context, p, data) {
  return context.request.post(`${BASE}${p}`, { data, headers: { origin: ORIGIN } });
}

async function signInMember(context, email, label) {
  const res = await authPost(context, "/api/auth/sign-in/email", { email, password: PASSWORD });
  if (res.status() !== 200) throw new Error(`seeded ${label} sign-in returned ${res.status()}`);
}

async function signInStaff(context) {
  namespaceUsed = true;
  const password = `Lh-${randomBytes(12).toString("hex")}-${randomInt(10, 99)}!`;
  const fx = await tsupPost("/api/test-support/fixtures", {
    fixture: "staff",
    namespace,
    password,
    staffRoles: [STAFF_ROLE],
  });
  if (fx.status() !== 201) throw new Error(`TSUP-03 staff fixture returned ${fx.status()}`);
  const email = (await fx.json()).users?.[0]?.email;
  if (!email) throw new Error("TSUP-03 staff fixture returned no user");
  const enrol = await tsupPost("/api/test-support/staff-totp", { email });
  if (enrol.status() !== 200) throw new Error(`TSUP-05 staff TOTP returned ${enrol.status()}`);
  const { secret } = await enrol.json();
  const signIn = await authPost(context, "/api/auth/sign-in/email", {
    email,
    password,
    rememberMe: false,
    portal: "staff",
  });
  if (signIn.status() !== 200) throw new Error(`staff sign-in returned ${signIn.status()}`);
  if ((await signIn.json()).twoFactorRedirect !== true)
    throw new Error("staff sign-in did not ask for the TOTP code");
  const verify = await authPost(context, "/api/auth/two-factor/verify-totp", {
    code: totp(secret),
  });
  if (verify.status() !== 200) throw new Error(`two-factor verify returned ${verify.status()}`);
}

async function runLighthouse(browser, url, preset) {
  const flags = {
    port: browser.port,
    output: "json",
    logLevel: "error",
    onlyCategories: CATEGORIES,
    ...(browser.extraHeaders ? { extraHeaders: browser.extraHeaders } : {}),
  };
  const res = await lighthouse(url, flags, preset === "desktop" ? desktopConfig : undefined);
  if (!res?.lhr) throw new Error(`no result for ${new URL(url).pathname}`);
  if (res.lhr.runtimeError)
    throw new Error(`${res.lhr.runtimeError.code}: ${res.lhr.runtimeError.message}`);
  return res.lhr;
}

const results = [];
let exitCode = 0;

async function measure(browser, pg) {
  const url = `${BASE}${pg.path}`;
  for (const preset of ["mobile", "desktop"]) {
    const n = preset === "mobile" ? RUNS : 1;
    const runs = [];
    for (let i = 0; i < n; i++) runs.push(await runLighthouse(browser, url, preset));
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

/** A role's browser: open, sign in, check the dashboard answers 200 (not a redirect), measure, close. */
async function asRole(role, signIn, pages) {
  const browser = await openBrowser();
  try {
    if (signIn) {
      await signIn(browser.context);
      for (const pg of pages) {
        const res = await browser.context.request.get(`${BASE}${pg.path}`, { maxRedirects: 0 });
        if (res.status() !== 200)
          throw new Error(`GET ${pg.path} as ${role} returned ${res.status()} (expected 200)`);
      }
    }
    const list = typeof pages === "function" ? await pages(browser) : pages;
    for (const pg of list) await measure(browser, pg);
  } finally {
    await browser.close();
  }
}

try {
  await asRole("guest", null, async (browser) => {
    // Canonical product path (avoid measuring a redirect).
    const prod = await browser.context.request.get(`${BASE}/p/${PRODUCT}`);
    if (!prod.ok()) throw new Error(`GET /p/${PRODUCT} returned ${prod.status()}`);
    return [
      { name: "home", path: "/" },
      { name: "search", path: "/search?q=jute" },
      { name: "product", path: new URL(prod.url()).pathname },
    ];
  });
  await asRole("buyer", (c) => signInMember(c, BUYER, "buyer"), [
    { name: "buyer", path: "/buyer" },
  ]);
  await asRole("supplier", (c) => signInMember(c, SUPPLIER, "supplier"), [
    { name: "supplier", path: "/supplier" },
  ]);
  await asRole("admin", signInStaff, [{ name: "admin", path: "/admin" }]);
} catch (err) {
  console.error(`lighthouse-staging: ${err instanceof Error ? err.message : String(err)}`);
  exitCode = 2;
} finally {
  // TSUP-04: remove the staff fixture namespace (users, sessions; audit rows stay), also after a failure.
  if (namespaceUsed) {
    const reset = await tsupPost("/api/test-support/fixtures/reset", { namespace }).catch(
      () => null,
    );
    if (reset?.status() === 200) console.log("test-support: staff fixture namespace reset");
    // Best effort, as e2e releaseStaffFixtures: what is left is a `[TEST]` user in a reserved `ns-…` namespace whose
    // password and TOTP secret existed only in this process. Surfaced as a CI warning, not a gate failure.
    else
      console.log(
        `::warning::TSUP-04 reset of the Lighthouse staff namespace returned ${reset ? reset.status() : "no response"}`,
      );
  }
  await tsup.dispose();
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
