# M2 performance review

Agent: performance (read-only). First review at `5ef8514` (BLOCKING=2), re-checked at `6134944`, `a2ff242` and `54c1516` on 30 Nov 2026. Same method throughout: detached worktree, `next build` + `next start` on 7431, throwaway embedded PostgreSQL 16 (54472), seed cloned to 5,031 approved products (49,959 for S2), Lighthouse 13.6.0 mobile (375×812, DPR 2, simulated throttling), Playwright layout-shift observer at 375/768 (4× CPU, 150 ms), Server-Timing p50/p95 over 40 calls, `log_statement`, a held table lock for the timeout backstop. Host: Apple-silicon Mac with another agent's e2e run active part of the time (timings noisier). Only own PIDs killed; worktree and DB removed.

Commits measured: B1/B2/CLS at `54c1516` (includes `79ebf8a` and the S7 KNOWN_ISSUES entry); client JS and PDP/profile/collection Lighthouse at `a2ff242` (the `48134ae` revert); server timings, statement counts and the backstop at `6134944`. No timed server code changed between those commits.

## Re-check results

### Lighthouse mobile (5,031 products)
| Page | First review | a2ff242 | 54c1516 | LCP | CLS |
|---|---|---|---|---|---|
| `/search?q=jute` | 81/80/80 | 81/81/81 | **93/87/87** (median 87) | 3.2–4.1 s | 0.001–0.007 |
| `/search?q=cotton bath towel` | — | 87 | 85/87/84 (median 85) | 4.1–4.5 s | 0.007 |
| `/suppliers` | 84/83/81 | 83/83/85/87/85 | **85/92/85** (median 85) | 3.4–4.3 s | 0.001 |
| PDP `…-PRD-5602` | 87/86/86 | 86 (6134944: 86/100/100) | — | 1.2–4.2 s | 0 |
| `/s/ananta-apparels-SUP-1002` | 86/85/85 | 85 (6134944: 87/92/87) | — | 3.3–4.3 s | 0 |
| `/collections/eco-jute-essentials` | 86/86/93 | 93 (6134944: 89/89/87) | — | 3.3–4.1 s | 0 |

Accessibility 100 on every run; the LCP-image discoverable / `fetchpriority=high` check passes on every page; unused JS still ~105–122 KB per page.

### CLS (observer, 54c1516)
| Page | 375 | 768 | Before (a2ff242, 375) |
|---|---|---|---|
| `/search?q=jute` | **0.007** | 0.005 | 0.145 |
| `/search?q=jute&type=suppliers` | 0.032 | 0.028 | 0.033 |

The subline slot (`min-h-18 md:min-h-12`) now holds the 72 px / 48 px subline including the synonym line. The ~0.03 on the Suppliers tab is N8.

### Client JS (gzip, all scripts)
| Route | First review | 6134944 (sideEffects) | a2ff242 (reverted) |
|---|---|---|---|
| `/` | 367 KB | 351 KB | 364 KB |
| `/search?q=jute` | 370 KB | 353 KB | 365 KB |
| `/suppliers` | 368 KB | 352 KB | 365 KB |
| PDP | 365 KB | 350 KB | 363 KB |
| Profile / collection | — | 349 / 349 KB | 363 / 362 KB |
| `/c/garments-textiles` | — | 352 KB | 365 KB |
| Largest shared chunk | 510 raw / 143 gzip | 442 / 132 | 511 / 146 |

### Server timing at 49,959 (p50 / p95 ms, 6134944)
| Endpoint | Budget | First review | Re-check |
|---|---|---|---|
| CATL-02 browse all | 300 | 236 / **373** | 39 / 41 cached; 241–247 on a cache miss (once per 60 s) |
| CATL-02 `category=garments-textiles` | 300 | 153 / 158 | 63 / 66 |
| CATL-02 `q=jute` / `jutte` / `cotton bath towel` | 300 | 61/66 · 59/60 · 39/40 | 65/67 · 75/95 · 58/81 |
| CATL-02 `q=towel&page=40` | 300 | 33 / 34 | 38 / 79 |
| SRCH-01 `jut` / `cotton to` | 150 | 44/47 · 75/79 | 47–48/51–67 · 123–126/133–167 |
| CATL-05 · CATL-01 | 300 | 59/62 · 44/46 | 64/69 · 50/52 |

At 5,031 under host load every endpoint was 25–55 ms p50, < 90 ms p95. SSR at 49,959: `/search` (no q) 53/55 ms (was 254/270); `/c/garments-textiles` 199/417 (was 459/553); `/search?q=jute` 74/77; `/` 53/57.

