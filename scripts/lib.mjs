// Shared helpers for Tenzen kit scripts. No dependencies; Node 18+.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd();
export const MILESTONES = ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6'];
export const p = (...xs) => path.join(ROOT, ...xs);
export const read = (f) => (fs.existsSync(p(f)) ? fs.readFileSync(p(f), 'utf8') : null);

// Parse the first markdown table whose header contains `keyCol`.
export function parseTable(md, keyCol) {
  if (!md) return null;
  const lines = md.split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i++) {
    const l = lines[i].trim();
    if (!l.startsWith('|')) continue;
    const head = splitRow(l);
    if (!head.some((h) => h.toLowerCase() === keyCol.toLowerCase())) continue;
    if (!/^\|?\s*:?-{2,}/.test(lines[i + 1].trim())) continue;
    const rows = [];
    for (let j = i + 2; j < lines.length; j++) {
      const r = lines[j].trim();
      if (!r.startsWith('|')) break;
      const cells = splitRow(r);
      const o = {};
      head.forEach((h, k) => (o[h.toLowerCase()] = (cells[k] ?? '').trim()));
      rows.push(o);
    }
    return rows;
  }
  return null;
}
function splitRow(r) {
  return r.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

export const msIndex = (m) => MILESTONES.indexOf(String(m).toUpperCase());
export const inScope = (scope) => !/^(deferred|out|v2|removed)/i.test(scope || 'in');
export const isDone = (s) => /^done$/i.test((s || '').trim());
export const empty = (s) => !s || /^(-|—|n\/a|tbd|todo)?$/i.test(s.trim());

export function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', '.next', 'dist', 'build', 'target'].includes(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else out.push(f);
  }
  return out;
}
