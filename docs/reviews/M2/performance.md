# M2 performance review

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

PERF: BLOCKING=2 SHOULD_FIX=6
BLOCKING=2