### Statements per request (5,031, warm)
`/` 53 → 40; `/search?q=jute` 43 → 29; `/c/garments-textiles` 64 → 43; PDP 50; SRCH-01 keystroke 46 → 35–37. Category-count `GROUP BY` once per request (was up to 3).

### Statement-timeout backstop
With an `ACCESS EXCLUSIVE` lock held on `supplier_companies`, Prisma statements outside `timed()` were cancelled with 57014 (one exactly 5.0 s after it started); the page returned 500 after 13 s (sequential statements each waiting up to the limit). `timed()` sets both settings in one `set_config` round trip. Works on a direct connection; on staging the session `SET` goes through Neon's pooler (PgBouncer, transaction mode) and may not apply — inferred, not tested; logged as Perf S7 in `docs/KNOWN_ISSUES.md` (54c1516).

### Findings: before and after
| ID | Was | After | Status |
|---|---|---|---|
| B1 | blocking | dc6544c: LCP image eager + high priority, 2 lines reserved (still CLS 0.145 with the synonym line). 79ebf8a: `min-h-18 md:min-h-12`; the @WF-003 test also loads `q=jute`. At 54c1516: 93/87/87, CLS 0.007 (375) / 0.005 (768). | **closed** |
| B2 | blocking | First 3 covers eager + high priority; 54c1516 85/92/85, LCP 3.4–4.3 s. | **closed, at the line** (staging TTFB and S1 could tip it) |
| S1 | should-fix | Inquiry modal lazy (29649bf); `sideEffects` (48134ae, −15 KB) reverted in a2ff242 (CSP eval). 362–365 KB gzip; Zod and unrelated schemas still in the shared chunk; no CI bundle budget. | **open (partial)** |
| S2 | should-fix | See server timing. | **closed** |
| S3 | should-fix | 1× per request; fewer statements. | **closed** |
| S4 | should-fix | Logged in KNOWN_ISSUES and as T3-PERF-S4 (d0cb482) by CTO decision. | **deferred to M3** |
| S5 | should-fix | 5 s backstop works locally. | **closed locally** (staging caveat S7) |
| S6 | should-fix | Priority check passes on PDP, profile, collection. | **closed** |
| N2 | nit | One `set_config` round trip. | **closed** |
| N1, N3–N6 | nit | Not in scope of the fix commits. | unchanged |

### New findings
| ID | Severity | Where | Evidence | Fix |
|---|---|---|---|---|
| S7 | should-fix (logged, 54c1516) | `packages/db/src/index.ts` `createDbWithTimeout` | Session `SET` on connect; staging uses Neon's pooled URL (transaction mode). Not testable here. | Before production: role/database-level `statement_timeout` in a migration (migrations on the unpooled URL set their own), or `SET LOCAL` per transaction; verify on staging. |
| N7 | nit | `services/catalog/suggest.ts` → `productTotalFor` | SRCH-01 `cotton to` at 49,959: 123–126 / 133–167 ms vs 150 ms budget (was 75/79; SQL unchanged, likely host variance). 5,031: ~54/86. | Count-only CTE for totals. |
| N8 | nit | `search/page.tsx` `SaveSearch` in `Suspense fallback={null}` | Suppliers tab CLS 0.032 (375) / 0.028 (768): tabs move 40–44 px when Save This Search streams in. Under 0.1. | `min-h-11` on the action row or a same-size fallback. |

### Not measured
Neon staging (pooler behaviour for S7, round trips, cold starts); Lighthouse desktop in the re-check (previously 97–100); dashboards (outside M2).

---

## First review (5ef8514)

Agent: performance (read-only) · Date: 30 Nov 2026 · Commit `5ef8514` (`m2-discovery`), compared with `develop`.

## Method
Detached worktree, `next build` + `next start` on port 7430 (APP_ENV=test), throwaway embedded PostgreSQL 16 (port 54471), migrated and seeded. Volumes: seed (39 approved products, 21 suppliers); 5,031 approved products (synthetic clones with images, ANALYZE); 49,959 products (scaling projection). Tools: `auto_explain`, `log_statement`, Lighthouse 13.6.0 headless (mobile 375×812 DPR 2 simulated throttling; desktop preset), Playwright layout-shift observer at 375 (4× CPU, 150 ms latency), `develop` built the same way for bundle comparison. Apple silicon Mac; Neon Free (0.25 CU, iad1) staging will be slower per query. Worktrees, server and DB removed afterwards.

## Measurements

