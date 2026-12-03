#!/usr/bin/env node
// Classify how a headless Claude Code session ended, from its stream-json log.
// Usage: node scripts/session-outcome.mjs <log.jsonl> [exit_code]
// Prints JSON: {kind, sid, reset, detail}
//   kind: completed | usage_limit | network | auth | interrupted
import fs from 'node:fs';
const [file, codeArg] = process.argv.slice(2);
const code = Number(codeArg ?? 0);
let lines = [];
try { lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch {}
let sid = '', result = null; const texts = [];
for (const l of lines) {
  let e; try { e = JSON.parse(l); } catch { texts.push(l); continue; }
  if (!sid && e.session_id) sid = e.session_id;
  if (e.type === 'result') result = e;
  if (e.type === 'system' && e.subtype === 'api_retry') texts.push(`api_retry:${e.error || ''}`);
  if (e.type === 'assistant' && Array.isArray(e.message?.content))
    for (const c of e.message.content) if (c.type === 'text') texts.push(c.text);
}
const tail = texts.slice(-3).join('\n'); // only the final messages: earlier prose must not trigger matches
const resText = result ? String(result.result ?? result.error ?? '') + ' ' + JSON.stringify(result.errors ?? '') : '';
const hay = `${resText}\n${tail}`;
// "hit your 5-hour limit" has a digit and hyphen; "out of usage credits" is the same stop (M5, 3 Dec 2026).
const LIMIT = /hit your [\w -]*limit|usage limit|out of usage credits|(session|weekly|opus|sonnet) limit|api_retry:rate_limit/i;
const AUTH = /login expired|please run \/login|not logged in|invalid (api key|token)|authentication_failed|oauth token|401 unauthorized/i;
const NET = /ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|socket hang up|network error|fetch failed|connection (error|reset|closed)|no response from api/i;
let kind = 'completed', reset = '', detail = '';
const m = hay.match(/resets\s+([^"\n·)]+(?:\([^)]*\))?)/i);
if (m) reset = m[1].trim();
if (LIMIT.test(hay) && (!result || result.is_error || /limit/i.test(resText))) kind = 'usage_limit';
else if (!result) kind = code === 0 && NET.test(tail) ? 'network' : 'interrupted';
else if (result.is_error && AUTH.test(hay)) kind = 'auth';
else if (result.is_error && NET.test(hay)) kind = 'network';
else if (code === 143 || code === 130) kind = 'interrupted';
detail = (resText || tail).replace(/\s+/g, ' ').slice(0, 200);
console.log(JSON.stringify({ kind, sid, reset, detail }));
