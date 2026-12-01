#!/usr/bin/env node
// CI bundle budget for key public routes (perf M2 S1 / M3 carry-over C2, T3-19).
//   pnpm build && node scripts/bundle-budget.mjs
// Reads the production build in apps/web/.next (Turbopack manifests, no server needed) and sums, per route, the
// gzip size of every script a first load of that route requests: the root main files (build-manifest.json
// `rootMainFiles`) plus every `entryJSFiles` chunk of the route's client-reference manifest (root and group layouts,
// error / not-found boundaries, the page). Polyfills (nomodule) are excluded. gzip = zlib default level.
// Budgets live in scripts/bundle-budget.json. The check fails when a route is over budget or its manifest is missing
// (a renamed route must be re-pointed, not silently skipped). Lowering a budget after a size win is encouraged;
// raising one needs a reason in the commit message.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const NEXT = join(ROOT, "apps/web/.next");
const config = JSON.parse(readFileSync(join(ROOT, "scripts/bundle-budget.json"), "utf8"));

if (!existsSync(join(NEXT, "build-manifest.json"))) {
  console.error(
    "bundle-budget: apps/web/.next/build-manifest.json not found; run `pnpm build` first.",
  );
  process.exit(2);
}
const buildManifest = JSON.parse(readFileSync(join(NEXT, "build-manifest.json"), "utf8"));
const polyfills = new Set(buildManifest.polyfillFiles ?? []);
const rootMain = buildManifest.rootMainFiles ?? [];

const sizeCache = new Map();
function sizes(file) {
  if (!sizeCache.has(file)) {
    const buf = readFileSync(join(NEXT, file));
    sizeCache.set(file, { raw: buf.length, gzip: gzipSync(buf).length });
  }
  return sizeCache.get(file);
}

function routeChunks(entry) {
  const file = join(NEXT, "server/app", entry.replace(/^\//, "") + "_client-reference-manifest.js");
  if (!existsSync(file)) return null;
  const sandbox = {};
  vm.runInNewContext(readFileSync(file, "utf8"), sandbox);
  const manifest = sandbox.__RSC_MANIFEST?.[entry];
  if (!manifest) return null;
  const files = new Set(rootMain);
  for (const list of Object.values(manifest.entryJSFiles ?? {})) for (const f of list) files.add(f);
  return [...files].filter((f) => f.endsWith(".js") && !polyfills.has(f));
}

const kb = (n) => (n / 1024).toFixed(1);
let failed = 0;
console.log(
  "route".padEnd(28) +
    "scripts".padStart(8) +
    "raw KB".padStart(10) +
    "gzip KB".padStart(10) +
    "budget".padStart(9),
);
for (const r of config.routes) {
  const chunks = routeChunks(r.entry);
  if (!chunks) {
    console.log(`${r.label.padEnd(28)} MISSING manifest for ${r.entry}`);
    failed++;
    continue;
  }
  const raw = chunks.reduce((s, f) => s + sizes(f).raw, 0);
  const gzip = chunks.reduce((s, f) => s + sizes(f).gzip, 0);
  const over = gzip / 1024 > r.maxGzipKB;
  if (over) failed++;
  console.log(
    r.label.padEnd(28) +
      String(chunks.length).padStart(8) +
      kb(raw).padStart(10) +
      kb(gzip).padStart(10) +
      String(r.maxGzipKB).padStart(9) +
      (over ? "  OVER BUDGET" : ""),
  );
}
const largest = [...sizeCache.entries()].sort((a, b) => b[1].raw - a[1].raw)[0];
if (largest)
  console.log(
    `largest chunk: ${largest[0]} ${kb(largest[1].raw)} KB raw / ${kb(largest[1].gzip)} KB gzip`,
  );
if (failed) {
  console.error(
    `bundle-budget: FAIL (${failed} route(s) over budget or missing). See docs/KNOWN_ISSUES.md Perf S1.`,
  );
  process.exit(1);
}
console.log("bundle-budget: PASS");
