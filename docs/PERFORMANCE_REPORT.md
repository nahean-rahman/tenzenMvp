# Performance report
<!-- TEMPLATE -->
Owner: performance. Remove the TEMPLATE marker only when this file holds real content (see the docs-sync skill).

| Date | Commit | URL | Page | Perf (mobile) | Perf (desktop) | A11y | LCP | CLS | INP |
|---|---|---|---|---|---|---|---|---|---|
## API latency (p95) with seeded volume

### M2 catalog and search (T2-10, backend measurement, 30 Nov 2026, commit 08d0d80)
Method: route handlers called in-process (the API test harness) against a fresh local PostgreSQL 16 database (embedded cluster, `scripts/with-db.mjs`) with all migrations and the full seed (`pnpm db:seed`: 39 approved products, 14 active suppliers); 10 warm-up calls, then 200 calls per endpoint (CATL-01: 100 / 50) cycling through 15 search terms (incl. synonyms and a misspelling) and 10 filter / sort / page combinations; each call from a fresh client IP. "Server" is the handler's own `Server-Timing: app;dur=…` (ADR-006 §10, warm database, cold starts excluded); "wall" adds the route wrapper (rate-limit upsert, validation). Machine: Apple M4 laptop; Neon staging will be slower per round trip, so these numbers bound the query cost, not the staging network. Second run: the same plus 5,000 synthetic approved products cloned from the seed, `ANALYZE products`.

| Endpoint | Budget p95 (ADR-006) | Seed: server p95 / wall p95 / max (ms) | 5,039 products: server p95 / wall p95 / max (ms) | Within budget |
|---|---|---|---|---|
| SRCH-01 suggest | ≤ 150 | 3.7 / 4.0 / 6.3 | 17.3 / 17.6 / 19.8 | yes |
| CATL-02 results + facets | ≤ 300 | 3.9 / 4.1 / 4.7 | 28.9 / 29.2 / 33.2 | yes |
| CATL-05 results + facets | ≤ 300 | 3.3 / 3.5 / 4.0 | 11.3 / 11.6 / 22.2 | yes |
| CATL-03 product detail | ≤ 200 | 1.6 / 1.8 / 2.3 | 4.3 / 4.6 / 5.6 | yes |
| CATL-06 supplier profile | ≤ 200 | 2.9 / 3.0 / 3.5 | not re-run (supplier count unchanged) | yes |
| CATL-01 home (no budget set) | — | 3.2 / 3.4 / 4.1 | 8.2 / 8.5 / 8.8 | — |

Not measured here: the sitemap segment budget (≤ 2 s; the sitemap route is T2-26), the Neon staging round trip and cold starts (KNOWN_ISSUES), and EXPLAIN plans at 5,000 products (performance lane, DATABASE_SCHEMA "Search design").
