#!/usr/bin/env node
// Traceability gate. Usage: node scripts/trace-check.mjs <M0..M6|all|kickoff|structure>
// - structure : every wireframe file has an inventory row and a traceability row; tables parse.
// - kickoff   : structure + every row has milestone, scope and route.
// - M<n>/all  : structure + every in-scope WF (milestone <= n) is Done with evidence and a real @WF test;
//               every in-scope API (milestone <= n) is Done; at M6/all, journeys @J1..@J4 have tests.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, MILESTONES, read, parseTable, msIndex, inScope, isDone, empty, walk } from './lib.mjs';

const mode = (process.argv[2] || 'structure').toUpperCase();
const target = mode === 'ALL' ? 6 : msIndex(mode);
const errors = [];
const err = (m) => errors.push(m);

const wfFiles = fs.existsSync(path.join(ROOT, 'design/wireframes'))
  ? fs.readdirSync(path.join(ROOT, 'design/wireframes')).filter((f) => /^WF-\d{3}.*\.dc\.html$/.test(f)).map((f) => f.slice(0, 6))
  : [];
if (!wfFiles.length) err('design/wireframes/ has no WF-*.dc.html files — copy the approved wireframes into the repo');

const inv = parseTable(read('docs/WIREFRAME_INVENTORY.md'), 'WF-ID');
const tr = parseTable(read('docs/TRACEABILITY.md'), 'WF-ID');
if (!inv) err('docs/WIREFRAME_INVENTORY.md: no table with a WF-ID column');
if (!tr) err('docs/TRACEABILITY.md: no table with a WF-ID column');

const invById = new Map((inv || []).map((r) => [r['wf-id'], r]));
const trById = new Map((tr || []).map((r) => [r['wf-id'], r]));
for (const id of wfFiles) {
  if (!invById.has(id)) err(`${id}: wireframe file exists but no row in WIREFRAME_INVENTORY`);
  if (!trById.has(id)) err(`${id}: no row in TRACEABILITY`);
}
for (const id of invById.keys()) if (!wfFiles.includes(id)) err(`${id}: inventory row has no wireframe file in design/wireframes/`);

if (mode === 'KICKOFF') {
  for (const [id, r] of invById) {
    if (msIndex(r.milestone) < 0) err(`${id}: milestone must be M0..M6`);
    if (empty(r.scope) || /ruling|tbd/i.test(r.scope)) err(`${id}: scope needs a founder ruling (in | tracking-only | manual | deferred), got '${r.scope || ''}'`);
    if (inScope(r.scope) && empty(r.route)) err(`${id}: route missing`);
  }
}

let need = 0, done = 0, apiNeed = 0, apiDone = 0;
if (target >= 0) {
  const testFiles = walk(path.join(ROOT, 'tests')).concat(walk(path.join(ROOT, 'e2e')))
    .filter((f) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(f));
  const corpus = testFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  for (const [id, r] of invById) {
    const mi = msIndex(r.milestone);
    if (mi < 0 || mi > target || !inScope(r.scope)) continue;
    need++;
    const t = trById.get(id) || {};
    const problems = [];
    if (!isDone(t.status)) problems.push(`status=${t.status || 'missing'}`);
    if (empty(t.evidence)) problems.push('no evidence');
    if (!new RegExp('@' + id + '\\b').test(corpus)) problems.push(`no test tagged @${id}`);
    if (problems.length) err(`${id} (${r.milestone}): ${problems.join(', ')}`);
    else done++;
  }
  const api = parseTable(read('docs/API_INVENTORY.md'), 'API ID');
  if (!api) err('docs/API_INVENTORY.md: no table with an API ID column');
  for (const r of api || []) {
    const mi = msIndex(r.milestone);
    if (mi < 0 || mi > target || !inScope(r.scope)) continue;
    apiNeed++;
    if (isDone(r.status) && !empty(r.tests)) apiDone++;
    else err(`${r['api id']} (${r.milestone}): status=${r.status || 'missing'}${empty(r.tests) ? ', no tests listed' : ''}`);
  }
  const JOURNEYS = { J2: 3, J1: 5, J3: 5, J4: 5 }; // keep in sync with program.mjs
  for (const [j, mi] of Object.entries(JOURNEYS)) if (target >= mi && !new RegExp('@' + j + '\\b').test(corpus)) err(`journey ${j}: no e2e test tagged @${j}`);
}

const label = target >= 0 ? (mode === 'ALL' ? 'all' : MILESTONES[target]) : mode.toLowerCase();
for (const e of errors.slice(0, 200)) console.log('  ✗ ' + e);
if (errors.length > 200) console.log(`  … ${errors.length - 200} more`);
console.log(`TRACE ${label}: ${errors.length ? 'FAIL' : 'PASS'} (wireframe files=${wfFiles.length}${target >= 0 ? `, screens ${done}/${need} done, APIs ${apiDone}/${apiNeed} done` : ''})`);
process.exit(errors.length ? 1 : 0);
