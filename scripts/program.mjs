#!/usr/bin/env node
// Program state + goal helper.
// Usage:
//   node scripts/program.mjs next                 -> first milestone not verified (empty if all done)
//   node scripts/program.mjs goal M3              -> prints the /goal condition text for M3 from docs/GOALS.md
//   node scripts/program.mjs tags M3              -> regex of in-scope @WF tags for M0..M3 (cumulative)
//   node scripts/program.mjs set M3 <status> [note] [--branch b] [--pr n]
//   node scripts/program.mjs get M3 <field>
//   node scripts/program.mjs config <key> [value]
//   node scripts/program.mjs status
import fs from 'node:fs';
import path from 'node:path';
import { MILESTONES, p, read, parseTable, msIndex, inScope } from './lib.mjs';

const STATE = process.env.PROGRAM_STATE_FILE || 'docs/PROGRAM_STATE.json';
export const JOURNEYS = { J2: 'M3', J1: 'M5', J3: 'M5', J4: 'M5' }; // must pass by
const STATUSES = ['pending', 'in_progress', 'pr-open', 'verified', 'blocked'];
const load = () => JSON.parse(read(STATE) || '{}');
const save = (s) => { fs.mkdirSync(path.dirname(p(STATE)), { recursive: true }); fs.writeFileSync(p(STATE), JSON.stringify(s, null, 2) + '\n'); };
const die = (m) => { console.error(m); process.exit(1); };
const [cmd, ...a] = process.argv.slice(2);

function goalText(m) {
  const md = read('docs/GOALS.md') || die('docs/GOALS.md missing');
  const re = new RegExp('^## ' + m + '\\b[^\\n]*\\n+```[a-z]*\\n/goal ([\\s\\S]*?)\\n```', 'm');
  const hit = md.match(re);
  if (!hit) die(`No /goal block for ${m} in docs/GOALS.md`);
  const t = hit[1].trim();
  if (t.length > 4000) die(`Goal ${m} is ${t.length} chars; /goal limit is 4000`);
  return t;
}

switch (cmd) {
  case 'next': {
    const s = load();
    const m = MILESTONES.find((x) => (s.milestones?.[x]?.status || 'pending') !== 'verified');
    process.stdout.write(m ? m + '\n' : '');
    break;
  }
  case 'goal':
    console.log(goalText((a[0] || '').toUpperCase()));
    break;
  case 'tags': {
    const upto = msIndex(a[0]);
    if (upto < 0) die('tags needs M0..M6');
    const rows = parseTable(read('docs/WIREFRAME_INVENTORY.md'), 'WF-ID') || die('WIREFRAME_INVENTORY table missing');
    const tags = rows
      .filter((r) => msIndex(r.milestone) > -1 && msIndex(r.milestone) <= upto && inScope(r.scope))
      .map((r) => '@' + r['wf-id']);
    for (const [j, m] of Object.entries(JOURNEYS)) if (msIndex(m) <= upto) tags.push('@' + j);
    console.log(tags.join('|'));
    break;
  }
  case 'set': {
    const [m, status, ...rest] = a;
    if (msIndex(m) < 0 || !STATUSES.includes(status)) die(`set <M0..M6> <${STATUSES.join('|')}> [note] [--branch b] [--pr n]`);
    const s = load();
    s.milestones ??= {};
    const cur = (s.milestones[m] ??= { status: 'pending', attempts: 0 });
    const note = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--branch') cur.branch = rest[++i];
      else if (rest[i] === '--pr') cur.pr = rest[++i];
      else note.push(rest[i]);
    }
    if (status === 'in_progress' && cur.status !== 'in_progress') cur.attempts = (cur.attempts || 0) + 1;
    cur.status = status;
    cur.updated = new Date().toISOString();
    if (note.length) cur.note = note.join(' ');
    save(s);
    console.log(`${m} -> ${status}`);
    break;
  }
  case 'bump': { // runner: count an attempt unconditionally
    const s = load();
    s.milestones ??= {};
    const cur = (s.milestones[a[0]] ??= { status: 'pending', attempts: 0 });
    cur.attempts = (Number(cur.attempts) || 0) + 1; // `field M attempts 0` stores "0": add, don't concatenate
    cur.status = 'in_progress';
    cur.updated = new Date().toISOString();
    save(s);
    console.log(cur.attempts);
    break;
  }
  case 'field': { // set an arbitrary field: field <M> <key> <value|-> ('-' deletes)
    const [m, key, val] = a;
    const s = load();
    s.milestones ??= {};
    const cur = (s.milestones[m] ??= { status: 'pending', attempts: 0 });
    if (val === '-' || val === undefined) delete cur[key]; else cur[key] = val;
    save(s);
    break;
  }
  case 'get': {
    const v = load().milestones?.[a[0]]?.[a[1]];
    console.log(v ?? '');
    break;
  }
  case 'config': {
    const s = load();
    s.config ??= {};
    if (a.length > 1) {
      s.config[a[0]] = a[1] === 'true' ? true : a[1] === 'false' ? false : a[1];
      save(s);
    }
    console.log(s.config[a[0]] ?? '');
    break;
  }
  case 'status': {
    const s = load();
    for (const m of MILESTONES) {
      const x = s.milestones?.[m] || {};
      console.log(`${m}  ${(x.status || 'pending').padEnd(11)} attempts=${x.attempts || 0}  ${x.branch || ''} ${x.pr ? 'PR#' + x.pr : ''} ${x.note || ''}`.trimEnd());
    }
    break;
  }
  default:
    die('usage: program.mjs next|goal|tags|set|bump|field|get|config|status');
}
