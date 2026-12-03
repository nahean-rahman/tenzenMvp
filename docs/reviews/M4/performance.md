# M4 performance review

Agent: performance (read-only) · Date: 2 Dec 2026 · Branch `m4-fulfilment`, measured at `f3b4352`. Baseline: `develop` at `a5c064b` (the M3 merge), built and served the same way.

Later commits up to `06ea830` (the T4-43 fixes) were read but not re-measured, with one exception. `123ffe5` (DB pool config) was re-checked for S7 with read-only queries.
- The other T4-43 commits change AORD-01 / SORD-01 to count the effective status (D12) and move the staff scope into `staffOrderScopeSql`. They keep the same CTE shape, so P2 and P3 still apply.
- They do not touch `packages/ui`, `request-order.ts` or `scripts/bundle-budget.json`, so P1 still applies.

## Method
- **Build and data**
  - Two detached worktrees in the scratchpad, one for M4 and one for `develop`. Each ran `pnpm build` and then `next start`: M4 on 3947 (a second instance on 3948 with a throwaway `CRON_SECRET` for the cron runs), `develop` on 3949.
  - Each used its own throwaway database on the local cluster (54329), created, migrated and seeded by `scripts/with-db.mjs`, and dropped by it at the end.
- **Synthetic trade volume** (SQL, fictional), cloned from the 22 seeded non-draft orders with every relation:

  | Rows | Count |
  |---|---|
  | Orders | 30,023 |
  | Order items | 90,023 (3 per order) |
  | Payments | 20,471 |
  | Shipments | 15,920 |
  | Shipment events | 95,970 |
  | Order events | 288,398 |

  - BUY-2001 has 7,504 orders and 4,434 shipments. SUP-1001 has 8,572 orders and 4,113 shipments.
  - Cron backlogs: 5,003 Pending Supplier Acceptance orders past their deadline (CRON-04) and 5,001 Delivered, unconfirmed, undisputed orders past `auto_confirm_due_at` (CRON-05).
  - For the S8 re-check: 10,000 live RFQs past their deadline, with 20,024 head quotations (CRON-03).
  - `ANALYZE` was run after loading.
- **Plans and statements.** Per database, `ALTER DATABASE … SET session_preload_libraries = auto_explain` (`log_min_duration = 0`, `log_analyze`) and `log_statement = all`. The shared cluster's log was sliced by byte offset and filtered to the throwaway database's backends.
  - The cluster has no `pg_stat_statements`, so statements are counted from `log_statement` lines. That count includes BEGIN/COMMIT and SET, as M3's count did.
  - Latency runs were made with both settings off.
- **API latency.** p50/p95 over 20 warm sequential calls per endpoint (plus 2 warm-ups), with real sessions: buyer Owner, supplier Owner, and Super Admin with TOTP.
- **Pages.**
  - Playwright layout-shift and LCP observers at 375 and 1280, with 4× CPU throttling and 150 ms latency, view + scroll.
  - Per view: `/api/v1` calls and statements (log slice).
- **Lighthouse 13.6.0**, mobile (simulated), 5 runs per page, M4 and `develop` interleaved on the same machine and the same seed.
- **Bundle.** `scripts/bundle-budget.mjs` on both builds, the same build-manifest sum for every M4 route, and marker strings to find which chunk holds which component.
- **Cron.** Each job is run through its route until drained. Write-transaction age is sampled every 10 ms from `pg_stat_activity`.
- **Image renditions (T4-F7).**
  - The seed images are tiny, so one product image original (PRD-5101) was replaced with a 3000 × 2250 test photo in the throwaway local storage.
  - Then the documented backfill (`backfill-cli.ts`) was run, and bytes per `?w=` were measured.
  - Image requests and `srcset` on public pages were recorded with Playwright at 375 (DPR 2) and 1280.
- **Host.** Apple-silicon Mac. Other agents were active part of the time.
- **Cleanup.** Only my own processes were stopped. Both worktrees were removed, and both throwaway databases were dropped by with-db. The scratchpad files are in my own `perf4/` folder.

## Measurements

### First-load JS (gzip KB, build-manifest sum; `bundle-budget.mjs`: **FAIL**, 7 of 7 routes over budget)
| Route | `develop` (M3) | M4 | Δ | Budget |
|---|---|---|---|---|
| `/` | 345.8 | **388.3** | +42.5 | 355 |
| `/search` | 347.0 | **389.7** | +42.7 | 360 |
| `/suppliers` | 346.7 | **388.9** | +42.2 | 360 |
| `/c/:category` | 346.5 | **389.0** | +42.5 | 360 |
| PDP | 344.9 | **396.7** | +51.8 | 365 |
| `/s/:slugId` | 344.4 | **383.3** | +38.9 | 355 |
| `/collections/:slug` | 344.2 | **386.4** | +42.2 | 355 |
| Largest shared chunk | 566.1 raw / 161.3 gzip | **635.4 raw / 179.2 gzip** | +17.9 gzip | — |

