#!/usr/bin/env node
// Per-WF coverage from a Playwright JSON report (CTO decision D1 / B-108 default, T6-19).
//
//   node scripts/wf-coverage.mjs [report.json] [--project <name>] [--json] [--strict]
//
// Report: playwright-report/results.json by default (the JSON reporter in playwright.config.ts). For every
// WF-001…WF-132 it prints how many tests tagged `@WF-xxx` ran and passed, were skipped, or failed (a test counts once
// per project it ran in; a flaky test passed on retry and counts as passed), plus the @J1…@J4 journey counts, then the
// in-scope WF-IDs with zero passed tests. D1: a screen counts as re-verified only if at least one of its @WF tests ran
// and passed; a journey only with zero skipped journey tests.
//
// A `--list` report (no results) prints the number of listed tests per WF-ID instead.
// Deferred screens come from docs/WIREFRAME_INVENTORY.md (scope column `deferred`) and are listed apart.
// --strict exits 1 when an in-scope WF-ID has zero passed tests or a journey has a skipped / failed test.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1] === "--project"));
const reportPath = resolve(positional[0] ?? resolve(ROOT, "playwright-report/results.json"));
const projectFilter = opt("--project");

let report;
try {
  report = JSON.parse(readFileSync(reportPath, "utf8"));
} catch (e) {
  console.error(`wf-coverage: cannot read ${reportPath}: ${e.message}`);
  process.exit(2);
}

const WF_IDS = Array.from({ length: 132 }, (_, i) => `WF-${String(i + 1).padStart(3, "0")}`);
const JOURNEYS = ["J1", "J2", "J3", "J4"];

/** Deferred WF-IDs (WIREFRAME_INVENTORY scope column). */
function deferredIds() {
  try {
    const md = readFileSync(resolve(ROOT, "docs/WIREFRAME_INVENTORY.md"), "utf8");
    return new Set(
      md
        .split("\n")
        .filter((l) => /^\|\s*WF-\d{3}\s*\|/.test(l))
        .filter((l) => l.split("|").map((c) => c.trim()).includes("deferred"))
        .map((l) => l.match(/WF-\d{3}/)[0]),
    );
  } catch {
    return new Set();
  }
}
const DEFERRED = deferredIds();

const TAG_RE = /@(WF-\d{3}|J[1-4])\b/g;
const tagsOf = (text) => [...String(text ?? "").matchAll(TAG_RE)].map((m) => m[1]);

/** Flattens suites → one entry per (spec, project) test with its tags and final outcome. */
function* walk(suite, inherited) {
  const here = new Set([...inherited, ...tagsOf(suite.title)]);
  for (const spec of suite.specs ?? []) {
    const tags = new Set([...here, ...tagsOf(spec.title), ...(spec.tags ?? []).flatMap((t) => tagsOf(`@${String(t).replace(/^@/, "")}`))]);
    for (const t of spec.tests ?? []) {
      if (projectFilter && t.projectName !== projectFilter) continue;
      yield { file: spec.file, title: spec.title, project: t.projectName, tags, outcome: outcomeOf(t) };
    }
  }
  for (const child of suite.suites ?? []) yield* walk(child, here);
}

/**
 * Skips that are by design for a project (the test runs at other widths, or once at one width) are "n/a", not skipped:
 * D1 asks for zero skipped journey tests *at the widths each journey runs at*. Only these exact stated reasons qualify
 * (e2e/journeys, e2e/staging-smoke); every other skip — above all a missing test-support secret (NEEDS_*) — still
 * counts as skipped, so --strict fails on it.
 */
const BY_DESIGN_SKIP = [
  /^journey runs at [\d ,]+(and \d+ )?px$/i,
  /^M\d journeys run at [\d ,]+(and \d+)?$/i,
  /^staging smoke runs at [\d /]+ only$/i,
  /^API-level step: one width is enough$/i,
  /^the order jobs are global: one run at a time$/i,
];
const skipReasons = (t) =>
  [...(t.annotations ?? []), ...(t.results ?? []).flatMap((r) => r.annotations ?? [])]
    .filter((a) => a.type === "skip")
    .map((a) => String(a.description ?? "").trim());
const byDesign = (t) => {
  const reasons = skipReasons(t);
  return reasons.length > 0 && reasons.every((d) => BY_DESIGN_SKIP.some((re) => re.test(d)));
};

/** passed | failed | skipped | na | listed (a --list report has no results). */
function outcomeOf(t) {
  if (!t.results || t.results.length === 0) return t.status === "skipped" && t.expectedStatus === "skipped" ? (byDesign(t) ? "na" : "skipped") : "listed";
  if (t.status === "skipped") return byDesign(t) ? "na" : "skipped";
  if (t.status === "expected" || t.status === "flaky") return "passed";
  return "failed";
}

const empty = () => ({ passed: 0, failed: 0, skipped: 0, na: 0, listed: 0 });
const byId = new Map([...WF_IDS, ...JOURNEYS].map((id) => [id, empty()]));
let total = 0;
for (const suite of report.suites ?? []) {
  for (const t of walk(suite, [])) {
    total++;
    for (const id of t.tags) {
      const counts = byId.get(id);
      if (counts) counts[t.outcome]++;
    }
  }
}

const listMode = [...byId.values()].every((c) => c.passed + c.failed + c.skipped === 0) && total > 0;
const ran = (c) => c.passed + c.failed;
const inScope = WF_IDS.filter((id) => !DEFERRED.has(id));
const zeroPassed = inScope.filter((id) => (listMode ? byId.get(id).listed : byId.get(id).passed) === 0);
const journeyGaps = JOURNEYS.filter((j) => {
  const c = byId.get(j);
  return listMode ? c.listed === 0 : c.passed === 0 || c.skipped > 0 || c.failed > 0;
});

if (flag("--json")) {
  const rows = Object.fromEntries([...byId].map(([id, c]) => [id, { ...c, ran: ran(c), deferred: DEFERRED.has(id) }]));
  console.log(JSON.stringify({ report: reportPath, project: projectFilter ?? null, listMode, tests: total, rows, zeroPassed, journeyGaps }, null, 2));
} else {
  console.log(`WF coverage — ${reportPath}${projectFilter ? ` (project ${projectFilter})` : ""}: ${total} tests${listMode ? " (list mode: no results)" : ""}`);
  console.log(listMode ? "ID       listed" : "ID       ran  passed  skipped  failed");
  for (const id of [...WF_IDS, ...JOURNEYS]) {
    const c = byId.get(id);
    const note = DEFERRED.has(id) ? "  (deferred)" : "";
    const pad = (n, w) => String(n).padStart(w);
    console.log(listMode ? `${id.padEnd(7)} ${pad(c.listed, 6)}${note}` : `${id.padEnd(7)} ${pad(ran(c), 4)} ${pad(c.passed, 7)} ${pad(c.skipped, 8)} ${pad(c.failed, 7)}${note}`);
  }
  console.log(`\nIn-scope WF-IDs: ${inScope.length}; deferred: ${DEFERRED.size} (${[...DEFERRED].join(", ") || "none"})`);
  console.log(`In-scope WF-IDs with zero ${listMode ? "listed" : "passed"} tests (${zeroPassed.length}): ${zeroPassed.join(", ") || "none"}`);
  console.log(`Journeys not fully passed (D1: zero skipped) (${journeyGaps.length}): ${journeyGaps.join(", ") || "none"}`);
}
if (flag("--strict") && (zeroPassed.length > 0 || journeyGaps.length > 0)) process.exit(1);