### Lighthouse (localhost, 5,031 products)
| Page | Mobile perf (runs) | Desktop | A11y | Mobile LCP | Mobile CLS |
|---|---|---|---|---|---|
| `/` | 100 | 100 | 100 | 0.9 s | 0 |
| `/search?q=jute` | **80** (81/80/80) | 97 | 100 | 4.2 s | **0.15** |
| `/c/garments-textiles` | 100 | 99 | 100 | 0.9 s | 0 |
| `/c/garments-textiles/knitwear` | 100 | 99 | 100 | 0.9 s | 0 |
| PDP `/p/…-PRD-5602` | 86 (87/86/86) | 99 | 100 | 4.2 s | 0 |
| `/suppliers` | **83** (84/83/81) | 98 | 100 | 4.7 s | 0.009 |
| `/s/ananta-apparels-SUP-1002` | 85 (86/85/85) | 99 | 100 | 4.3 s | 0 |
| `/collections/eco-jute-essentials` | 86 (86/86/93) | 99 | 100 | 4.2 s | 0 |
| `/suppliers/featured` | 100 | 100 | 100 | 0.8 s | 0 |

Image-LCP pages score 80–86 on mobile; text-LCP pages score 100.

### Server timing (p50 / p95 ms, 40 calls after warm-up)
| Endpoint | Budget | 5,031 | 49,959 |
|---|---|---|---|
| CATL-02 `q=jute` | 300 | 18.8 / 28.5 | 61.0 / 65.9 |
| CATL-02 `q=jutte` | 300 | 9.3 / 10.4 | 59.2 / 60.4 |
| CATL-02 `q=cotton bath towel` | 300 | 8.2 / 9.3 | 38.6 / 40.0 |
| CATL-02 browse all | 300 | 24.4 / 25.1 | 236.4 / **373.0** |
| CATL-02 `category=garments-textiles` | 300 | 16.1 / 17.4 | 153.0 / 157.8 |
| CATL-02 `q=towel&page=40` | 300 | — | 32.9 / 34.4 |
| SRCH-01 `jut` / `cotton to` | 150 | 13.9 / 15.3 · 20.7 / 22.7 | 44.1 / 47.1 · 75.3 / 78.5 |
| CATL-05 suppliers | 300 | 7.7 / 8.3 | 59.4 / 61.9 |
| CATL-03 / CATL-06 | 200 | 2.9 / 3.1 · 4.3 / 4.8 | 19.0 / 33.5 · 18.9 / 19.9 |
| CATL-01 home | — | 6.1 / 7.1 | 43.5 / 45.5 |

SSR page download p50/p95: `/` 16/23 ms (74/82 at 49,959); `/search?q=jute` 28/29 (97/112); `/c/garments-textiles` 49/100 (459/553); `/search` no q — (254/270); PDP 16/21 (31/32). Sitemap segments at 49,959: `products-0.xml` (10,000 URLs, 1.4 MB) 38 ms, `products-4.xml` 60 ms (budget 2 s), `s-maxage=3600`. Load test, 10 clients × 10 s at 5,031: `/search` 67 req/s p95 189 ms; `/c/…` 82 req/s p95 138 ms; PDP 147 req/s p95 77 ms; `/` 109 req/s p95 106 ms; no errors.

Index use: at 49,959 the text predicate uses `BitmapOr(products_search_vector_idx, products_name_idx)` (2.9 ms, 6,405 rows); seq scan at 5,031 (21 ms, harmless); category filters use `products_category_id_status_idx`; OFFSET bounded (≤ 4,752).

Client JS (gzip): `/` 13 scripts 367 KB (develop 327 KB); `/search` 370 KB; `/suppliers` 368 KB; PDP 365 KB. Largest shared chunk 438 → 510 KB raw (143 KB gzip). Lighthouse: ~104 KB unused JS, 450–600 ms LCP saving.

## Findings