Where the +42 KB on `/` comes from (chunk diff of the two builds, identified by marker strings):
- **Shared chunk, +17.9 KB.** It now also holds the M4 DS components from the `@tenzen/ui` barrel: `ActivityTimeline` ("Changes to this order will appear here"), `DeliveryConfirmDialog`, `ShipmentTracker` ("Loading shipment", "Delivery confirmation"), `DocumentList`, `ShipmentEventFields` ("New estimated arrival"), the reason dialog and the order payment status. This is the open S1 mechanism: no `sideEffects` in `packages/ui`, and barrel imports.
- **New chunk `38c27v2p`, +6.9 KB.** It holds `OrderLifecycle` / `OrderLines` ("Order lifecycle", "This order has no items yet.") and loads on every public route.
- **The two inquiry/action chunks, 9.8 + 9.8 → 14.1 + 10.9 KB.** The same code is duplicated in two chunks, as in M3, and M4 adds `useRequestOrder`. `request-order.ts:13` imports `./api`, the whole buyer orders client (cancel, confirm-delivery, messages, reorder, documents …), so all of it ships to guests on the PDP and search.
- **Shell chunks, 2 × ~8.5 → 4 × 7–7.8 KB.** The header/menu code now appears in four chunks instead of two (`434ba…`, `253yed…`, `439q0…`, `28xb…`), with the new Orders / Shipments nav entries.

M4 portal routes (same method; no budget):

| Route | gzip KB |
|---|---|
| `/buyer` (was 335.9) | 387.1 |
| `/buyer/orders` | 381.8 |
| `/buyer/orders/:id` | 390.6 |
| `/buyer/orders/:id/confirmation` | 382.8 |
| `/buyer/orders/new` | 386.9 |
| `/buyer/shipments` and `/:id` | 385.0 |
| `/supplier` (was 342.9) | 381.8 |
| `/supplier/orders` | 382.0 |
| `/supplier/orders/:id` | 393.4 |
| `/supplier/shipments` | 385.7 |
| `/supplier/shipments/:id` | 386.5 |
| `/admin` (was 335.9) | 374.7 |
| `/admin/orders` | 383.0 |
| `/admin/orders/:id` | 384.5 |
| `/admin/orders/lifecycle` | 381.5 |
| `/admin/shipments` | 382.1 |
| `/admin/shipments/:id` | 390.5 |
| `/supplier/inquiries/:id` (was 350.9) | 396.8 |

### Lighthouse mobile (seed catalogue, localhost, 5 runs each, interleaved)
| Page | M4 runs | M4 median | `develop` runs | `develop` median |
|---|---|---|---|---|
| `/` | 100 ×5 | 100 | 100 ×5 | 100 |
| PDP `…-PRD-5101` | **83 / 83 / 83 / 84 / 84** | **83** | 85 / 85 / 85 / 85 / 91 | 85 |
| `/search?q=jute` | 84 / 84 / 85 / 85 / 85 | 85 | 85 / 85 / 85 / 86 / 87 | 85 |
| `/suppliers` | 84 / 85 / 85 / 85 / 86 | 85 | 83 / 85 / 86 / 86 / 86 | 86 |

- **PDP is below the ≥85 launch target in 5 of 5 runs** (it was 85 on `develop` in every run but one). `/search` is at 84 in 2 of 5.
- TBT roughly doubled on the PDP and `/search`: 59–108 ms against 48–94 ms on PDP, and 98–109 ms against 47–100 ms on search.
- "Unused JS" rose 9–10 KB per page (PDP 146 → 156 KB, search 140 → 150 KB). Total byte weight rose 9–16 KB, except `/suppliers` (smaller on M4 thanks to renditions).
- LCP on the image-LCP pages is 4.2–4.7 s on both builds. CLS is 0–0.028 on both.

### CLS / LCP (observer, 4× CPU, 150 ms latency, 375 / 1280)
- **Public pages with "Request order":** `/search?q=jute` 0.007 / 0.002 (guest and buyer), and the PDP 0.000 / 0.000 (guest and buyer).
- **Most M4 portal pages measure 0–0.007:** `/buyer/orders`, the order detail, `/buyer/shipments`, the shipment detail, `/buyer/orders/new`, `/supplier`, `/supplier/orders`, `/supplier/orders/:id`, `/supplier/shipments/:id`, `/admin/orders`, `/admin/orders/:id`, `/admin/orders/lifecycle`, `/admin/shipments` and `/admin/shipments/:id`.
- **Exceptions:**
  - `/supplier/shipments` (and `?tab=in_transit`): **0.066 at 375, 0.034 at 1280**, the same on every run (N14).
  - `/buyer` dashboard: 0.035 at 1280 (one dashboard section, at about 880 ms), 0 at 375.
- **LCP:**
  - Lists: 350–380 ms (text).
  - Details: 890–1,080 ms. The H1 renders after the client fetch, as in M3.
  - Public pages: 400–1,000 ms.

### API latency at volume (p50 / p95 ms, 20 warm calls, local, 30,023 orders)
**Buyer (BUY-2001: 7,504 orders, 4,434 shipments)**

| Endpoint | p50 / p95 |
|---|---|
| ORD-05 default | 6 / 8 |
| ORD-05 `status=in_transit` | 5 / 6 |
| ORD-05 `updated_desc` | 9 / 10 |
| ORD-05 `total_desc` | 9 / 10 |
| ORD-05 `q` | 23 / 25 |
| ORD-05 `supplierId` | 5 / 6 |
| ORD-05 `includeLines` | 5 / 6 |
| ORD-05 offset 2,000 | 6 / 7 |
| ORD-06 detail | 5 / 5 |
| BSHP-03 all | 20 / 21 |
| BSHP-03 active | 19 / 20 |
| BSHP-03 delayed | 16 / 19 |
| BSHP-03 missing_tracking | 15 / 19 |
| **BSHP-03 `q`** | **70 / 79** |
| BSHP-04 detail | 5 / 6 |
| Buyer dashboard | 9 / 10 |

