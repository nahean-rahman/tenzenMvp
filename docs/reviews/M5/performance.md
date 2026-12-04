# M5 performance review — money, trust, support

Reviewer: `performance` subagent, 4 Dec 2026, at 24af895 (baseline develop 9b64784, CI run 47193958717). Worktree build + `scripts/bundle-budget.mjs`; throwaway volume DB (50k orders/payments, 802k audit rows, 402k notifications, 20–45k tickets) with service-level p50/p95, EXPLAIN ANALYZE, statement counts; CRON-07/08/clearance runs. Lighthouse not run (permission refused).

## Key measurements
Public first-load JS +8.2–8.3 KB gzip on every public route; PDP 305.8 KB vs 305 budget (FAIL). APIs at volume: ADASH-01 p95 86 ms, AUD-01 0.6 ms, PAY-04 13.5 ms, TKT-02 33–58 ms, SLA-01 81 ms at 20k / 366 ms at 45k tickets. Cron jobs bounded (slowest tx 239 ms).

## Findings
1. **BLOCKING (P1)** — Public first-load JS regression; PDP over budget → CI `bundle-budget` fails. Likely duplicated shell/footer/form chunks between `app/not-found` and `(marketplace)/layout`; no M5 UI in public chunks.
2. P2 — TKT-02 binds one parameter per at-risk ticket (`support/tickets.ts:95,182`, `sla-sql.ts:23-35`) → fails above ~32.7k.
3. P2 — `sla_asc` sorts an arbitrary 5,000-row slice (`tickets.ts:153-165`) → wrong order.
4. P2 — SLA-01 16 sequential queries + fetches every breached row (`support/dashboard.ts:105-124`).
5. P2 — AUD-03 export buffers whole CSV (8.4 MB / +188 MB RSS at 46k rows); Vercel 4.5 MB response limit.
6. P2 — AUD-01 public-id filter uses ILIKE, bypassing `audit_logs_entity_public_id_idx` (`audit-search.ts:66-71`).
7. P2 — ADASH-01 24 parallel queries, seq scans (notifications job_failed, orders accepted_at), open tickets loaded to JS.
8. P3 — TKT-02 8 sequential view counts; no `tickets(updated_at, id)` index.
9. Non-blocking — substring search scans (pg_trgm later).
10. Non-blocking — large M5 route bundles (zod chunk, `@tenzen/ui` barrel).

BLOCKING=1

## Fixes (T5-28) — performance re-check

Re-checked 4 Dec 2026 at 7d256c2 (worktree build + `node scripts/bundle-budget.mjs`):

```
route                        scripts    raw KB   gzip KB   budget
/                                 39     821.3     263.5      295
/search                           42     847.4     274.4      300
/suppliers                        40     829.6     267.0      295
/c/:category                      41     837.4     269.9      295
/p/:slugId (PDP)                  42     851.4     274.6      305
/s/:slugId (profile)              40     833.8     267.4      295
/collections/:slug                40     829.6     267.1      295
bundle-budget: PASS
```

| Finding | Status |
|---|---|
| 1 (P1, BLOCKING) public first-load JS | fixed in 409e694 (`experimental.turbopackChunking.minChunkSize: 10_000`); every public route below develop, PDP 274.6 KB |
| 2, 3, 8 TKT-02 | fixed in fe75b2b, c95a0e1 |
| 4 SLA-01 | fixed in 5af95c3 |
| 5 AUD-03 export | fixed in eae6cc7 (streamed); finance / user exports still buffered — KNOWN_ISSUES |
| 6 AUD-01 | fixed in 1b3273c (+ 85ee3be for lower-case pseudo-ids) |
| 7 ADASH-01 | fixed in c4f0349 + c95a0e1 indexes |
| 9, 10 | open, non-blocking |

BLOCKING=0
