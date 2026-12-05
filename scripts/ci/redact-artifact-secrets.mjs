#!/usr/bin/env node
// Replaces secret values with "[redacted:<NAME>]" in every file under the given paths, before a CI artifact upload
// (security review M6 S6-1, follow-up). On a failed API request Playwright writes the request headers, including
// x-vercel-protection-bypass, into the error text of results.json. scripts/ci/scan-artifact-secrets.sh still runs
// afterwards and stays the gate: this script only removes the known values, so that scan can pass.
// Usage: node scripts/ci/redact-artifact-secrets.mjs <path>...   Values are read from the environment by NAME and
// never printed; only variable names and counts are reported.
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Buffer } from "node:buffer";

const NAMES = [
  "VERCEL_AUTOMATION_BYPASS_SECRET",
  "TEST_SUPPORT_SECRET",
  "CRON_SECRET",
  "SEED_USER_PASSWORD",
];
const secrets = NAMES.map((name) => ({ name, value: process.env[name] ?? "" })).filter(
  (s) => s.value.length >= 8,
);

function* files(p) {
  if (!existsSync(p)) return;
  const st = statSync(p);
  if (st.isFile()) yield p;
  else if (st.isDirectory()) for (const e of readdirSync(p)) yield* files(join(p, e));
}

const counts = Object.fromEntries(secrets.map((s) => [s.name, 0]));
for (const root of process.argv.slice(2)) {
  for (const f of files(root)) {
    let buf = readFileSync(f);
    let changed = false;
    for (const { name, value } of secrets) {
      const needle = Buffer.from(value);
      const repl = Buffer.from(`[redacted:${name}]`);
      let i = buf.indexOf(needle);
      if (i < 0) continue;
      const parts = [];
      let start = 0;
      while (i >= 0) {
        parts.push(buf.subarray(start, i), repl);
        counts[name] += 1;
        start = i + needle.length;
        i = buf.indexOf(needle, start);
      }
      parts.push(buf.subarray(start));
      buf = Buffer.concat(parts);
      changed = true;
    }
    if (changed) writeFileSync(f, buf);
  }
}
const summary = Object.entries(counts)
  .map(([n, c]) => `${n}=${c}`)
  .join(" ");
console.log(
  `artifact redaction: ${secrets.length} secret(s) checked; replaced ${summary || "none"}`,
);