**Supplier (SUP-1001: 8,572 orders, 4,113 shipments)**

| Endpoint | p50 / p95 |
|---|---|
| SORD-01 default | 20 / 22 |
| SORD-01 pending | 16 / 17 |
| SORD-01 `updated_desc` | 19 / 20 |
| SORD-01 `deadline_asc` | 19 / 20 |
| SORD-01 `paymentStatus` | 19 / 21 |
| SORD-01 `country` | 16 / 16 |
| SORD-01 `q` | 35 / 37 |
| SORD-01 offset 2,000 | 20 / 21 |
| SORD-02 detail | 5 / 6 |
| SSHP-01 to_prepare | 14 / 14 |
| SSHP-01 in_transit | 16 / 17 |
| SSHP-01 delivered | 19 / 20 |
| SSHP-01 `q` | 45 / 47 |
| SSHP-02 detail | 5 / 11 |

**Admin (all 30,023 orders, 15,920 shipments)**

| Endpoint | p50 / p95 |
|---|---|
| **AORD-01 `attention` (default, WF-068 landing)** | **160 / 193** (max 337) |
| AORD-01 `created_desc` | 79 / 105 |
| AORD-01 `value_desc` | 92 / 135 |
| AORD-01 `deadline_asc` | 88 / 90 |
| **AORD-01 `signal=shipment_delayed`** | **185 / 188** |
| AORD-01 `status=in_transit` | 32 / 34 |
| AORD-01 `q` | 83 / 87 |
| AORD-01 `disputed` | 18 / 24 |
| AORD-01 `supplierId` | 46 / 48 |
| AORD-02 detail | 7 / 8 |
| AORD-03 lifecycle | 6 / 6 |
| ASHP-01 all | 48 / 51 |
| ASHP-01 delayed | 42 / 43 |
| ASHP-01 awaiting_confirmation | 47 / 57 |
| **ASHP-01 `q`** | **151 / 160** |
| ASHP-02 detail | 5 / 6 |

Every buyer and supplier endpoint is at or under a p95 of 79 ms. The two admin monitors are the slow ones, and they grow with the whole table (P2, P3).

### Query plans and indexes (`auto_explain`, every statement of every endpoint above)
- **Indexed as intended**
  - Buyer and supplier lists use `orders_live_buyer_idx` / `orders_live_supplier_idx` and `orders_*_created_at_idx`.
  - Order and shipment timelines use `order_events_order_id_occurred_at_id_idx` / `order_events_parties_idx` and `shipment_events_shipment_id_occurred_at_idx`.
  - The one-per-order lookups use `shipments_one_per_order_uq` and `payments_one_per_order_uq`.
  - The cron selects use `orders_status_acceptance_deadline_idx` / `orders_status_auto_confirm_due_at_idx` (`FOR UPDATE SKIP LOCKED`, ordered by id).
  - Details take 0.1 ms per statement.