| ID | Severity | Where | Measurement | Fix |
|---|---|---|---|---|
| B1 | blocking | `apps/web/src/app/(marketplace)/search/page.tsx:151` (Subline Suspense fallback `h-6`); `packages/ui/src/components/discovery-cards.tsx:276-279` (card `<img loading="lazy">`) | `/search` mobile 81/80/80, LCP 4.2 s, CLS 0.15 (desktop CLS 0.093). One shift of 0.150 at ~700 ms when the streamed Subline replaces its 24 px skeleton (+48 px). LCP element is the first card image, lazy with no priority. | Fallback height matching the streamed content at 375 (`min-h-12`) or render the count outside Suspense; first row of cards `loading="eager"` + `fetchPriority="high"` via a `priority` prop on `ProductCard`. |
| B2 | blocking | `packages/ui/src/components/discovery-cards.tsx:579` (supplier cover `loading="lazy"`) | `/suppliers` mobile 84/83/81, LCP 4.5–5.1 s; LCP element is the first supplier cover. | First visible cover eager + `fetchPriority="high"`; do S1 to protect the margin (PDP 86, profile 85, collection 86 sit at the line; staging TTFB is higher). |
| S1 | should-fix | `packages/shared/src/index.ts:2-20` (side-effect `zod-config` import, re-exports all schemas); `packages/ui/src/index.ts` (+62 exports); client islands e.g. `components/discovery/search-results.tsx:5-14` | Shared chunk 510 KB raw on every route, containing Zod and unrelated schemas ("IBAN", "routing", "bank", "ticket" ×52) and every Radix dialog. | Subpath imports in client components; `"sideEffects": ["./src/zod-config.ts"]`; `next/dynamic` for the inquiry modal and search overlay; CI bundle budget (e.g. 300 KB gzip per route). |
| S2 | should-fix | `apps/web/src/server/services/catalog/product-search.ts:150, 215-233, 280-294` | At 49,959, `/c/garments-textiles` facets materialise all public rows then filter per arm (255 ms); CATL-02 with category 153 ms p50; browse-all 236 p50 / **373 p95** (> 300 ms ADR-006 budget). Fine at 5,031. | Move the selected category's subtree into `always`; for browse-all, reuse tree counts or cache that facet response ~60 s. |
| S3 | should-fix | `services/catalog/categories.ts:46-55`; `components/shell/session.ts:43` → `catalog-config.ts:78`; `server/seo/not-found-probe.ts:64`; `services/catalog/deps.ts:14-20` | Full-catalogue `GROUP BY category_id` up to 3× per request; `/c/…` 64 statements (3 counts, 7 visibility reads); `/` 53; `/search` 43; each SRCH-01 keystroke 46. Count 15.6 ms p50 at 49,959. | Counts-free tree in the 404 probe; React `cache()` around `loadVisibility` and `loadPublicCategoryTree`; optional 30–60 s TTL on counts only. |
| S4 | should-fix | `apps/web/src/server/images/reencode.ts:40-47`; `packages/shared/src/uploads.ts:9,324`; `apps/web/src/components/discovery/public-image.tsx:4-6` | Images re-encoded at original size (up to 10 MB), no `srcset`/`sizes`; seed images are tiny synthetic PNGs so Lighthouse doesn't show it. Real photos would be > 10× the needed bytes in 164 px cards. | Renditions at upload (320/640/1200 WebP) served with `srcset`/`sizes`; original for PDP zoom only. |
| S5 | should-fix | `services/catalog/home.ts:27-32, 71-87, 138-151`; `services/catalog/detail.ts:294-311`; `services/catalog/cards.ts:132-136,176`; `server/db.ts:5-7` | Public reads outside `timed()` have no statement timeout; no connection-level backstop. | Connection-level `statement_timeout` (e.g. 5 s) backstop; keep `timed()` for the 2 s search budget. |
| S6 | should-fix | `packages/ui/src/components/product-detail.tsx:152`; supplier profile cover; collection banner | Lighthouse "fetchpriority=high" check fails on PDP / profile / collection (86/85/86, LCP 4.2–4.3 s). | `fetchPriority="high"` (optional preload). |
| N1 | nit | `services/catalog/home.ts:71-73` | 6 separate hub counts (~43 ms at 49,959). | One `GROUP BY s.district`. |
| N2 | nit | `services/catalog/timed.ts:11-18` | 5 round trips per timed statement; suggest holds 5 pool connections per keystroke. | One `SELECT set_config(...), set_config(...)`. |
| N3 | nit | `services/saved-search-alerts.ts:66` | Cron builds full cards only to read `publishedAt`. | Lean id + `published_at` query. |
| N4 | nit | `components/discovery/search-results.tsx` | Card data in HTML and RSC payload (`/suppliers` 343 KB HTML). | Server-component cards; hydrate only buttons. |
| N5 | nit | `/sample/*.svg`, UPL-09 responses | Banners `max-age=0`; UPL-09 carries Next `Vary` headers. | Long max-age; strip `Vary` on UPL-09. |
| N6 | nit | `services/catalog/product-search.ts:303-306` | `base` CTE computed twice per search. | Acceptable at V1 volume. |

## Not measured
Neon staging round trips and cold starts (excluded by ADR-006, in KNOWN_ISSUES); Lighthouse on staging (behind Vercel Authentication); buyer/supplier/admin dashboards (outside M2 public scope); supplier search at volume (21 suppliers).

PERF (first review): BLOCKING=2 SHOULD_FIX=6

PERF: BLOCKING=0 SHOULD_FIX=2
BLOCKING=0
