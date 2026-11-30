#!/usr/bin/env node
// Seconds to wait until a usage-limit reset, from Claude Code's message text, e.g.
//   "3:45pm"  "Mon 12:00am"  "3pm (Asia/Dhaka)"  "Dec 5, 9:00am"
// Uses the machine's local time zone (Claude Code prints reset times in local time).
// Adds a 3-minute buffer. Unparsable → 1800 (30 min). Capped at 8 days.
// Usage: node scripts/reset-wait.mjs "<text>" [nowEpochMs]
const text = (process.argv[2] || '').toLowerCase();
const now = new Date(Number(process.argv[3]) || Date.now());
const BUF = 180, FALLBACK = 1800, CAP = 8 * 86400;
const t = text.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
if (!t) { console.log(FALLBACK); process.exit(0); }
let h = Number(t[1]); const min = Number(t[2] || 0); const ap = t[3];
if (ap === 'pm' && h < 12) h += 12;
if (ap === 'am' && h === 12) h = 0;
if (h > 23 || min > 59) { console.log(FALLBACK); process.exit(0); }
const target = new Date(now); target.setSeconds(0, 0); target.setHours(h, min);
const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const wd = days.findIndex((d) => new RegExp('\\b' + d).test(text));
const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const mo = months.findIndex((d) => new RegExp('\\b' + d).test(text));
const dm = text.match(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/);
if (mo >= 0 && dm) {
  target.setMonth(mo, Number(dm[1]));
  if (target <= now) target.setFullYear(target.getFullYear() + 1);
} else if (wd >= 0) {
  let add = (wd - target.getDay() + 7) % 7;
  target.setDate(target.getDate() + add);
  if (target <= now) target.setDate(target.getDate() + 7);
} else if (target <= now) target.setDate(target.getDate() + 1);
const secs = Math.round((target - now) / 1000) + BUF;
console.log(Math.min(Math.max(secs, 60), CAP));