- **Linear-in-table plans**
  - **AORD-01** (P2). `signalBase` computes every signal for every readable order, with two `LATERAL` subqueries (open flag hits, shipment facts) run 30,022 times. It is evaluated **three times per call**: the page, the status counts and the signal counts, at 84 + 9 + 62 ms of DB time for `attention`.
    - The sort is a top-N heapsort over all rows, even for `created_desc`, `value_desc` and `deadline_asc`. Those could use `orders_created_at_idx` but cannot, because the signals CTE must be built first.
  - **ASHP-01** (P3). The page query sorts all 15,920 shipments by `updated_at DESC, id DESC`: a seq scan plus a hash join to all 30,023 orders, 19.8 ms. There is no index on `shipments.updated_at`.
    - Then 6 tab `count()` queries and a `groupBy(delayReason)` run **one after another** (`admin-shipments.ts:310-313`, `await` in a `for` loop). With `q`, each count is an ILIKE join over shipments × orders × companies, at 8–43 ms each, about 230 ms of DB time in series.
  - **SORD-01** (N13). `itemCount` uses Prisma `_count: { items }`, which aggregates the **whole `order_items` table**: HashAggregate over 90,023 rows, then a hash join to the supplier's 8,572 orders and a top-N sort. That is 19.7 ms of the 20 ms call, and grows with all orders of all suppliers. ORD-05 reads `items` instead and stays at 6 ms.
  - **`q` filters** (`contains`, insensitive) on buyer orders (items' names), SORD-01, SSHP-01, BSHP-03 and ASHP-01 are seq scans: 23–79 ms. That is acceptable at this volume, and it is the same pattern as M3's search fields.
- **N+1: none.** Statements per call do not change with page size: ORD-05 29 at both `limit=5` and `limit=50` (with lines), BSHP-03 25, SORD-01 27, SSHP-01 22, AORD-01 33 and ASHP-01 29. Details: ORD-06 35, BSHP-04 36, SORD-02 41, SSHP-02 34, AORD-02 52, ASHP-02 39.

### Statements per page view and API calls (warm, all calls the browser makes)
| Page | `/api/v1` calls | Statements |
|---|---|---|
| `/buyer` (dashboard) | 9 | 129 |
| `/buyer/orders` | 3 (**two** ORD-05 calls, N15) | 86 |
| `/buyer/orders/:id` | 4 (ORD-06, documents, messages) | 93 |
| `/buyer/orders/new` | 2 | 50 |
| `/buyer/shipments` | 2 | 53 |
| `/buyer/shipments/:id` | 2 | 63 |
| `/supplier` | 2 | 53 |
| `/supplier/orders` | 2 | 55 |
| `/supplier/orders/:id` | 3 | 81 |
| `/supplier/shipments` | 3 (incl. CARR-01) | 57–59 |
| `/supplier/shipments/:id` | 3 | 71 |
| `/admin/orders` | 2 | 63 |
| `/admin/orders/:id` | 2 | 84 |
| `/admin/orders/lifecycle` | 2 | 40 |
| `/admin/shipments` | 3 | 69 |
| `/admin/shipments/:id` | 2 | 71 |
| Public `/search?q=jute`, guest / buyer | 5 / 13 (5–11 image requests) | 30 / 85 |
| Public PDP, guest / buyer | 7 / 9 | 56 / 102 |

- All M4 pages fall in the range of the M3 portal pages (43–101; the M3 admin trade details ran 161–167, and the admin order and shipment details here stay at 84 and 71).
- The PDP for a guest is unchanged from M3 (57). A signed-in buyer's PDP adds the unread count and recently-viewed calls (M3 pattern).
- `/buyer/orders` makes a second ORD-05 call (`limit=100`) on every view, only to build the supplier filter options (`order-list.tsx:81`). That is 92 KB of JSON and about 30 statements.

### Cron at a large backlog (local)
| Job | Backlog | Runs to drain | Rows / run | Wall / run | Statements / run | Longest write tx (one batch) | Notices / run |
|---|---|---|---|---|---|---|---|
| CRON-04 `orders-auto-cancel` | 5,003 | 5 (4 × 1,000 + 3), then `processed: 0` in 3 ms | 1,000 (50 × 20) | 1.1–1.6 s | 5,202 (≈ 5.2 / order) | 42–132 ms | ≈ 3,900 in-app + 3,900 outbox |
| CRON-05 `orders-auto-confirm` | 5,001 | 5 (4 × 1,000 + 1), then 0 in 3 ms | 1,000 | 1.6–2.1 s | 8,280 (≈ 8.3 / order, incl. payment → `pending_clearance`) | 69–170 ms | ≈ 4,900 + 4,900 |
| CRON-03 `rfqs-expire` (S8 re-check) | 10,000 | 5 (5 × 2,000), then 0 in 8 ms | 2,000 (100 × 20) | **1.9–2.2 s** (M3: 2.8–13.9 s) | **4,262** (M3: 33,900–35,900) | **67–114 ms** (M3: up to 1,040 ms) | ≈ 9,000–9,400 + same outbox |

- **Lock hold is fine.** Each 50-order batch holds its row locks for at most 170 ms, against the 5 s `lock_timeout` user writes wait on and the per-transaction `statement_timeout 10s` (`runTradeTransaction`). A re-run after draining selects nothing.
- **Run limits.** 50 × 20 = 1,000 orders per run, or the 40 s `ORDER_JOB_BUDGET_MS`, whichever comes first. At the measured local rate a run never reaches the budget.
  - On Neon, an estimated 1–3 ms per round trip (not measured) would give 5,200–8,300 statements × 1–3 ms ≈ 5–25 s per full run. That is still under the 40 s budget, and the budget stops further batches cleanly.
- **Drain rate.** On the daily staging schedule, a 5,000-order backlog takes 5 days (N16, same shape as M3 N12). The order status reads apply the effective deadline (D12) for CRON-04, but CRON-05's auto-confirmation and the payment move to `pending_clearance` really wait, so clearance eligibility (BR-ORD-16 + 3 days) slips by the same number of days after a backlog.

### Image renditions (T4-F7), measured
- **UPL-09 for one 3000 × 2250 photo** (16.6 MB PNG original):

  | `w` | Size | Type |
  |---|---|---|
  | `?w=320` | **3.9 KB** | `image/webp` |
  | `?w=640` | 20.2 KB | `image/webp` |
  | `?w=1200` | 95.4 KB | `image/webp` |
  | `?w=999` | 422 | — |

  - Headers: `Cache-Control: public, max-age=300, s-maxage=3600` (ADR-007 unchanged).
  - The backfill wrote 393 renditions for the 196 seed images, and a re-run wrote none. Seed originals narrower than a width get no rendition for that width (no upscaling).
- **Pages.**
  - Every `<img>` on `/search`, the PDP and the supplier profile has `srcset` (5/5, 8/8, 6/6).
  - At 375 px with DPR 2, search cards request `?w=640` (5 × WebP, 35 KB in all), and at 1280 they request `?w=320` (13 KB). The PDP hero requests `?w=1200` at 375 / DPR 2, and the gallery thumbnails `?w=640`.
  - Before the backfill, the same pages requested `?w=` and got the original PNG (the fallback works).
- **Card image at 375 px for a real-size photo:** 16.6 MB → 20 KB (DPR 2) or 3.9 KB (DPR 1). This confirms T4-F7 and closes S4.

### S7 (pooler `statement_timeout`), re-checked against the DB client pool changes
Two changes landed in M4:
- **At the measured commit (`f3b4352`, T4-16b):** `SET statement_timeout = 5000; SET TIME ZONE 'UTC'` moved into pg-pool `onConnect`, which is awaited, so the earlier fire-and-forget race is gone. On a direct connection, 12 concurrent fresh pool clients all reported `5s|UTC`, and `pg_sleep(7)` was cancelled after 5,041 ms (57014).
- **After the measured commit (`123ffe5`, T4-43, re-checked separately at `06ea830` with read-only queries on the cluster's `postgres` database):** `poolConfig()` sends libpq startup options on direct URLs. The pool now also has `connectionTimeoutMillis = 5000`, and `runTradeTransaction` also sets `TimeZone` per transaction.
  - On a direct connection the options are `-c TimeZone=UTC -c statement_timeout=5000` with no `onConnect`. 12 concurrent fresh clients reported `5s|UTC`, and `pg_sleep(7)` failed after 5,015 ms (57014), so the backstop holds there and survives `RESET ALL`.
  - On a `-pooler` URL, `onConnectSql` is still `SET statement_timeout = 5000; SET TIME ZONE 'UTC'`. PgBouncer re-applies `TimeZone` (a reported parameter), so the UTC pin is now safe on staging. A session `statement_timeout` is **still not tracked** by PgBouncer's transaction mode.

Net: S7 is narrowed but still open for **reads outside a transaction on the pooled endpoint**. Those include the M4 admin monitors P2 and P3, the slowest reads in this milestone. M4 writes and CRON-04/05 are covered per transaction (`runTradeTransaction`: `lock_timeout 5s`, `statement_timeout 10s`, `TimeZone`). Pooler behaviour is not testable locally.

## Findings

| ID | Severity | Area | Where | Measurement | Fix |
|---|---|---|---|---|---|
| P1 | **blocking** | Public first-load JS (supersedes M2/M3 S1) | `packages/ui/src/index.ts` + `packages/ui/package.json` (still no `sideEffects`; T4-F5 still `todo`); `apps/web/src/components/buyer/orders/request-order.ts:13` (imports the whole `./api` orders client into PDP / search); `@tenzen/ui` barrel imports of `OrderLifecycle`, `OrderLines`, `ShipmentTracker`, `ActivityTimeline`, `DocumentList`, `DeliveryConfirmDialog`, `ShipmentEventFields`, `ReasonDialog` | **CI `bundle-budget` fails on all 7 routes.** Against `develop`: `/` 345.8 → 388.3, `/search` 347.0 → 389.7, PDP 344.9 → 396.7 (+51.8) KB gzip, so PR CI (`ci.yml` job `bundle-budget`) will be red and `merge-milestone.sh` will not merge. The shared chunk grew 161.3 → 179.2 KB gzip with the M4 DS components, an order-lifecycle chunk (6.9 KB) loads on every public route, and the request-order path pulls in the full buyer orders client. **Lighthouse mobile PDP: 83 / 83 / 83 / 84 / 84** (median 83, below the ≥85 gate; `develop` 85 on the same machine), with `/search` at 84 in 2 of 5 runs. | Do T4-F5 / S1 now: add `"sideEffects": ["**/*.css"]` to `packages/ui/package.json`, or import the DS components by subpath in the M3 and M4 islands. Split `requestOrder` / `describeFailure` into a small module (`buyer/orders/request-order-api.ts`) so `request-order.ts` does not import the full client. Re-run `bundle-budget.mjs` until all 7 routes pass, then lower the budgets, and re-run Lighthouse on the PDP and `/search`. |
| P2 | should-fix | AORD-01 order monitor scales with all orders | `apps/web/src/server/services/admin-orders.ts:149-210` (`signalBase`), `:330-336` (3 statements over the same CTE) | At 30,023 orders: `attention` p50 160 / p95 193 ms (max 337), `signal=…` 185 / 188, `created_desc` 79 / 105. Two `LATERAL` subqueries per order × 30,022 loops, evaluated 3 times per call (84 + 9 + 62 ms DB); top-N sort over every row even for index-backed sorts. Linear, so roughly 0.5–0.6 s per call at 100k orders (extrapolated, not measured), all of it outside a transaction, relying on the S7 session backstop (5 s). | Without a signal filter, page by the indexed sort (`created_at` / `total` / `acceptance_deadline`) and compute signals only for the page. Compute status and signal counts in one pass (one CTE scan with `FILTER` / `GROUPING SETS`) or cache them for a few seconds. For `attention`, keep the signal facts as stored columns maintained by the order-state service (open flag count, shipment delayed/missing/exception), so the CTE needs no laterals. |
| P3 | should-fix | ASHP-01 shipment monitor | `apps/web/src/server/services/admin-shipments.ts:300-313` | Page query: seq scan + hash join over all shipments and orders, sorted by `updated_at` (no index), 19.8 ms. Then 6 tab counts + 1 `groupBy` **awaited one after another**: `all` p50 48 ms, **`q` 151 / 160 ms** (about 230 ms DB time in series). | Run the counts in one statement (`count(*) FILTER (WHERE …)` per tab), or at least `Promise.all`. Add `shipments (updated_at DESC, id DESC)`, or sort by the indexed `created_at`. |
| S7 | should-fix (carry-over, narrowed by `123ffe5`) | Pooler `statement_timeout` | `packages/db/src/index.ts` `poolConfig` (pooled branch: `onConnectSql`) | Re-checked above. Direct connections now carry startup options (verified: 5 s cancel, UTC, survives RESET), and UTC is safe behind PgBouncer. The pooled endpoint still relies on a session `SET statement_timeout`, which transaction pooling does not keep, so the AORD-01 / ASHP-01 reads (P2, P3) have no guaranteed backstop on staging. | As KNOWN_ISSUES now says: a role-level `ALTER ROLE … SET statement_timeout` (devops, before production), or run the heavy monitor reads inside a short transaction with `set_config('statement_timeout', …, true)`. Verify on staging. |
| S4 | **closed** (verified) | Image renditions | T4-F7 (`server/images/renditions.ts`, UPL-09 `?w=`, `responsiveImage()`) | 3000 px photo: original 16.6 MB → `?w=320` 3.9 KB / `?w=640` 20 KB / `?w=1200` 95 KB WebP. `srcset` on 100 % of public images. The browser picks 320/640/1200 as expected; fallback and 422 work; the backfill is idempotent. | Done. Run the backfill on staging after the deploy (DEPLOYMENT_GUIDE), as KNOWN_ISSUES already says. |
| S8 | **closed** (verified) | CRON-03 fan-out | T4-F1 / T4-11 `NoticeBatch` | Per 2,000-RFQ run: 4,262 statements (M3: 33,900–35,900), 1.9–2.2 s (M3: 2.8–13.9 s), longest batch lock 67–114 ms (M3: 1,040 ms). CRON-04/05 use the same batch: notices are 2 `createMany` per batch, not per order. | Done. The staging re-measure is still worth one run when the B-83 cron runs start (not testable here). |
| N13 | nit | SORD-01 `itemCount` | `apps/web/src/server/services/supplier-orders.ts` `summarySelect` (`_count: { items }`) | Aggregates all 90,023 `order_items` per call (19.7 of the 20 ms), linear in all orders platform-wide, the same shape as M3 N11 `quoteCount`. | Select `items: { select: { id: true } }` as ORD-05 does, or store `item_count` on the order. |
| N14 | nit | CLS, supplier shipments | `apps/web/src/components/supplier/shipments/shipment-dashboard.tsx:345-370` | `/supplier/shipments` CLS **0.066 at 375**, 0.034 at 1280, on every run. The tab count pills render only after SSHP-01 answers (`n !== null`), widening the tabs, and the card below grows. Below 0.1, but every other M4 list is ≤ 0.007. Also `/buyer` 0.035 at 1280 (a dashboard section at about 880 ms). | Render the pill with a reserved width (placeholder) before the counts arrive. Give the results card a skeleton of the final height. Add a CLS assertion for this URL. |
| N15 | nit | Extra ORD-05 call | `apps/web/src/components/buyer/orders/order-list.tsx:79-92` | Every `/buyer/orders` view makes a second ORD-05 call with `limit=100`, only for the supplier filter options: 92 KB JSON and about 30 statements (86 statements per view in all). | Load the options when the filter opens, or add a small supplier facet to ORD-05 (`statusCounts` already exists). |
| N16 | nit | CRON-04/05 drain rate | `apps/web/src/server/services/order-jobs.ts:48-54` (`ORDER_JOB_BATCH` 50 × `MAX_ORDER_JOB_BATCHES` 20) | 1,000 orders per daily run, so a 5,000-order backlog takes 5 days. Auto-cancel is masked by the effective status (D12), but auto-confirm and the payment `pending_clearance` move, and with them clearance eligibility, wait. Each run uses only 1–2 s of its 40 s budget locally. | Accept for V1, or let the staging-cron workflow re-call the job while `processed == 1000` (as M3 N12). |
| N5, N9–N12 | nit (carry-over, still open) | — | KNOWN_ISSUES "Perf nits (M3)", T4-F5 `todo` | Unchanged in code. N10: `listAssignees` still makes 4 calls (`components/admin/trade/api.ts:423`). N11: `quoteCountSelect` still `_count`. N12: `MAX_EXPIRY_BATCHES` still 20. | Per KNOWN_ISSUES / T4-F5. |

The M2/M3 carry-overs are tracked in `docs/KNOWN_ISSUES.md`. S1 is now P1 (blocking), because the CI budget fails and the PDP falls below the Lighthouse gate.

## Not measured
- Neon staging: round trips, the pooler (S7), cold starts, and real cron durations under the Vercel function limit. Staging is behind Vercel Authentication.
- Lighthouse on signed-in portal pages: they render client-side, so the observer numbers above stand in for them.
- AORD-01 / ASHP-01 above 30,000 orders. The 100k figure in P2 is a linear extrapolation from the plan, not a measurement.
- Commits after `f3b4352`.

Initial verdict (superseded by "Re-review (T4-45)" at the end): 1 blocking (P1), 3 should-fix (P2, P3, S7).

## Fixes (T4-43)
Design-system / frontend fix loop, 2 Dec 2026 (T4-F5). The full before/after, method and runs are in `docs/PERFORMANCE_REPORT.md` ("Public first-load JS and Lighthouse").

| # | Fix | Commit | Covered by |
|---|---|---|---|
| P1 | `@tenzen/ui` side-effect free (`sideEffects: ["**/*.css"]`) and `@tenzen/shared` side-effect free except `zod-config.ts`, with Zod-free modules for what public islands use (no Zod on public pages; every schema module imports `zod-config` itself). `PRIORITY_CARDS` moved out of the search-results island (it dragged "Request order" into every grid page). "Request order" uses `buyer/orders/request-order-api.ts` instead of the full orders client; the failure copy is in `shell/api-failure.ts`; the inquiry client loads the upload helper on demand. Budgets **lowered** to measurement + ~12 KB. First-load JS gzip: `/` 388.3 → **279.9**, `/search` 389.8 → **284.1**, PDP 396.7 → **288.8**, `/s/` 383.4 → **282.4** (all 7 routes below `develop`). Lighthouse mobile, 5 runs: PDP 84/84/84/83/92 → **88 ×5**, `/search` 84–86 → **88–90**, `/s/ananta…` 83–86 → **87–89**, `/` 100 ×5. | `670cae1` | `node scripts/bundle-budget.mjs` PASS (CI job `bundle-budget`); e2e `e2e/marketplace`, `e2e/buyer/request-order.spec.ts`, `e2e/design-system`, `e2e/security/csp-nonce.spec.ts` at 5 widths: 970 passed, 0 failed, 200 skipped; unit 1531/1531 |
| P2, P3, S7, N13–N16, N5/N9–N12 | Not in this fix (performance P1 only). | — | — |

**Backend fix loop, 3 Dec 2026 (backend-engineer).**

| # | Fix | Commit | Covered by |
|---|---|---|---|
| P2 | AORD-01: the signals CTE is computed **once** per call. The page, the status counts and the signal counts are one statement over a `MATERIALIZED` CTE (was three statements, each recomputing it), and the per-order `LATERAL` subqueries over `flag_hits` and `shipments` are now grouped joins (aggregated once and hash-joined; AORD-02's single-order signals still push the id into both). Filtering and sorting stay in SQL. Response bodies are byte-identical before and after. | `6a05569` | `tests/api/admin-orders.api.test.ts` (monitor, signals, sorts, counts, cart Drafts); re-measure below; e2e WF-068/091 |
| P3 | ASHP-01: the page, the six tab counts and the exception-cause `groupBy` run concurrently (`Promise.all`) instead of one after another. New migration `20261203000000_m4_shipments_updated_at_idx` adds `shipments (updated_at DESC, id DESC)` for the list order. Drift check clean. | `6a05569`, `f221c7d` (schema test lists the migration) | `tests/api/admin-shipments.api.test.ts`; `tests/api/db/schema.api.test.ts`; `scripts/migrate-check.mjs` "No difference detected"; re-measure below; e2e WF-070/098 |
| N13 | SORD-01 `itemCount` comes from a `groupBy` over the page's order ids (`order_items (order_id, position)` index) instead of a `_count` that aggregated the whole `order_items` table. | `6a05569` | `tests/api/supplier-orders.api.test.ts`; re-measure below |
| N15 | **Not done.** A lighter supplier-facet endpoint needs a new contract operation plus a change in `buyer/orders/order-list.tsx` (frontend lane, which had uncommitted work in that file), so it is not the trivial change the brief allowed. It stays a nit for the frontend lane: load the options when the filter opens. | — | — |

**Re-measure** (the review's method: one throwaway DB from `scripts/with-db.mjs`, seeded, then the review's own `gen.sql` volume of 30,023 orders, 15,920 shipments and 90,023 order items, `ANALYZE`; `next start` builds of `b27d681` (before) and `6a05569` (after, with its migration applied to the same DB), run back to back; the review's `bench.mjs`: 20 warm sequential calls plus 2 warm-ups, Super Admin with TOTP and the SUP-1001 Owner). p50 / p95 ms:

| Endpoint | Before (`b27d681`) | After (`6a05569`) |
|---|---|---|
| **AORD-01 `attention` (WF-068 landing)** | 152 / 176 | **55 / 74** |
| AORD-01 `created_desc` | 76 / 82 | 50 / 52 |
| AORD-01 `value_desc` | 85 / 90 | 49 / 59 |
| AORD-01 `deadline_asc` | 87 / 99 | 48 / 50 |
| **AORD-01 `signal=shipment_delayed`** | 187 / 214 | **44 / 47** |
| AORD-01 `status=in_transit` | 34 / 42 | 41 / 42 |
| AORD-01 `q` | 85 / 86 | 37 / 46 |
| AORD-01 `disputed` | 18 / 20 | 14 / 15 |
| AORD-01 `supplierId` | 49 / 51 | 23 / 24 |
| AORD-02 detail | 9 / 10 | 7 / 9 |
| **ASHP-01 all** | 55 / 57 | **16 / 17** |
| ASHP-01 delayed | 48 / 58 | 14 / 16 |
| ASHP-01 awaiting_confirmation | 52 / 53 | 14 / 16 |
| **ASHP-01 `q`** | 169 / 229 | **60 / 66** |
| SORD-01 default | 22 / 25 | 7 / 10 |

- The "before" column reproduces the review's figures (AORD-01 `attention` 160 / 193 in the review).
- `status=in_transit` is flat (34 → 41 p50, the same p95): it used to recompute signals for a small filtered set three times, and now computes the signals of every readable order once, which the counts need anyway.
- AORD-01 still computes the signals of every readable order on each call, because the signal counts need them. It now scales with one hash-joined pass instead of three nested-loop passes. Stored signal columns (the review's longer-term option) are not done.
- S7 (pooler `statement_timeout` for reads outside a transaction) is unchanged; see KNOWN_ISSUES Perf S7.

**Runs (this session):**
- Full API suite at `f221c7d`: **101 files, 1146/1146 passed**. The first run at `6a05569` failed only `schema.api.test.ts`, which pins the migration list; fixed in `f221c7d`.
- `scripts/migrate-check.mjs` on an empty throwaway DB: OK.
- e2e `wf-068-091-orders` and `wf-070-098-shipments`, 5 widths, worktree at `6a05569`, `E2E_PORT=4519`: **65 passed, 0 failed**.
- Worktrees removed; throwaway DBs dropped by with-db. The scripts and logs are in my scratchpad folder `perf-t443/`.

## Re-review (T4-45), 3 Dec 2026
I checked the T4-43 fix claims myself and did not take the fix notes on trust. Branch `m4-fulfilment` at `5484d30`, `develop` at `a5c064b`.

**P1 (public first-load JS): verified fixed.**
- Method: two throwaway detached worktrees in my scratchpad (`5484d30` and `a5c064b`). In each, `APP_ENV=test MARKETING_MODE=off ROBOTS_NOINDEX=true node scripts/with-db.mjs pnpm build` ran against the local cluster, then `node scripts/bundle-budget.mjs`, the same command the CI `bundle-budget` job runs. Both builds exited 0, and both worktrees were removed afterwards. The main tree was not built.
- At HEAD, `bundle-budget: PASS`: all 7 routes are under the lowered budgets.
- The budgets went down, not up. `git diff 670cae1~1 HEAD -- scripts/bundle-budget.json` lowers every `maxGzipKB`, for example `/` 355 → 295 and the PDP 365 → 305, and no later commit touches the file.
- First-load JS, gzip KB:

  | Route | `develop` | HEAD (`5484d30`) | Δ | Budget at HEAD |
  |---|---|---|---|---|
  | `/` | 345.8 | **279.9** | −65.9 | 295 |
  | `/search` | 347.0 | **284.1** | −62.9 | 300 |
  | `/suppliers` | 346.7 | **279.4** | −67.3 | 295 |
  | `/c/:category` | 346.5 | **281.9** | −64.6 | 295 |
  | `/p/:slugId` (PDP) | 344.9 | **288.8** | −56.1 | 305 |
  | `/s/:slugId` | 344.4 | **282.4** | −62.0 | 295 |
  | `/collections/:slug` | 344.2 | **279.1** | −65.1 | 295 |

  The largest shared chunk went from 161.3 KB gzip on `develop` to 71.8 KB at HEAD. My numbers match the T4-43 figures in `docs/PERFORMANCE_REPORT.md` to within 0.2 KB.
- I did not re-run Lighthouse. The PDP shipped 51.8 KB more JS than `develop` and now ships 56 KB less, and `develop` scored 85 on the same machine. The T4-43 runs report 88 on all 5 PDP runs. I accept those runs as consistent with the bundle evidence, but they are not my own measurement.

**P2 (AORD-01): verified fixed** (code spot-check of `6a05569`, `admin-orders.ts`).
- One statement over `WITH base AS MATERIALIZED (...)` now returns the page, the status counts and the signal counts. Before, three statements each recomputed the CTE.
- The two per-order `LATERAL` subqueries are now grouped `LEFT JOIN`s on `order_id`.
- The semantics hold. When an order has no match, the joined columns are NULL. `open_flags` and `flagged` still use `COALESCE(fl.n, 0)`. The `sh.*` booleans are read only in `CASE WHEN` and `LEAST`, where NULL acts like false or like the "no value" the old `COALESCE(bool_or(...), false)` produced. The row order inside the page is kept by `row_number() OVER (ORDER BY …)` and `json_agg(... ORDER BY p.rn)`.
- I did not re-run the latency benchmark. The T4-43 re-measure used my `gen.sql` and `bench.mjs`, and its "before" column reproduces my figures (`attention` 152/176 against my 160/193). It reports 55/74 ms after the fix.
- What remains is a design limit, not a defect: signals are still computed for every readable order on each call, so the cost is still linear, but in one hash-joined pass. That is acceptable for V1.

**P3 (ASHP-01): verified fixed** (`admin-shipments.ts`, migration `20261203000000_m4_shipments_updated_at_idx`).
- The page, the 6 tab counts and the `exceptionCauses` `groupBy` now run under one `Promise.all` on the non-transaction `db()` client, so they run concurrently on the pool.
- The new index `shipments_updated_at_id_idx (updated_at DESC, id DESC)` matches the list order exactly. It is in `schema.prisma` and in the schema test (`f221c7d`).

**N13 (SORD-01): verified fixed** (`supplier-orders.ts`). `_count: { items }` is gone. Item counts now come from an `orderItem.groupBy` limited to the page's order ids, which runs in parallel with the image lookup. A page with no orders skips the query.

**Still open:**
- **S7** (should-fix, unchanged): pooler `statement_timeout` for reads outside a transaction, which includes these monitors.
- **Nits** (not counted): N14, N15 (not done, frontend lane), N16 and N5/N9–N12.

PERF: BLOCKING=0 SHOULD_FIX=1
BLOCKING=0
