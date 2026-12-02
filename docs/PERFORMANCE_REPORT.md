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
