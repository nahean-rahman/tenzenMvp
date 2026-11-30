#!/usr/bin/env node
// PreCompact hook. Appends a recovery checkpoint line; never blocks compaction.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
let input = {}; try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch {}
const sh = (c) => { try { return execSync(c, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return '?'; } };
const dir = path.join(root, 'docs/checkpoints'); fs.mkdirSync(dir, { recursive: true });
const line = `| ${new Date().toISOString()} | ${input.trigger || input.matcher || 'compact'} | ${sh('git branch --show-current')} | ${sh('git rev-parse --short HEAD')} | ${sh('git status --porcelain | wc -l')} uncommitted | session ${String(input.session_id || '').slice(0, 8)} |\n`;
const f = path.join(dir, 'LOG.md');
if (!fs.existsSync(f)) fs.writeFileSync(f, '# Compaction checkpoints\n\n| Time (UTC) | Trigger | Branch | HEAD | Working tree | Session |\n|---|---|---|---|---|---|\n');
fs.appendFileSync(f, line);
console.log('Context is being compacted. After compaction: re-read docs/PROJECT_STATUS.md and run the `checkpoint` skill if state changed since the last checkpoint.');
process.exit(0);
