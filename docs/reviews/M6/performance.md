# M6 performance review: hardening and staging

Reviewer: `performance` subagent, 5 Dec 2026, at `738ac60`. Read-only. Scratch harnesses used throwaway DBs from `scripts/with-db.mjs`.

## Lighthouse on staging (run 47434731424, head 738ac60, mobile median of 3)
| Page | Mobile perf (runs) | Desktop perf | A11y | BP | SEO | Gate |
|---|---|---|---|---|---|---|
| home `/` | 98 (97/98/99) | 100 | 100 | 100 | 69 | pass |
| search `/search?q=jute` | 96 (94/96/98) | 100 | 100 | 100 | 69 | pass |
| product `/p/…-PRD-5203` | 97 (94/97/97) | 100 | 100 | 100 | 69 | pass |
| buyer `/buyer` | 94 (93/94/96) | 100 | 100 | 100 | 58 | pass |

`LIGHTHOUSE GATE: PASS`.
- **Baseline (run 47415454599):** search mobile was 85, with a 4.4 s simulated LCP. The card images used cross-origin alias URLs that redirected through Vercel SSO.
- **After the fixes:** `4358a1f` (root-relative images) and `0ae4afe` (font weight) brought search to 96 and best-practices to 100.
- **SEO 58–69:** staging is noindex by design.

## API latency (ADR-006 budgets), local, 5,045 products, 200 calls per endpoint
| Endpoint | Budget p95 | Server p50 / p95 (ms) | Within |
|---|---|---|---|
| CATL-02 search with q + facets | ≤ 300 | 20.1 / 29.8 | yes |
| CATL-02 browse + facets | ≤ 300 | 13.3 / 28.8 | yes |
| SRCH-01 suggest | ≤ 150 | 17.1 / 29.2 | yes |

- **API tests:** 7 perf-related API files, 45 tests, all passing.
- **Bundle budget:** `scripts/bundle-budget.mjs` PASS: `/` 264.2 / 295 KB, `/search` 275.1 / 300, PDP 275.5 / 305.

## Areas reviewed
- **statement_timeout 5 s:** migrations opt out, and the cron, export and purge statements are short and bounded.
- **Streamed CSV:** 50k rows in 400 ms with bounded memory.
- **CRON-10:** uses an index and is bounded.
- **LIKE escaping:** index use is not defeated.

## Findings
| ID | Severity | File | Issue | Fix |
|---|---|---|---|---|
| P1 | SHOULD-FIX | `services/finance/reports.ts` | The STL-10 XLSX is built whole (58 MB at 50k rows), so it passes Vercel's 4.5 MB response limit at about 3,900 rows. | Stream a deflated zip. |
| P2 | SHOULD-FIX | `.github/workflows/lighthouse-staging.yml` | The supplier and admin dashboards are not measured. | Add them to the gate. |
| P3 | NIT | `scripts/vercel-build.sh` | The seed and backfill run on the pooled URL, so they get the 5 s limit. | Use DATABASE_URL_UNPOOLED. |
| P4 | NIT | Payment model | No index for the STL-10 clearances keyset. | `@@index([clearedAt, id])`. |
| P5 | NIT | `audit-search.ts:65`, `hs-codes.ts:58` | Prefix btree scans need a C-collation DB; staging's collation is unverified. | Check `datcollate` on staging. |

PERF: BLOCKING=0 SHOULD_FIX=2 NIT=3

## Fixes (T6-22)
| ID | State | Evidence |
|---|---|---|
| P1 | Fixed | `7cdc3b0`: STL-10 XLSX streamed as a deflated zip with data descriptors. |
| P2 | Fixed | `487066a`: `/supplier` (seed owner) and `/admin` (TSUP operations fixture with 2FA) added to the gate. Local mobile: supplier 100, admin 90. Admin is borderline; the staging numbers are recorded in PERFORMANCE_REPORT. |
| P3 | Fixed | `e8ab3fb` |
| P4 | Fixed | `e917465` (+ `7a8b6e3` schema test) |
| P5 | Open (NIT, KNOWN_ISSUES; needs a staging DB query by the founder) | — |

After fixes: PERF: BLOCKING=0 SHOULD_FIX=0 NIT=1
