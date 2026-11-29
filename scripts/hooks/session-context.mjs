#!/usr/bin/env node
// SessionStart hook (startup|resume|clear|compact). Stdout is added to Claude's context.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const rd = (f, n = 6000) => { try { const t = fs.readFileSync(path.join(root, f), 'utf8'); return t.length > n ? t.slice(0, n) + '\n…(truncated)' : t; } catch { return null; } };
const sh = (c) => { try { return execSync(c, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };
const out = [];
out.push('=== Tenzen session context (auto-injected) ===');
out.push(`Branch: ${sh('git branch --show-current') || '?'} @ ${sh('git rev-parse --short HEAD') || '?'}; uncommitted files: ${sh('git status --porcelain | wc -l') || '0'}`);
const st = rd('docs/PROGRAM_STATE.json', 4000);
if (st) { try { const s = JSON.parse(st); out.push('Program: ' + Object.entries(s.milestones || {}).map(([k, v]) => `${k}=${v.status}`).join(' ') + `; autoMerge=${s.config?.autoMerge ?? false}; kickoffComplete=${s.config?.kickoffComplete ?? false}`); } catch {} }
const status = rd('docs/PROJECT_STATUS.md');
out.push(status ? '--- docs/PROJECT_STATUS.md ---\n' + status : 'docs/PROJECT_STATUS.md not found — if kickoff is not done, start with docs/KICKOFF.md.');
const blockers = (rd('docs/BLOCKERS.md', 100000) || '').split('\n').filter((l) => /^\|\s*B-\d+/.test(l) && !/resolved/i.test(l));
out.push(`Open blockers: ${blockers.length}${blockers.length ? ' (see docs/BLOCKERS.md)' : ''}`);
out.push('Reminders: you are the CTO/orchestrator (docs/ORCHESTRATION.md). Continue from "Next task"; do not redo done work. Checkpoint with the `checkpoint` skill. Never weaken scripts/verify.sh or tests.');
console.log(out.join('\n'));
