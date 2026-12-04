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
