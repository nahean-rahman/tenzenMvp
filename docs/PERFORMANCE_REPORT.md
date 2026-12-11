# Performance report
Owner: performance. M6 sections written 5 Dec 2026 (tech-writer, T6-24) from the `lighthouse-staging.yml` run logs and `docs/reviews/M6/performance.md`; the six-page gate runs (47480643027, 47495601048, and the final run 47521248246) were added 5 Dec 2026 for the M6 release docs from their run logs (`gh run view --log`); the post-merge `develop` run 47571452831 was added 6 Dec 2026 from the CTO's run evidence. Only runs that actually happened are listed.

**Targets (GOALS §M6):** Lighthouse on the homepage, search, product detail and buyer dashboard with performance ≥ 85 and accessibility ≥ 95. The CI gate (`scripts/lighthouse-staging.mjs`) applies the same bar to the mobile median of 3 runs. Since `487066a` (performance P2) it also covers the supplier and admin dashboards.

## Lighthouse on staging (M6)

### Final gate result (M6 release, `develop` after the merge)
`lighthouse-staging.yml` run **47571452831** (5 Dec 2026 UTC, `develop` at `6dbf8c5` after the M6 merge, PR #46, staging URL and DB), mobile median of 3 runs: **`LIGHTHOUSE GATE: PASS`**. Gate thresholds: performance ≥ 85 and accessibility ≥ 95 on every page. History: the pre-merge run 47521248246 (m6 preview, `ffffa5a`; home 100, the other pages the same as below) and the earlier runs 47495601048 (`d53f660`) and 47480643027 (`68b74b7`, after the `63f04f5` admin fix) also passed every page.

| Page | Perf (mobile median) | A11y | Gate |
|---|---|---|---|
| home `/` | 99 | 100 | pass |
| search `/search?q=jute` | 97 | 100 | pass |
| product PRD-5203 (`/p/men-s-cotton-pique-polo-shirt-220-gsm-PRD-5203`) | 98 | 100 | pass |
| buyer dashboard `/buyer` | 99 | 100 | pass |
| supplier dashboard `/supplier` | 100 | 100 | pass |
| admin dashboard `/admin` | 96 | 100 | pass |

### Run history
How it runs: `lighthouse-staging.yml` runs on every successful Vercel deployment of `develop` or an `m<N>-*` branch (`deployment_status`), against that deployment's URL. It uses Lighthouse 13.7.0 with mobile simulated throttling (the gate, median of 3) and the desktop preset (informational), and passes the Vercel automation bypass. The table lists the mobile median. A11y is the same on mobile and desktop. Best practices (BP) is 100 on every page from run 47434731424 on (it was 77 in the baseline). SEO is 54–69 by design, because staging is noindex. The run log has no LCP, CLS or INP values, so they are left out, except the baseline search LCP that the performance review read from the report.

| Date (UTC) | Run | Commit | Page | Perf mobile (runs) | Perf desktop | A11y | Gate |
|---|---|---|---|---|---|---|---|
| 4 Dec 2026 | 47415454599 (T6-20 baseline) | `6fc25a9` | home `/` | 100 (100/100/100) | 100 | 100 | pass |
| 4 Dec 2026 | 47415454599 | `6fc25a9` | search `/search?q=jute` | **85** (85/85/96); simulated LCP 4.4 s | 100 | 100 | pass (at the bar) |
| 4 Dec 2026 | 47415454599 | `6fc25a9` | product `…-PRD-5203` | 100 | 100 | 100 | pass |
| 4 Dec 2026 | 47415454599 | `6fc25a9` | buyer `/buyer` | 100 | 100 | 100 | pass |
| 4 Dec 2026 | 47434731424 (after T6-10) | `738ac60` | home | 98 (97/98/99) | 100 | 100 | pass |
| 4 Dec 2026 | 47434731424 | `738ac60` | search | 96 (94/96/98) | 100 | 100 | pass |
| 4 Dec 2026 | 47434731424 | `738ac60` | product | 97 (94/97/97) | 100 | 100 | pass |
| 4 Dec 2026 | 47434731424 | `738ac60` | buyer | 94 (93/94/96) | 100 | 100 | pass |
| 4 Dec 2026 | 47440649546 (6 pages, P2) | `277b651` | home / search / product / buyer | 99 / 96 / 98 / 97 | 100 each | 100 | pass |
| 4 Dec 2026 | 47440649546 | `277b651` | supplier `/supplier` | 90 (90/90/92) | 99 | 100 | pass |
| 4 Dec 2026 | 47440649546 | `277b651` | admin `/admin` | **82** (80/82/82) | 100 | 100 | **FAIL** |
| 5 Dec 2026 | 47459075411 | `38414f8` | admin (other five pages pass: 98 / 96 / 95 / 96 / 91) | **76** (75/76/79) | 100 | 100 | **FAIL** |
| 5 Dec 2026 | 47459691817 | `7a8b6e3` | admin (others: 99 / 97 / 99 / 99 / 94) | **80** (79/80/80) | 100 | 100 | **FAIL** |
| 5 Dec 2026 | 47459923901 | `9038e94` | admin (others: 100 / 95 / 99 / 98 / 91) | 87 (84/87/87) | 100 | 100 | pass |
| 5 Dec 2026 | 47480643027 (after `63f04f5`) | `68b74b7` | home / search / product / buyer / supplier / admin | 100 / 96 / 98 / 99 / 100 / 97 (admin runs 96/97/98) | 100 each | 100 | pass |
| 5 Dec 2026 | 47495601048 | `d53f660` | home / search / product / buyer / supplier / admin | 99 / 96 / 97 / 99 / 100 / 96 (admin runs 94/96/97) | 100 each | 100 | pass (`LIGHTHOUSE GATE: PASS`) |
| 5 Dec 2026 | 47521248246 (final pre-merge gate) | `ffffa5a` | home / search / product / buyer / supplier / admin | 100 / 97 / 98 / 99 / 100 / 96 | — | 100 | **pass** (`LIGHTHOUSE GATE: PASS`) |
| 5 Dec 2026 | 47571452831 (`develop`, after the M6 merge) | `6dbf8c5` | home / search / product / buyer / supplier / admin | 99 / 97 / 98 / 99 / 100 / 96 | — | 100 | **pass** (`LIGHTHOUSE GATE: PASS`) |

**What changed between the baseline and run 47434731424 (T6-10).**
- The search card images used absolute URLs on the deployment's alias host. That host redirected through Vercel Authentication, which cost a cross-origin redirect per image and the 77 best-practices score.
- `4358a1f` made the public file URLs root-relative (same origin as the page), and `0ae4afe` emphasised the query at weight 600, which the page has already loaded (Inter 700 is no longer fetched).
- Search went from 85 to 96 and best practices from 77 to 100. The search LCP is still the first card image. Its remaining render delay comes from React's batched reveal of streamed Suspense content (KNOWN_ISSUES "Search LCP render delay").

**Admin dashboard (WF-058).**
- With the gate extended to six pages, the admin dashboard measured 76–87 on staging in four runs (median per run). The bar is 85, so it failed three of the four runs.
- Cause (`63f04f5`): the "Amounts are hidden for your role" notice was inserted above the KPI tiles only after ADASH-01 answered. On simulated mobile it became the LCP element (4.2 s) and pushed the tiles down (CLS 0.113).
- `63f04f5` renders the notice and the masked card in the first HTML. It does the same for the WF-035 supplier heading, whose LCP waited for SUP-05.
- Local production build after the fix (3 mobile runs each, from the commit): admin 82/83/83 → 100/100/100, supplier 88/88/89 → 100/100/100.
- **Confirmed on staging:** after `63f04f5` the admin dashboard measured 97 (run 47480643027, `68b74b7`), 96 (run 47495601048, `d53f660`), 96 (run 47521248246, `ffffa5a`) and 96 on `develop` (run 47571452831, `6dbf8c5`), and the supplier dashboard 100 in all four. The six-page gate passed all four runs. The four GOALS pages (home, search, product, buyer) passed every staging run.

## API latency (M6 re-check, ADR-006 budgets)
Source: `docs/reviews/M6/performance.md` (performance review, 5 Dec 2026, at `738ac60`). Setup: local throwaway DB from `scripts/with-db.mjs` with 5,045 products, 200 calls per endpoint, server time from `Server-Timing`.

| Endpoint | Budget p95 (ms) | Server p50 / p95 (ms) | Within budget |
|---|---|---|---|
| CATL-02 search with `q` + facets | ≤ 300 | 20.1 / 29.8 | yes |
| CATL-02 browse + facets | ≤ 300 | 13.3 / 28.8 | yes |
| SRCH-01 suggest | ≤ 150 | 17.1 / 29.2 | yes |

Other M6 measurements:
- 7 performance-related API test files, 45 tests, all passing.
- The streamed CSV export handles 50k rows in 400 ms with bounded memory.
- CRON-10 uses an index and is bounded (5,000-row batches).
- LIKE escaping (`50a85c6`) does not stop the indexes from being used.
- The 5 s role-level `statement_timeout` (T6-08) leaves migrations, the seed and the cron, export and purge statements unaffected (migrations and the seed opt out; the others are short and bounded).

Fixed after the review (T6-22):
- P1: the STL-10 XLSX is streamed as a deflated zip (`7cdc3b0`). Before, a 50k-row file was 58 MB and exceeded Vercel's 4.5 MB response limit at about 3,900 rows.
- P3: the seed and the backfill run on the unpooled URL (`e8ab3fb`).
- P4: index `payments (cleared_at, id)` (`e917465`).

Still open: P5, the staging DB collation check for the prefix btree scans (KNOWN_ISSUES). Not measured: the latency of the Neon staging round trip under load.

## Bundle budget (M6)
`node scripts/bundle-budget.mjs`: **PASS** at the M6 performance review (`738ac60`): `/` 264.2 / 295 KB, `/search` 275.1 / 300 KB, PDP 275.5 / 305 KB (gzip first-load JS / budget). The Turbopack `minChunkSize` 10 KB setting is kept (T6-10; KNOWN_ISSUES).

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

## Image renditions (T4-F7, perf review M2 S4), 2 Dec 2026
Before = `2e97310` (no renditions; every UPL-09 image at its re-encoded original size). After = the T4-F7 code (contract 61a67e1, renditions 2bf7872, `srcset` / `sizes` on the pages 86b44f5), with the renditions created by the T4-F7 backfill CLI. The CLI run on this data scanned 196 public images, wrote 575 renditions and had 0 failures; that is the same output UPL-02 now writes at upload.

**Method.** This follows the M2/M3 performance reviews, in a throwaway detached worktree per build:
- **Build and data.** `next build` + `next start` (APP_ENV=test, before on port 3118, after on 3117), each on its own throwaway database from `scripts/with-db.mjs` on the local cluster (54329), migrated and seeded.
- **Real-size photos.** The seed's synthetic PNGs hide the cost, so before measuring, every public seed image (196: product images, supplier logo / cover / photos) was replaced in storage with a fictional camera-size photo, JPEG q88 mozjpeg as the L-2 re-encode writes it:
  - product and factory photos 3000×2250 px, 0.62 MB each;
  - covers 3200×800 px, 0.26 MB;
  - logos 800×800 px, 0.06 MB.
  These are a noise texture under a gradient. A real phone photo of the same size is usually 1–3 MB as JPEG and compresses less well as WebP, so the absolute "after" bytes below are optimistic and the "before" bytes are conservative.
- **Browser.** Playwright Chromium. Mobile is 375×812 at DPR 2 (the Lighthouse mobile viewport) with 4× CPU throttling and 150 ms latency at 1.6 Mbps down (Lighthouse slow-4G figures). Desktop is 1280×900 at DPR 1, unthrottled. The cache is disabled.
- **What is counted.** Image bytes are the transferred bytes of `/api/v1/files/*` responses (CDP `encodedDataLength`) up to network idle after load, without scrolling, like Lighthouse. LCP comes from a buffered `largest-contentful-paint` observer.
- **Runs.** 3 runs per page and mode; the median is reported.
- **Not measured.** Lighthouse itself was not run (no local copy, and none was installed for this task). The Apple-silicon host had other agents active part of the time. Worktrees, servers and databases were removed afterwards.

| Page | Mode | Image bytes before (files) | Image bytes after (files) | Change | LCP before | LCP after | LCP element after |
|---|---|---|---|---|---|---|---|
| `/` | mobile 375 | 355 KB (6) | 20 KB (6) | −94 % | 768 ms | 788 ms | H1 (text; unchanged) |
| `/` | desktop 1280 | 14,631 KB (33) | 81 KB (33) | −99.4 % | 52 ms | 48 ms | H1 |
| `/search?q=jute` | mobile 375 | 3,033 KB (5) | 21 KB (5) | −99.3 % | **16,344 ms** | **992 ms** | card image `?w=640` |
| `/search?q=jute` | desktop 1280 | 3,033 KB (5) | 11 KB (5) | −99.6 % | 344 ms | 344 ms | card image `?w=320` |
| PDP `/p/PRD-5203` | mobile 375 | 1,878 KB (4) | 16 KB (2) | −99.1 % | **12,252 ms** | **896 ms** | gallery `?w=1200` |
| PDP `/p/PRD-5203` | desktop 1280 | 6,122 KB (11) | 30 KB (12) | −99.5 % | 144 ms | 96 ms | gallery `?w=640` |
| `/s/x-SUP-1002` | mobile 375 | 2,742 KB (6) | 26 KB (6) | −99.1 % | **7,140 ms** | **840 ms** | cover `?w=1200` |
| `/s/x-SUP-1002` | desktop 1280 | 2,742 KB (6) | 18 KB (6) | −99.3 % | 76 ms | 76 ms | cover `?w=1200` |

**Findings.**
- **Card image at 375 px, the AC measure.** A 164–187 px product card downloaded the full 3000 px original before: 635 KB per card. After, it downloads the 640 px WebP rendition: about 4 KB with these synthetic photos. A real photo's 640 px WebP would typically be 30–60 KB, still over 10× smaller.
- **Which widths the browser picks.** At 375 px DPR 2, cards and supplier thumbnails pick `?w=640`, and the PDP gallery and supplier cover pick `?w=1200`. At 1280 px DPR 1, cards pick `?w=320`.
- **The original stays out of page loads.** No page loaded an original. The original is requested only by the WF-006 zoom dialog.
- **LCP.** On the three pages whose LCP element is an image (search, PDP, supplier profile), mobile LCP falls from 7–16 s to under 1 s. The homepage's LCP element is its H1, so its LCP is unchanged.
- **Fallback.** Images without renditions (not yet backfilled) keep working, because UPL-09 answers the original for `?w=`. The M2 marketplace e2e runs that way.

## Public first-load JS and Lighthouse (T4-F5, perf review M4 P1), 2 Dec 2026
Before = `05a7b81` (M4 as reviewed: `bundle-budget.mjs` failed on 7 of 7 routes). After = `670cae1` (bundle fix) + `a527e16` (SEO-M4-01 image URLs). `develop` numbers are the review's (`a5c064b`, same script).

**Method.** Same as the M4 performance review:
- **Build and data.** A throwaway detached worktree per build, `node scripts/with-db.mjs pnpm build`, then `next start` (APP_ENV=test, `MARKETING_MODE=off`): before on port 3962, after on 3963. Each server ran on its own throwaway database on the local cluster (54329), created, migrated and seeded by `with-db.mjs` and dropped by it at the end.
- **Bundle.** `node scripts/bundle-budget.mjs` (the CI job), plus the same build-manifest sum for some portal routes and marker strings to see which chunk holds what.
- **Lighthouse 13.6.0**, mobile (default simulated throttling), performance only, 5 runs per page, before and after interleaved on the same machine. Pages: `/`, `/search?q=jute`, PDP `…-PRD-5101`, supplier profile `/s/ananta-apparels-SUP-1002`.
- **Host.** Apple-silicon Mac, other agents active part of the time.

**What changed.**
- `@tenzen/ui` is side-effect free (`"sideEffects": ["**/*.css"]`). Barrel imports no longer pull the M4 order, shipment, document and dialog components into the shared chunk.
- `@tenzen/shared` is side-effect free except `zod-config.ts`. ID parsing, currencies, export markets and image rendition widths moved to Zod-free modules, so the public pages ship no Zod (about 31 KB gzip). Every schema module imports `zod-config` itself, so jitless mode is still set first (CSP e2e green).
- `PRIORITY_CARDS` moved out of the search-results island. The home, collection, not-found and supplier grids imported it from there, which pulled "Request order" and the buyer orders client into every page.
- "Request order" imports `request-order-api.ts` (ORD-01 only), not the full buyer orders client. The failure copy lives in `shell/api-failure.ts`. The inquiry client loads the upload helper on demand.
- The budgets were lowered to the new measurement plus about 12 KB of margin.

### First-load JS (gzip KB, `bundle-budget.mjs`)
| Route | `develop` | Before (`05a7b81`) | After (`a527e16`) | Budget before → after |
|---|---|---|---|---|
| `/` | 345.8 | 388.3 | **279.9** | 355 → 295 |
| `/search` | 347.0 | 389.8 | **284.1** | 360 → 300 |
| `/suppliers` | 346.7 | 388.9 | **279.4** | 360 → 295 |
| `/c/:category` | 346.5 | 389.0 | **281.9** | 360 → 295 |
| PDP | 344.9 | 396.7 | **288.8** | 365 → 305 |
| `/s/:slugId` | 344.4 | 383.4 | **282.4** | 355 → 295 |
| `/collections/:slug` | 344.2 | 386.5 | **279.1** | 355 → 295 |
| Result | — | **FAIL** (7 over) | **PASS** | — |

The portal routes shrink too: `/buyer` 387.1 → 272.8, `/buyer/orders/:id` 390.7 → 309.0, `/supplier/orders/:id` 393.5 → 362.6, `/admin/orders/:id` 384.5 → 302.5. No order lifecycle, shipment, document or delivery-dialog code and no orders client remain in any public route's chunks (checked by marker strings).

### Lighthouse mobile (performance score, 5 runs each)
| Page | Before (`05a7b81`) | Interim (`@tenzen/ui` + request-order split only) | After (final) | After median TBT / LCP |
|---|---|---|---|---|
| `/` | 100 ×5 | 100 ×5 | **100 ×5** | 12 ms / 0.94 s |
| `/search?q=jute` | 84 / 86 / 85 / 84 / 85 | 87 / 85 / 85 / 87 / 87 | **90 / 90 / 88 / 88 / 88** | 23 ms / 3.9 s |
| PDP `…-PRD-5101` | 84 / 84 / 84 / 83 / 92 | 85 / 85 / 86 / 86 / 84 | **88 / 88 / 88 / 88 / 88** | 7 ms / 3.9 s |
| `/s/ananta-apparels-SUP-1002` | 84 / 83 / 83 / 86 / 84 | 87 / 84 / 83 / 86 / 87 | **87 / 87 / 87 / 89 / 87** | 8 ms / 4.1 s |

- Every page is ≥ 85 in every final run. Before, the PDP and the supplier profile were below 85 in 4 of 5 runs.
- On the image-LCP pages, simulated LCP is close to all the bytes requested before LCP (JS, fonts, document) at the slow-4G rate. Removing about 108 KB gzip of JS brings it from 4.2–4.7 s down to 3.7–4.1 s. TBT fell from 44–102 ms to 4–24 ms.
- The interim build (before the `@tenzen/shared` change) still had PDP and profile runs at 83–84. Its run was interleaved with "before". In the final round the "before" server lost its throwaway database partway through (its pages answered 500), so only the "after" runs of that round are reported. Those runs used the final code before the rebase onto `f221c7d`. After the rebase, the bundle measured +0.2 KB.

**Checks.**
- `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` 1531/1531 at `a527e16`.
- e2e (throwaway worktree, `E2E_PORT=3964`, throwaway DB, 5 widths), covering `e2e/marketplace` (M2), `e2e/buyer/request-order.spec.ts`, `e2e/design-system` and `e2e/security/csp-nonce.spec.ts`: **970 passed, 0 failed, 200 skipped** (the existing width and once-only guards).
