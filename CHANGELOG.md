# Changelog
All notable changes are documented here ([Keep a Changelog](https://keepachangelog.com/en/1.1.0/), [SemVer](https://semver.org/)).

## [Unreleased]
### Fixed (staging verification of D-31, 13 Dec 2026)
- **A11Y:** the saved-replies (WF-045) and quotation-templates (WF-047) loading placeholders are `role="status"` regions; an `aria-label` on a role-less `div` broke axe `aria-prohibited-attr` once FF_SAVED_REPLIES and FF_QUOTATION_TEMPLATES were on (staging run 49049667354).
- **e2e follows the approved flags on remote runs:** `flagOn` uses the staging registry defaults; WF-017, WF-007, WF-061 (B-46), M2 visibility (B-61 a) and the WF-006 / WF-009 supplier metrics (B-23, CRON-11 values) assert the side staging runs; WF-120 Browse Files waits for focus and retries the press; staging-smoke trade setup gets 360 s (#53, #54, #55).
### Fixed (D-31 B-85 document locks, branch `fix/d31-b85-locks`, 12 Dec 2026)
- **Order and shipment document locks now follow the approved B-85 text (BR-ORD-34, `FF_ORDER_DOCUMENT_LOCKS`).** SORD-08 / SSHP-07 always accept a newer version of a kind (it used to answer 409 `document_locked` until Operations unlocked); the old version stays in history, every upload is locked, and an unlocked version the new one supersedes locks again. New **SORD-13** `DELETE /api/v1/supplier/orders/{orderId}/documents/{documentId}` (soft delete; the previous version is current again) and **SORD-14** `POST …/documents/{documentId}/replace` (the replaced row is soft-deleted and leaves the history; the new row takes its place, locked) work once on a current document Operations unlocked (AORD-09); a locked one is 409 `document_locked`, an earlier version 409 `not_current`; both 404 while the flag is off. Audit `order.document_deleted` / `order.document_replaced` (and `shipment.*` for shipment documents). WF-050 shows a "Locked" chip and Delete / Replace (each behind a confirm dialog) on unlocked documents; the buyer (WF-026, ORD-11) lists only non-deleted documents. No migration.
### Added (D-31 policy build, branch `feat/d31-policy`, 12 Dec 2026)
- **FF_AUTH_POLICY completed (B-24, BR-AUTH-08/11/12).** Password must not equal the email (AUTH-01/08/12, TEAM-09: 400 `PASSWORD_EQUALS_EMAIL` / 422 `password_equals_email`); strength meter on sign-up, reset and the WF-029 / WF-055 security screens; without remember-me (unticked or omitted) the session is a browser session of at most 24 h, also for the AUTH-06 auto sign-in. CFG-01 `auth.passwordNotEmail` / `auth.passwordStrengthMeter`. Behind the flag (off until released).
- **FF_PRODUCT_LIFECYCLE_EXT (B-39).** SONB-04 needs 4 factory photos (image `factory_evidence` documents); WF-033 shows "Factory photos (min. 4)", a counter and a multi-photo uploader; SONB-01..04 return `factoryPhotos`.
- **FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS (B-25, BR-SUP-06).** Suspended supplier members keep signing in; products, company profile, team and verification writes answer 403 `supplier_suspended`; orders from Accepted onward, shipments, disputes, finance and tickets stay writable; portal banner.
- **B-67 abuse limits (no flag).** 25 saved searches per user (10 with alerts), 50 inquiries per buyer company and 5 per buyer company and supplier per rolling 24 h; 429 `RATE_LIMITED` with a reason (and Retry-After for inquiries). Migration `20261212400000_abuse_limit_indexes`.
- **VCASE-15 WF-086 Data Match (B-22).** The reviewer types the document value and marks Match / Check beside the supplier-entered value; no automatic comparison, no OCR. Migration `20261212400000_verification_data_match`.
- **TKT-17 unassign (B-30).** Assigned → Open back to the queue for Support managers (WF-079 "Unassign"); the CRON-07 escalation rule action `reassign` now returns Assigned tickets to the queue.
- **ADSP-14 dispute priority and the 48 h first-response target (B-31, BR-DSP-14), ungated.** WF-105 shows the target; WF-107 shows it with a priority select. FF_DISPUTE_MEDIATION stays off and gates only mediation channels and proposals.
### Changed (D-31)
- **No audit rows for per-user UI state (B-47, B-65, B-76; BR-GEN-21/23/24):** NTF-03/04, SAVE-02/03, SAVE-05..07, RECV-02, INQ-06, SINQ-05 (the receipt), SRFQ-03..06.
- **B-80:** the buyer RFQ-expired notice follows the buyer switch `quotation.received`, relabelled "Quotations and RFQ deadlines".
- **FF_EXTRA_EXPORTS (B-27, B-38, B-53):** checked that with the flag on only ASUP-09, AUSR-07, VCASE-14 and SFIN-05 are reachable and no button appears for an unbuilt export; the e2e specs assert either state.

### Added
- **D-31 follow-ups (12 Dec 2026).** AORD-09 unlocks ONE current document (`DocumentUnlock` body: `documentId`, `reason`; WF-069 "Unlock a Document" lets Operations pick it), as B-85 states; superseded versions stay locked (409 `not_current`). An expired 15-minute sign-in lock now gives 5 fresh attempts (B-24). Support agents start the read-only view of a ticket requester from WF-079 ("View as Requester", IMP-01), since B-46 leaves a support-only agent no Admin user page. API_INVENTORY: 42 endpoints behind approved flags moved from `proposed` to `in (D-31)`.
- **Supplier metrics (BR-ADM-08, B-23, approved D-31; behind `FF_SUPPLIER_METRICS`).** New **CRON-11** `/api/cron/supplier-metrics` (cron secret, injectable clock, 404 while the flag is off, daily in `staging-cron.yml`) writes per supplier: response rate = % of inquiries of the last 90 days with the first supplier reply ≤ 24 h (an unanswered inquiry counts once its 24 h have passed); response time = median hours to first reply (90 days); on-time = % of orders delivered in the last 12 months on or before the ETA set at shipment (later ETA edits do not count). Nothing to count → null ("—"). One `supplier_metrics.computed` audit row per run that changed a supplier. WF-070 Shipment Monitoring gains the **On-time Performance** chart (ASHP-01 `onTimePerformance`: shipments on time vs delayed per ISO week, last 4 weeks; new `ColumnPairChart` in `@tenzen/ui`).
- **Popular-search chips (BR-DISC-09, B-60, approved D-31; behind `FF_DISCOVERY_PERSONALIZATION`).** New `search_logs` table (migration `20261212300000_d31_discovery_trust`): one row per first-page CATL-02 / CATL-05 search with words (API and the server-rendered `/search` page), holding only the normalised words, scope, result count and time, never a user, session, IP or user-agent. CATL-01 `popularSearches` and the WF-001 hero chips are the 4 most frequent product searches that found something in the last 30 days (ties A→Z). Flag off: nothing is logged and there are no chips, as before.
- **Guest recently viewed (BR-DISC-19, B-63 (b), approved D-31; behind `FF_GUEST_RECENTLY_VIEWED`).** Guests' product-page views are kept in browser `localStorage` only (≤ 10 PRD- ids, newest first). The WF-003 / WF-004 results page shows them as the "Recently viewed" strip, with cards from the new public CATL-12 `GET /api/v1/catalog/product-cards?ids=` (BR-DISC-05 public products only; 404 while the flag is off). On the first marketplace or buyer page after sign-in the list is merged into the buyer's RecentView through RECV-02 `{ items }` and cleared.
- **Search ranking boosts (BR-DISC-20, B-66, ADR-006 §6, approved D-31; behind `FF_SEARCH_RANKING_BOOSTS`).** Relevance = text score × (1 + 0.05 Verified / 0.07 Verified Exporter / 0.10 Audited) × (1 + 0.1·e^(−age_days/90)), age from the listing's `published_at` and the injectable clock, on CATL-02 and SRCH-01 products; CATL-05 suppliers get the level factor only (a supplier has no listing age). Flag off: text relevance only, ties newest first.
- **Units preference (BR-ACC-16, B-64 (a), approved D-31; behind `FF_UNIT_PREFERENCE`).** `users.units` (metric / imperial, default metric). With the flag on, ME-03 stores `units` (audited) and ME-01 returns it; WF-029 "Language & Region" shows the Units control (`UNITS_STORABLE = true`). Measurements stored with a convertible unit (mass, length, area, volume: kg, g, metric ton, m, cm, sqm, l, ml and their imperial counterparts) are shown converted, marked ≈, on product cards and the product page (price per unit, MOQ, price tiers, stock, supply ability, numeric specifications); counted units (pc, pair, set, …) and stored values never change, and inquiry / order quantities keep the supplier's unit. Flag off: 422 `unavailable` as before, no `units` in responses, nothing converts.
- **Supplier reviews (BR-ORD-26, B-23, approved D-31; behind `FF_SUPPLIER_REVIEWS`).** New `supplier_reviews` table (migration `20261212300000_d31_discovery_trust`, one review per order, 1–5 stars CHECK, comment ≤ 2,000) replaces the M4 audit-row storage; the migration copied existing `order.reviewed` audit rows (first per order, same id and time; the audit rows stay). ORD-14 writes the row plus its `order.reviewed` audit row (409 `already_exists` also for a concurrent second review). BuyerOrder gains `review`; WF-026 shows **Rate this supplier** (1–5 stars + optional comment) on a Completed order for owners and managers, then the stored review read-only. CatalogSupplierCard / CatalogSupplierProfile gain `rating` { average (1 decimal), count }, shown on WF-008 cards and list view, WF-009 header (and the supplier search tab of WF-003), and the profile's Organization JSON-LD carries `aggregateRating`. Individual reviews are not published; no composite trust score (`FF_TRUST_SCORE` stays off). New `RatingSummary` / `Stars` in `@tenzen/ui`. Flag off: ORD-14 404, `review` and `rating` null, nothing shown.
- **D-31 finance rules built (branch `feat/d31-finance`, 12 Dec 2026).** Approved defaults of B-13, B-17, B-18, B-19, B-97 (behind their flags, off in production until release) and B-106, B-107 (no flag). Migration `20261212500000_d31_finance`.
  - **B-18 FF_BANK_RECONCILIATION (BR-FIN-19, F-ADM-28):** ADJ- manual ledger adjustments with a required reason (STL-11/12, WF-071 "Post Adjustment"); CSV bank-statement import (STL-13) and manual line matching with fee differences (STL-14…16, WF-102), no automatic matching; STL-08 now stores the reconciliation on the settlement ("Record Reconciliation", "Reconciled"); supplier ledger with running balance (SFIN-06, WF-053).
  - **B-13 FF_PAYMENT_INSTALMENTS (BR-PAY-08):** PAY-10 splits an Awaiting payment into instalment rows; each row is received in full; Pending Clearance needs every row received and the delivery confirmed; PAY-05 clears and STL-02 settles the rows together; WF-026 shows the rows (ORD-06 `instalments`).
  - **B-19 FF_PAYMENT_RECEIPTS (BR-FIN-09):** upload purpose `payment_receipt`, WF-028 receipt upload (INV-10, optional `paymentId`) with Download Receipt, WF-023 Download / Upload Payment Receipt, receipt files in the Finance drawer. FF_INVOICE_PDF stays off.
  - **B-97 FF_REFUND_OUTCOMES (BR-PAY-12):** the remainder of a partial refund returns to the normal path and settles amount − refunded; a fully refunded Delivered order completes without clearance; PAY-11 closes the payment of a cancelled or rejected order (refund recorded when money was received) and drops it from Finance Exceptions.
  - **B-17 FF_PLATFORM_FEE (BR-FIN-07):** `fees.platform_fee_percent` editable by Super Admin and Finance (SET-02, audited); STL-02 and PAY-09 compute the fee from it; 0 % keeps every total unchanged.
  - **B-106 (BR-FIN-27):** the second approver of a settlement above $50,000 must hold the Finance system role (409 `finance_approver_required`).
  - **B-107:** PAY-08 refuses a refund while the payment's settlement is Failed.
  - Tests: `tests/api/finance-d31.api.test.ts`; e2e `wf-071-102-d31-finance`, `wf-075-d31-platform-fee`, `wf-026-028-d31-finance`, `wf-053-d31-ledger`.
- **D-31 trade rules built (branch `feat/d31-trade`, 12 Dec 2026).** Behind their flags (production keeps them off; ready to switch on outside production): accept modal ship-to with a link to the default address (FF_ACCEPT_SHIP_TO, B-69, BR-ORD-32); quotation Templates panel on WF-047 (FF_QUOTATION_TEMPLATES, B-08); Messages panels on WF-017 and the supplier quotation page, with UPL-05 serving thread files (FF_RFQ_MESSAGES, B-71, BR-RFQ-18; ADR-009 amendment); Saved Replies on WF-045 (FF_SAVED_REPLIES, B-73, BR-INQ-17); "Email verified" on the WF-046 card (FF_RFQ_FEED_RULES, B-72); hold for review with the B-70 edges settled (FF_TRADE_HOLD, BR-ADM-16): Remove ends a hold, Release of an RFQ that expired while held delivers it as Expired, Clear Flag on a holding flag releases, held quotation-thread messages are released / closed and list first in WF-067. Ungated (approved, no flag): a pending supplier that finished registration reads "all verified" RFQs with the quote lock (B-81).
- **D-31 orders and shipments (branch `feat/d31-orders`, 12 Dec 2026).** Built behind their flags, ready for the D-31 switch: several shipments per order with the order following the least advanced one (B-87, FF_MULTI_SHIPMENT; migration `20261212200000_d31_orders` drops `shipments_one_per_order_uq`; WF-026, WF-050 and WF-069 list every shipment); Unlock Documents (AORD-09, B-85, FF_ORDER_DOCUMENT_LOCKS) and Reassign Shipment (AORD-12, B-86, FF_SHIPMENT_REASSIGN) on WF-069; Set / Resolve Exception with a reason on WF-098 (ASHP-06/07, B-84, FF_ORDER_EXCEPTION_RULES); EXC- incident detail with type, severity, impact, evidence and timeline (B-32, FF_SHIPMENT_INCIDENTS; new table `shipment_exception_events`, column `shipment_exceptions.impact`); WF-021 shipping option from the products' incoterms with the optional PO number and forwarder (B-40, FF_DIRECT_ORDER_MOQ_CHECK; ORD-06 `shippingOptions`, ORD-02/03 422 `incoterm_not_offered`).
- **Key-action analytics (BR-MKT-03, BR-MKT-05, F-MKT-01; spec 13 DoD).** `apps/web/src/server/analytics` sends 10 server-side events (`buyer_onboarded`, `inquiry_sent`, `rfq_published`, `quotation_submitted`, `quotation_accepted`, `order_submitted`, `order_accepted`, `shipment_created`, `delivery_confirmed`, `dispute_opened`) through the PostHog capture API after a key route succeeds (new `analyticsEvent` route option, sent with `after()`). It is active only with `NEXT_PUBLIC_POSTHOG_KEY`, `MARKETING_MODE=test` and `APP_ENV=staging`, carries no personal data, and is a no-op today (PostHog deferred, D-30). No SDK and no client script.
- **Final staging verification (11 Dec 2026).** `e2e-preview` run 48785486336 on `9cfa651`: `VERIFY all: PASS (5 checks)`, 1864 passed, 0 failed; every journey fully passed; Lighthouse and health monitor green. Recorded in TEST_RESULTS, PROJECT_STATUS, FINAL_HANDOVER and RELEASE_CHECKLIST.

Branch `chore/cloud-first-infra` (from `develop` at `5a6fe9c`): cloud-first infrastructure, founder ruling D-30, ADR-013 (11 Dec 2026).

### Changed
- **Disputes (D-31, no flag).** The supplier opens a dispute only from Accepted through Payment Cleared (B-104, BR-DSP-17; DSP-02 409 and SORD-02 `reportIssue` false otherwise); a claimed amount above the order total is 422 `exceeds_order_total` on DSP-01 / DSP-02 (B-105, BR-DSP-18).
- **Development runs in the cloud.** The Vercel Development environment has its own Neon database `tenzen-dev` and private Blob store `tenzen-dev-files` (region sin1), connected to Development only. New scripts: `pnpm env:pull` (writes `.vercel/.env.development.local`), `pnpm db:dev:migrate`, `pnpm db:dev:seed`; `pnpm dev` loads the pulled env through `scripts/with-dev-env.mjs`.
- **No local database.** `scripts/db-local.mjs`, `pnpm db:local`, the root `pnpm db:seed` and `with-db.mjs --keep` are removed. `scripts/with-db.mjs` now starts a private, throwaway PostgreSQL server per run in an OS temp directory on a free port and deletes it afterwards (CI keeps `postgres:16`). `DATABASE_URL` is required in every environment (no `localhost:54329` fallback in `env.ts`, `prisma.config.ts` or the seed). The local file driver is test-only. `scripts/e2e.mjs` refuses a local run while any `apps/web/.env*` file exists, so cloud credentials never reach a test build.
- **Scheduled jobs and monitoring.** The default branch is now `develop`, so `staging-cron.yml` runs daily (B-83 resolved; run 48743966801: all 9 routes 200). New `staging-monitor.yml`: `/api/health` every 2 hours; opens or closes a `staging-down` issue.
- **Security.** Dependabot alerts enabled. B-109 step 3 (S6-1R) closed with audit-log evidence.
- **Docs.** D-30 and ADR-013 (ADR-003 superseded); `docs/ACCESS.md` rewritten (founder actions, environments, plans and budget); CLAUDE.md, ORCHESTRATION, setup, deployment, architecture, stack, test-plan and schema docs updated; FEATURE_INVENTORY statuses re-synced from the evidence; stale M3/M5 gate rows in TEST_RESULTS corrected.

### Changed (merged in PR #47, `5a6fe9c`)
- **Staging cron.** CRON-10 `rate-limits-purge` is removed from `PENDING_ROUTES` in `.github/workflows/staging-cron.yml` now that M6 is on `develop`, and the pin in `packages/shared/src/feature-flags.test.ts` is updated (`4d55dfc`; unit test 16/16 passed). No cron route is pending any more.

## M6 Hardening and staging release — released to staging on 5 Dec 2026 (merged into `develop` as `6dbf8c5`, PR #46, squash)
Branch `m6-hardening-staging`, merged by `./scripts/merge-milestone.sh M6`. M6 adds no screens (all 132 WF-IDs plus `@J1`–`@J4` are in scope for re-verification on staging). Release evidence:
- Merge: `VERIFY M6: PASS (8 checks, commit da868cd)` (lint, typecheck, unit, migrations, api, e2e, traceability, docs), CI checks green, state commit `8ba39eb` ("chore(program): M6 verified"), `MERGE M6: MERGED PR #46 into develop` (squash `6dbf8c5`). Earlier local gates: `VERIFY M6: PASS (8 checks, commit d11f1f9)` (unit 1974, API 1372, e2e 3599 passed / 0 failed for M0–M6, TRACE M6 126/126 screens and 448/448 APIs, DOCS PASS) and `58e411c`.
- Staging deployment: `develop` at `6dbf8c5` (target `preview`, aliased to the staging URL). Build log: 26 migrations, none pending; fictional seed (`seed: users 46`, `seed: products 15`); renditions backfill `scanned 211, updated 196 (392 renditions), already complete 15, failed 0`.
- Staging gate on `develop`: GitHub Actions `e2e-preview` run 47571452874 (`6dbf8c5`) → `VERIFY all: PASS (5 checks, commit 6dbf8c5)` (e2e, traceability, docs, staging-noindex, staging-health). Playwright 1867 passed, 0 failed, 1 flaky, 2742 skipped. `wf-coverage.mjs --strict`: J1 6/6, J2 3/3, J3 6/6, J4 9/9 with zero skips; 0 of the 126 in-scope WF-IDs without a passed test. Redaction replaced 5 values; secret scan 0 hits. Pre-merge: runs 47556083718 (`8ba39eb`), 47521248247 (`ffffa5a`) and 47505419563 (`ba9ee71`, stopped at the pre-upload secret scan, fixed in `ffffa5a`) passed verify.
- Lighthouse on staging, six pages: `LIGHTHOUSE GATE: PASS` on `develop` (run 47571452831; also runs 47521248246, 47495601048 and 47480643027).
- Review panel in `docs/reviews/M6/`: reviewer, ux-reviewer, accessibility, performance, seo and qa end BLOCKING=0; security ends `CRITICAL=0 HIGH=0 MEDIUM=1 LOW=1` after the B-109 re-check.
- Status: V1 verified on staging; founder sign-off pending; not production-ready. Open founder items: B-109 steps 3–4 and follow-up (b) (re-rotate the test-support, cron and seed secrets, redeploy `develop`, re-verify), SF-6 governance, B-83, B-107, B-108, B-54, B-45 (`docs/RELEASE_CHECKLIST.md`).

### Added
- **Remote test harness (ADR-012).** It lets the journeys and staff specs run against staging without database access:
  - TSUP-03 trade fixtures (`trade_buyer`, `trade_supplier`, `trade_world`, `label`) and the TSUP-04 trade reset (audit rows kept, 409 `shared_record`).
  - TSUP-07 ages a namespace's own timestamps, then the real `/api/cron/*` routes run at real time with `CRON_SECRET`.
  - TSUP-08 reads two stored facts that no product API serves (T6-03, T6-04: `695042d`, `3ad490c`).
  - Test-support stays 404 in production.
- **CRON-10** `/api/cron/rate-limits-purge` deletes `rate_limits` rows idle for more than 7 days, including `tz:2fa-session:*` (`bda1b30`). It is in `staging-cron.yml`; it was in `PENDING_ROUTES` until the M6 merge (removed in `4d55dfc`, see [Unreleased]).
- **Remote e2e coverage.**
  - 37 staff spec files run remotely on TSUP fixtures (T6-17).
  - J1–J4 and the M3/M4 journeys run remotely (T6-16).
  - 22 staging smoke tests cover the WF-IDs that had no remotely runnable test (T6-19).
  - `scripts/wf-coverage.mjs` reports per-WF ran / passed / skipped. With `--strict` it is the D1 gate on staging (`38414f8`).
  - WF-123's forced-error route is served on staging behind the test-support guard (`a9316ba`).
- **CI.**
  - `lighthouse-staging.yml`: a Lighthouse gate on six staging pages (`8658107`, `487066a`).
  - `e2e-preview.yml` runs `verify.sh all --base-url` on M6 deployments (`e28e907`).
  - `security.yml` gates `pnpm audit --prod --audit-level high` (`cc263cf`).
  - Staging e2e and Lighthouse share one concurrency group (`9439481`).
- **Schema.**
  - Migration `20261205000000_m6_role_statement_timeout`: a 5 s role-level `statement_timeout`, Perf S7 (`eebe381`).
  - Migration `20261205100000_m6_payments_cleared_at_idx`: index `payments (cleared_at, id)` for the STL-10 export, performance P4 (`e917465`).

### Changed
- **Release switch removed (T6-00).** `FF_RELEASE_M5_MONEY_SUPPORT`, the `money` gate and every conditional on it were removed (`b82534e`, `d10f252`), so the M5 entry points are unconditional. No release switch remains, and the flag registry has no `release` kind (100 → 99 flags in the seed). Tests were rewritten, not deleted.
- **Streamed exports.** The AUSR-07 user CSV and the STL-10 finance CSV stream in keyset pages (`77caee0`). The STL-10 XLSX streams as a deflated zip (`7cdc3b0`, performance P1).
- **File URLs.** Public file URLs in DTOs are root-relative (same origin as the page), and the search query is emphasised at the already-loaded weight 600 (`4358a1f`, `0ae4afe`). Staging mobile Lighthouse for search went from 85 to 96 (runs 47415454599 → 47434731424).
- **Dashboard first paint.** The admin (WF-058) and supplier (WF-035) dashboards render their LCP element in the first HTML (`63f04f5`). Measured locally at 100; on staging (run 47495601048, mobile median) admin 96 and supplier 100.
- **Build.** The preview seed and the renditions backfill run on `DATABASE_URL_UNPOOLED` (`e8ab3fb`). `develop` builds run the image-renditions backfill (`87d64d0`).
- **UX and accessibility.**
  - Focus moves after a rejected submit only if focus has not moved since; this is the shared `deferFocus` guard (`775a624`).
  - WF-074 audit filters get an actor search, action-group and entity-type lists, and short IDs (`4cd76fc`, `5d9c9a4`).
  - Support breadcrumbs on the admin dispute pages, with one list name (`5110d04`, `6ca03ab`).
  - One style for the Search and Assign buttons (`095eccb`).
  - A sidebar scroll hint (`42dd344`, `9510b36`).
  - 44 px hit areas below md (`c052646`, `94d8566`).
  - Button `wrap` for the checkout supplier button (`84192bb`, `1915d9f`).
  - Checkout review focuses the first invalid control (`e9c8632`).
- **Staging noindex check.** `verify.sh` `staging-noindex` now needs both the `X-Robots-Tag` header and an exact `Disallow: /` line (`38414f8`). Its staging curls send the Vercel bypass header when it is set (`530b760`).

### Fixed
- `%`, `_` and `\` match literally in every substring search (`50a85c6`).
- The 2FA attempt-limit session end is retried once on failure, and the request id is logged (`404bfae`).
- WF-020's checkout button label wraps inside the button at 375 px (`84192bb`).
- The remote SEO specs sample only seeded records, so a deleted journey product in the cached sitemap no longer fails them (T6-18).
- Remote e2e paces auth calls across workers and waits out 429s (`427d80a`). The WF-057 idle-warning specs move the page clock on deployed apps (`18bb97d`).
- Long names and e-mails no longer widen the admin and support tables at 1280 (WF-059, `807df4e`).
- Ticket category scope is compared under the `can()` key in the support list scopes and filters (WF-078, `4ff6e58`).
- The page is inert while a Select list is open, so axe `aria-hidden-focus` no longer fires on WF-074 (`36b1c4c`).
- The inquiry modal shows "Discard this inquiry?" on Esc right after typing (WF-006, `9c7817f`).
- Remote e2e paces WF-002 category page loads past the shared public-read budget (`4ff26d5`) and waits for UPL-02 before the order document upload message (`d53f660`). Lighthouse has its own concurrency group (`68b74b7`).

### Security
- **S6-1 (CRITICAL), closed.** Failed-test traces in public workflow artifacts held staging CI secret values.
  - Code fix (`277b651`): no traces on remote runs, a secret scan before every artifact upload (`scripts/ci/scan-artifact-secrets.sh`), 3-day retention, and the URL redacted in the log.
  - Founder actions B-109 steps 1–2 done (`ba9ee71`): every workflow artifact deleted and the staging secrets rotated. The security re-check closed S6-1 (`docs/reviews/M6/security.md`).
  - Follow-up (`ffffa5a`): the remote e2e report is redacted before the scan, and remote runs write no HTML report, after the scan blocked the upload of run 47505419563.
  - Still open: S6-1R (MEDIUM, founder reviews `audit_logs` rows with `test_support.%`, B-109 step 3) and S6-4 (LOW, Dependabot alerts and CodeQL off, B-109 step 4).
- S6-5: `minimatch` pinned to 11.0.10 (`325f90b`).
- TSUP ownership needs both trade parties (S6-2, `19331ff`). TSUP-07 ages dispute `created_at` / `investigation_started_at` (`a41bcee`).
- `APP_ENV=production` requires an `https:` `APP_BASE_URL` (SEO-M6-01, `31648b4`).
- `pnpm audit` reports no known vulnerabilities (after S6-5).

### Known issues
See `docs/KNOWN_ISSUES.md` (rows marked "(M6)"), including:
- S6-1R / S6-4 (B-109 steps 3–4);
- the `@WF-120` upload test flake at 1280 and the CI-report redaction note;
- UX-M6-4 (WF-074 role and action-kind filters);
- A11Y-M6-07;
- SEO-M6-03/04;
- SEO-17 (a production-launch blocker);
- the P5 collation check;
- reviewer N-3 (export audit count) and N-4 (remote evidence depth);
- the 2FA 429 note;
- the staging run time of about 2.5 h;
- B-83 (the staging cron schedule).

## M5 Money, trust, support — merged into `develop` as `c53b7fc` (PR #41, 5 Dec 2026)
Branch `m5-money-trust-support`, merged (PR #41). The notes below were written before the merge. Evidence: `docs/TRACEABILITY.md` (126/126 screens Done, 445/445 APIs done; `node scripts/trace-check.mjs M5` PASS), `docs/API_INVENTORY.md`, `docs/TEST_RESULTS.md` and the review reports in `docs/reviews/M5/`.

### Added
- **Payments and clearance.** Finance dashboard and operations: a clearance queue on one eligibility predicate (Pending Clearance, eligible 3 days after confirmation, no open dispute, not held), Clear moving the order to Payment Cleared → Completed in one transaction, Finance holds with a reason and release to the stored prior status, dispute holds, and receipt and refund records (WF-099, WF-071; PAY-01…09; CTO D2–D4). Finance Exceptions list (STL-09).
- **Settlements.** Batches per supplier and currency with a `bank_last4` snapshot. The two-person rule applies above $50,000: the first approval is a non-status update and a second, different Finance user moves the batch to Processing (409 `second_approver_required`). Mark paid with a bank reference moves the payments to Settled. Also mark failed (Super Admin alert) and retry, plus CSV / XLSX exports (WF-102; STL-01…07, STL-10; CTO D5).
- **Invoices and FX.** Invoice records from an uploaded PDF or the order's PI / CI document (WF-100, WF-101; INV-01…08; CTO D6), buyer invoices (WF-028; INV-05/06), supplier finance with payments, settlement history, payouts history and invoices (WF-053, WF-054 tracking-only; SFIN-01…04), and the USD/BDT rate screen (WF-103; FX-02/03).
- **Disputes.** Buyer and supplier intake within the BR-DSP-04 window, with category, claimed amount and evidence; the case view shares the intake route (WF-105; DSP-01…08; CTO D7). The admin list and board (WF-072 = WF-106) and the case detail (WF-073 = WF-107) support assign, investigate, request info from a named party, resume, escalate (non-status), a 3-way thread with internal notes (WF-108) and resolve with a decision and a refund cap (WF-109). Holds are released on the last open dispute; ADSP-01…12; `dispute_events` timeline.
- **Support console.** Agent dashboard (WF-077), ticket list with saved views, SLA indicators and bulk actions (WF-078), queue view with manual assignment (WF-080), and ticket detail (WF-079). The detail has assign, reply / internal note, pending / resume, resolve with type and summary, reopen, merge, escalations with a target-team close (TKT-15/16), KB links and canned responses. Also: create on behalf (incl. the `internal` channel), customer lookup, the SLA dashboard with read-only BR-TKT-02 targets and escalation rules (WF-081, D-10), knowledge base and editor (WF-082, WF-083, D-10), support settings and team (WF-084, D-10), and supplier support tickets at `/supplier/support`.
- **Admin platform.** Dashboard on live queries (WF-058; ADASH-01, metric definitions B-100). Audit log search with a JSON diff, entity timeline, own-area scope, masked finance values and an audited Super Admin export (WF-074; AUD-01…03). System settings with maintenance mode, the settings index and the sections roles (custom roles ROLE-01…04), notification templates (NTPL-01/02), marketplace, orders and security (WF-075; SET-01/02).
- **Notifications.** Buyer and supplier notification centres with the 05 §13 type filter and preferences (WF-055, `/buyer/notifications`; NTF-01 `type`, NPREF; SMS "later"), plus supplier profile and security settings. ORD-15 buyer order facets replace the second ORD-05 call (C5-3).
- **Jobs.** CRON-07 ticket SLA (at risk / breached / first response events, escalation rules, auto-close 5 days after resolution) and CRON-08 dispute auto-close 7 days after resolution, both in `staging-cron.yml` (pending until the merge). CRON-06 auto-clear is behind FF_AUTO_CLEAR (off).
- **Schema.** Migration `20261203100000_m5_money_trust_support` adds hold state, settlement approvals, dispute and ticket events, escalations, canned responses, notification templates, custom roles and flag-only tables. Two T5-28 migrations add a refused-keys CHECK and three performance indexes. The seed covers every payment, settlement, dispute and ticket status.
- **Design system.** Settlement, dispute and ticket badges, `SlaIndicator`, `MaskedAmount`, `TwoPersonApprovalBanner`, `EvidenceGallery`, `CaseThread`, `QueueBoard`, KPI tiles and charts, `JsonDiff`, with a `/__styleguide/money-trust` page.
- **Proposed features behind off flags** (founder items B-96…B-106, issues #28–#33 and #36–#40): escalation routing, refund outcomes, invoice status, settlement guards, editable platform settings, dispute party resume, bank-change alerts, FX rate band and aggregate two-person bar. B-104…B-106 are logged only.
- **Tests.** API tests for every M5 operation (full suite 1337/1337 at T5-29). Playwright specs tagged `@WF-xxx` for every M5 screen. The M5 permission matrix, concurrency and impersonation specs. The journeys `@J1`, `@J3`, `@J4`.

### Changed
- Release switches: `FF_RELEASE_M3_QUOTING` and `FF_RELEASE_M4_ORDERS` were removed (T5-00, C5-5). `FF_RELEASE_M5_MONEY_SUPPORT` ships on, so the buyer, supplier, admin and support navigation and the M4 entry points reach the M5 screens: WF-026 "Report a problem" and invoices, WF-050 "Report issue" and "View settlement", WF-069 linked tickets and disputes (T5-19, CTO D1). The M0–M4 specs now assert those entry points as visible.
- AORD-04 force status still refuses `payment_cleared` / `completed`; clearing goes through PAY-05 (C5-4, CTO D4).
- Performance fixes from the M5 review: public first-load JS is back under budget with Turbopack `minChunkSize` 10 KB (PDP 305.8 → 273.7 KB, `409e694`). TKT-02 views, sorting and counts run in SQL, SLA-01 uses one GROUP BY, AUD-01 uses an exact public-id match, AUD-03 streams its CSV, ADASH-01 counts tickets in SQL, and new ticket / job-failure / accepted-order indexes were added (`fe75b2b`, `5af95c3`, `1b3273c`, `eae6cc7`, `c4f0349`, `c95a0e1`).
- UX and accessibility fixes from the M5 review: focus never drops to the body after an action, the approval chip reflows at 320 px, work queues are tables from about 1150 px, the dispute rail shows at 1280, long names wrap, and copy was improved (`dfb091a`, `ff5cdff`, `bd6151c`, `a6a34b1`, `0389a5e`, `b834043`).

### Fixed
- A payment held from Payment Received no longer gets stuck when delivery is confirmed during the hold (reviewer R1, `66108bf`).
- PAY-08 refuses a refund while the payment is in an unpaid settlement (R3, `afe768c`). An escalation rule's reassign no longer leaves a ticket without an assignee (R4, `26338d4`). TKT-05 links only records of the ticket's company (R7, `9fed53e`). Staging cron no longer lists the M4 jobs as pending (`6dd2e91`).

### Security
- The two-person bar uses each order's frozen USD rate, so an FX-03 change cannot avoid the second approval (S1 HIGH, `a71c817`).
- Custom roles cannot grant `admin.staff.manage`, `admin.settings.roles`, `admin.settings.security` or `admin.users.reset_access`; a DB CHECK backs this (S3, `0c814fc`).
- View-as is read-only in the services too: notification and own-ticket writes and the Contact Support forms (S4, `d165d4d`, `51a45a7`). Merged-ticket messages follow the caller's ticket scope (S5, `357645c`). An invoice's currency must match its order (S6, `9fe0282`).

### Known issues
See `docs/KNOWN_ISSUES.md` (rows marked "(M5)"):
- the review reports are not yet refreshed after T5-28;
- UX-7 / 10 / 11 / 13 and A11Y-6;
- buffered finance and user exports;
- a refund in a Failed settlement needs a decision, as does the B-30 reassign;
- unescaped `%` / `_` in substring search;
- Lighthouse was not run;
- the experimental Turbopack `minChunkSize` setting;
- security S7 (receipt upload purpose, flag off).

## M4 Orders and fulfilment — merged into `develop` as `5d49f0b`
Branch `m4-fulfilment`, merged (PR #25). The notes below were written before the merge. Evidence: `docs/TRACEABILITY.md` (98/98 screens Done, 332/332 APIs done; `node scripts/trace-check.mjs M4` PASS), `docs/API_INVENTORY.md`, `docs/TEST_RESULTS.md` and the review reports in `docs/reviews/M4/` with their "Fixes (T4-43)" sections (reviewer, qa, ux-reviewer, accessibility and seo `BLOCKING=0`; security `CRITICAL=0 HIGH=0`; the one performance blocking finding, P1, fixed in `670cae1`). `./scripts/verify.sh M4` passed at `2f4e4cf` (unit 1517, api 1126, e2e 3114 passed / 0 failed / 581 skipped); the gate re-runs after the T4-43 fix loop in T4-45.

### Added
- **Buyer ordering.** "Request order" adds lines to one Draft per supplier (the cart; ORD-01, CTO D6, direct-order price BR-ORD-37 / B-93), checkout with review & shipping, payment terms and confirmation (WF-020…023; ORD-02…04), buyer dashboard (WF-024; BDASH-01), orders list and detail with lifecycle, timeline, items, payment status, documents, messages, cancel, reorder and confirm delivery (WF-025, WF-026, WF-095; ORD-05…13), shipments list and tracking (WF-027, `/buyer/shipments`; BSHP-01…03).
- **Supplier fulfilment.** Orders list and detail with accept / reject, processing, documents, mark ready, create shipment and remind buyer (WF-049, WF-050; SORD-01…12), Convert inquiry to order (WF-045; SINQ-08, CTO D7), assignable members SINQ-13, shipping dashboard and shipment detail with manual tracking, events, delay and documents (WF-051, WF-052; SSHP-01…07, CARR-01).
- **Operations.** Order monitor with exceptions first, lifecycle map, order detail with interventions (hold, release, force status, extend deadline, cancel, flags), shipment monitor and exception detail with nudge, notes and mark delivered with staff-only evidence (WF-068…070, WF-091, WF-098; AORD-01…13, ASHP-01…07).
- **Jobs.** CRON-04 auto-cancel after 5 days and CRON-05 auto-confirm after 7 days, with effective deadlines on every read and write (ADR-010, CTO D12); batched notices (`NoticeBatch`, also used by CRON-02/03, T4-F1).
- **Order state service and order access** (ADR-010): one transition helper with audit and `order_events` rows in the same transaction, one order-access module for reads, file purposes and masks; one payment tracking record per accepted order (CTO D1).
- **Image renditions.** 320 / 640 / 1200 px WebP renditions for public images, UPL-09 `?w=`, `srcset` / `sizes` on public pages, idempotent backfill (T4-F7).
- **Proposed features behind off flags** (founder items B-84…B-95): order exception rules, document locks, shipment reassign, multiple shipments, hold pauses timers, reminder limits, suspended-supplier orders, delivery-condition alerts, order notices, supplier reviews (ORD-14), shipment incidents (ASHP-06/07), and from T4-43 B-94 `FF_INQUIRY_REOPEN_ON_DRAFT_END` and B-95 `FF_BLOCK_SELF_ORDERS` (`06ea830`).
- **Tests.** API tests for every M4 operation; Playwright specs tagged `@WF-xxx` for all M4 screens at 5 widths; the M4 permission matrix (62 operations × 17 actors, 1,284 checks); race tests through real HTTP; the journey `e2e/journeys/m4-fulfilment.spec.ts`.

### Changed
- Release switch `FF_RELEASE_M4_ORDERS` is on: "Request order", order links from RFQs, quotations and inquiries, Convert to order and the order / shipment navigation reach the M4 screens (CTO D11).
- ATRD-06 staff notes are `staffNotes` (T4-F2); the staff quotation thread uses the shared side SQL (T4-F4).
- Public first-load JS is about 108 KB gzip smaller than before the fix (`/` 388.3 → 279.9 KB): `@tenzen/ui` and `@tenzen/shared` are side-effect free and public islands load no Zod; bundle budgets lowered (`670cae1`). `og:image` and Product JSON-LD use the 1200 px rendition (`a527e16`).
- Lists, tab counts and the lifecycle map use the effective status (`037ce7b`); the AORD-01 monitor computes signals once per call, ASHP-01 counts run concurrently with a new `shipments (updated_at DESC, id DESC)` index (`6a05569`).
- UX and accessibility fixes from the M4 review: table fit, mobile cards, dashboard blocks, honest deadline and confirmation copy, focus management after steps and interventions, first-field dialogs, 44 px targets (`8ed63e4`, `28c2b7a`, `f47866b`, `7563cc9`, `4483f6d`, `0229972`).

### Security
- ORD-12 documents zip: current versions only, capped at 50 files / 200 MB, streamed, `export` rate class, one audit row per archive including "view as" (M-1, M-2, `9cacf7f`).
- Staff-only reasons no longer reach parties in notices (L-1); force status refuses `payment_cleared` / `completed` in M4 and maps unique clashes to 409 (L-3, L-4, `229a8e6`; WF-069 picker `7563cc9`); summed quantities and order money are bounded (L-5, `3004cc2`); UTC and statement budgets are pinned per transaction and as startup options, with a 10 s pool wait (L-6, `123ffe5`, `05a7b81`).
- A buyer cancel that loses a race with accept is 409, not 403 (QA S3, `229a8e6`); staff never read buyer cart Drafts (R-3, `524b878`).

### Known issues
See `docs/KNOWN_ISSUES.md` (rows marked "(M4)"): UX-12 Draft cancel label, perf N15 (M5), stored admin-order signals, Perf S7 role-level `statement_timeout` (M6), staging renditions backfill (M6), B-83 staging cron schedule, the remaining pg warning from Prisma.

## M3 Quoting — merged into `develop` as `a5c064b`
Branch `m3-quoting`, merged (PR #10) after `VERIFY M3: PASS` at `c8c7945`. The notes below were written before the merge. Evidence: `docs/TRACEABILITY.md` (80/80 screens Done, 270/270 APIs done; `node scripts/trace-check.mjs M3` PASS), `docs/API_INVENTORY.md`, `docs/TEST_RESULTS.md` and the review reports in `docs/reviews/M3/` (all `BLOCKING=0`; security `CRITICAL=0 HIGH=0`). The milestone gate `./scripts/verify.sh M3` (T3-39) later passed at `c8c7945` (8 checks).

### Added
- **Buyer RFQs.** RFQ create as four steps plus Preview with autosave, `/rfq/new` sign-in prompt for guests (WF-014/015; RFQ-01..03, CTO D1); My RFQs with status tabs (WF-016; RFQ-04, RFQ-10); RFQ detail with supplier responses, shortlist, request revision, reject, accept, edit, extend, cancel and close (WF-017; RFQ-05..09, BQT-03..06); quotation comparison of 2–4 quotations (WF-018; RFQ-07); `/buyer/quotations` (BQT-01/02).
- **Accept creates the order.** BQT-06 accepts a quotation and creates the order in Pending Supplier Acceptance in one transaction (ADR-008); the order is shown as text only until M4 (CTO D2).
- **Inquiries.** Buyer inbox and thread with request quotation, convert to RFQ, close and report (WF-019; INQ-02..10); supplier inbox and detail with reply, internal notes, assign, close and send quotation (WF-044/045; SINQ-*).
- **Supplier quoting.** RFQ Marketplace feed and detail with matching / all, filters, save, Not Interested and the verified-to-quote lock (WF-046; SRFQ-01..05); quotation composer from an RFQ or inquiry with auto total and 14-day validity (WF-047; SQT-02..05); quotations list with versions, diff, revise, withdraw and draft delete (WF-048; SQT-01, SQT-06..08).
- **Admin trade monitoring.** Inquiry, RFQ and quotation monitoring lists and details with signals, flags, staff notes, assignment and Remove RFQ (WF-067; ATRD-01..07, ATRD-09..12).
- **Jobs.** CRON-02 quotation validity expiry and CRON-03 RFQ deadline expiry (ADR-008 item 6, effective status on reads).
- **Private trade files.** UPL-05 reads RFQ, quotation and inquiry attachments through one trade-access module (ADR-009).
- **Proposed features behind off flags** (founder decisions pending): quotation templates and freight (FF_QUOTATION_TEMPLATES, B-08), quotation messages (FF_RFQ_MESSAGES, B-71, API only), saved replies (B-73), reason codes (B-74), escalation (B-75), hold for review (FF_TRADE_HOLD, B-70) and others listed in `docs/BLOCKERS.md`.
- **Tests.** API tests for every M3 operation; Playwright specs tagged `@WF-xxx` for all 12 M3 screens at 5 widths; the M3 permission matrix (73 operations × 17 actors, 1,241 checks); `e2e/shell/nav-no-404.spec.ts`; journeys `e2e/journeys/m3-rfq-award.spec.ts` (`@J2`) and `m3-inquiry-quotation.spec.ts`.

### Changed
- Release switch `FF_RELEASE_M3_QUOTING` is on: header Post RFQ, the home RFQ band, category, search and supplier RFQ links, and Request Quote reach the M3 screens (ADR-007 §8); `/rfq` is disallowed in robots.txt and noindex everywhere (SEO-M3-01).
- The supplier sidebar and RFQ pages use the spec term "RFQ Marketplace"; the supplier dashboard KPI counts the matching feed (UX-4, UX-7).

### Security
- On RFQ quotations the buyer stays anonymous to the supplier in every state, including accept and order-created notices (security M3 M-1).
- Idempotency keys are bound to the request target; money inputs reject negative freight and totals above the safe bound; a second live order for a quotation returns 409; SQT-02 reads inquiries through trade-access; `cross-spawn` override (L-1..L-5).

### Known issues
See `docs/KNOWN_ISSUES.md` (rows marked "(M3)"), including Perf S8 (CRON-03 notification fan-out, T4-F1) and the open hold edge cases on B-70.

## M2 Discovery — merged into `develop` as `f87a2c1` (1 Dec 2026)
Branch `m2-discovery`, merged by `./scripts/merge-milestone.sh M2` after `VERIFY M2: PASS` at `fa801a4`. The notes below were written before the merge. Evidence: `docs/TRACEABILITY.md`, `docs/API_INVENTORY.md`, `docs/TEST_RESULTS.md` and the review reports in `docs/reviews/M2/`. The last recorded full gate is the QA run of `./scripts/verify.sh M2` at `bb1faae` (FAIL on defects B1, B3, B4, since fixed and re-checked); the closing gate is T2-34. Traceability: 12 of 18 M2 screens Done; WF-001, 002, 006, 008, 009, 010 wait for the T2-34 gate. All 49 M2 operations are API-tested.

### Added
- **Public discovery.** Homepage (WF-001, CATL-01), category landing `/c/...` (WF-002), product search `/search` with grid and list views, URL filters, facets, sorts and numbered pages (WF-003, WF-004; CATL-02), product card actions (WF-005), product detail `/p/:slug-:id` with a mobile sticky action bar (WF-006, WF-007; CATL-03/04), supplier discovery `/suppliers` and profile `/s/:slug-:id` (WF-008, WF-009; CATL-05..07), and the global search overlay and desktop header results (WF-113, SRCH-01). Search uses Postgres full-text search, pg_trgm typo tolerance per word and synonyms (ADR-006, BR-GEN-17). Every public read goes through one visibility predicate (BR-DISC-05).
- **D-10 screens behind flags (on in staging).** Featured collections `/collections/:slug` (WF-010, CATL-08/10, `FF_COLLECTIONS`), featured and trending suppliers `/suppliers/featured` (WF-011, CATL-09, `FF_FEATURED_SUPPLIERS_HUB`), saved searches and filter sets with daily alerts (WF-013, SAVE-04..07, CRON-09, `FF_SAVED_SEARCHES`).
- **Send inquiry** (INQ-01, moved from M3): shared modal from cards, product pages and supplier profiles, with attachments (XLSX allowed for inquiries only), guest sign-in that resumes the action (BR-AUTH-16) and the supplier notification (BR-NOT-01). The supplier inbox stays M3.
- **Buyer portal.** Saved products and suppliers with sort (WF-012, SAVE-01..03), recently viewed `/buyer/recent` (RECV-01/02), settings for profile, company, addresses, team, security, notifications and region (WF-029; ME-03, BUY-01..06, BTEAM-01..06, AUTH-12..15, NPREF-01/02), help center and my tickets (WF-030; HELP-01/02, RTKT-01..04).
- **Content pages.** About (WF-129), Contact (WF-130; the contact form CONT-01 stays off behind `FF_CONTACT_FORM_TICKETS`), and DRAFT info pages `/how-it-works`, `/trade-assurance`, `/sell`.
- **SEO.** Metadata and canonicals on every public page, Product / Organization / BreadcrumbList JSON-LD with the CSP nonce, `/sitemap.xml` with segments, a default Open Graph image, server-rendered 404 and 5xx for public pages; staging stays `noindex` (ADR-007).
- **Release switches.** `FF_RELEASE_M3_QUOTING` and `FF_RELEASE_M4_ORDERS` (code-only, off) hide RFQ and order entry points until M3 / M4.
- **Database and seed.** M2 schema (addresses, featured suppliers, saved-search kinds, synonyms, search vectors), a fictional discovery seed across the 12 launch categories, help articles and supplier media.
- **Tests.** API tests for every M2 operation; Playwright specs tagged `@WF-xxx` for all 18 M2 screens; the M2 permission matrix, BR-DISC-05 visibility specs (also via TSUP fixtures for remote runs) and the J1 discovery journey `e2e/journeys/m2-discovery.spec.ts`.

### Changed
- Export markets use the spec 04 region codes (CTO decision D10).
- Every app database connection has a 5 s `statement_timeout` backstop; public search keeps its 2 s budget.
- Browse-all facet counts are cached for 60 s per server instance.
- Phones get 44 px hit areas for checkbox and switch rows and segmented controls; fixed bars no longer hide keyboard focus.

### Security
- Workbook uploads are parsed to refuse macro, ActiveX and OLE content; stored file names follow the detected type; ticket attachments are owner-only (security M2 M-1, L-3).
- Public SSR catalogue pages spend the public-read rate budget, and sitemap routes are bounded (M-2, M-3).
- Links accept http(s) only, notification titles carry fixed text, and CRON-09 runs are bounded (L-1, L-2, L-4, L-6).

### Known issues
See `docs/KNOWN_ISSUES.md` (rows marked "(M2)").

## [M1] — 2026-11-30 — Supply side
Branch `m1-supply`, merged into `develop` as `a3196e6` on 30 Nov 2026. Evidence: `docs/TEST_RESULTS.md`, `docs/TRACEABILITY.md` and the review reports in `docs/reviews/M1/`. The last recorded gate run is `./scripts/verify.sh M1` PASS at `c6be7c3` (unit 421, API 395, e2e 1420 passed / 0 failed / 180 skipped; traceability 50/50 screens and 146/146 APIs). The fixes after it (`587c370`, `350b0dd` and later docs commits) have no recorded gate run yet.

### Added
- **Supplier registration** (WF-031 to WF-033). `/onboarding/supplier` has three steps: company basics; legal and bank details (bank details encrypted with a dedicated `BANK_DETAILS_ENCRYPTION_KEY`, last 4 shown); factory, team and terms. It submits for verification (SONB-01..04).
- **Supplier portal.**
  - Dashboard (WF-035) and company profile with legal-field re-review (WF-036, SUP-01..05; BR-VER-08).
  - Team and access with invitations (WF-037, TEAM-01..07).
  - Verification center and resubmission (WF-034, WF-087; VER-01..05), and the public verification criteria page `/legal/verification-criteria` (WF-089, VPOL-01).
  - Products (WF-038 to WF-043; PRD-01..16): list, detail, add and edit with revisions while live, CSV import with image references that sends valid rows to Pending Review (BR-PRD-18, `FF_PRODUCT_CSV_IMPORT`), and moderation appeals (`FF_MODERATION_APPEALS`).
- **Invitations.** `/auth/invite/[token]` accepts supplier team and staff invitations (TEAM-06, TEAM-08, TEAM-09). Tokens are hashed, single-use and expire after 7 days; staff must enrol TOTP before console access.
- **Admin console.**
  - Users and staff (WF-059, WF-060; AUSR-01..13): filters, bulk suspend, staff invitations with several roles, reset access, and read-only, audit-logged impersonation (IMP-01..03, moved here from M5).
  - Suppliers (WF-061; ASUP-01..09) with a detail drawer, notes, suspend and reactivate, and manual level changes.
  - Verification console (WF-085, WF-062, WF-086, WF-088; VCASE-01..14): queue dashboard, case page, compliance review with a document viewer, per-document decisions, and an audit trail.
  - Product moderation queue and detail (WF-063, WF-064; MOD-01..09) with a 24-hour age target (BR-PRD-16).
  - Category taxonomy editor (WF-065; ACAT-01..08) and HS code mapping (WF-066; HS-01..07, `FF_HS_CODE_MAPPING`).
  - Automated flagging rules (WF-090; FLAG-01..06): rule-based, no scoring.
  - A role-specific staff console home (T1-00): each staff role lands on the first console page it can open.
- **Scheduled job.** CRON-01 document expiry (`/api/cron/documents-expiry`): 30-day warning, then expired, with notices. Auto-downgrade is behind `FF_AUTO_DOWNGRADE` (off). On staging it runs from the GitHub Actions workflow `staging-cron.yml`, because Vercel Cron only runs on production.
- **Test-support API** (TSUP-01..05, non-production). `/api/test-support/*` lets remote e2e runs read outbox mail and codes and manage namespaced fixtures. It is served only with `APP_ENV` test or staging and a matching `X-Test-Support-Secret`, and answers 404 otherwise. Startup refuses `TEST_SUPPORT_SECRET` in production.
- **Database.** Four migrations (`20261129050000_m1_supply` to `20261130000200_m1_invite_roles_category_image`): consents, flag hits, internal notes, appeals, product imports, `version` columns for optimistic concurrency (ADR-005), multi-role staff invites, category images. The fictional seed now covers suppliers in every verification state, products in every moderation state, a three-level category tree, flag rules and invites. It stores product images and verification documents so they can be opened.
- **Design system.**
  - New components: `StatusTimeline`, `ConflictBanner`, `DocumentChecklist`, `FieldDiff`, `RichTextEditor` (ADR-DS-004), `MediaGalleryEditor` and `TreeEditor`. They are shown on `/__styleguide/records`.
  - `DataTable` gains `tableFrom`, `mobileStatus` and `mobileFieldLimit`. `FileUpload` gains `label` and `itemExtra`.
- **API contract.** 116 M1 operations in `docs/api/openapi.yaml` (`1.0.0-m1`). Every one is implemented and API-tested (`docs/API_INVENTORY.md`).
- **Tests.** API tests for every M1 operation and Playwright journeys tagged `@WF-xxx` for all 27 M1 screens. Also a cross-role supply journey (`e2e/journeys/m1-supply.spec.ts`) and the M1 permission matrix (`e2e/security/m1-permission-matrix.spec.ts`).

### Changed
- **Container queries in portal and console layouts.** The portal and console `<main>` is now a CSS container. M1 screens and `DataTable` respond to the content width rather than the viewport, so layouts hold beside the sidebar at 768 px (UX-21, UX-22).
- **No `sm:` variant.** The remaining `sm:` classes, which generated no CSS, were replaced with `md:`, and ESLint now rejects `sm:` (UX-2).
- **CSP.** The Content Security Policy uses a nonce-based `script-src` with `strict-dynamic`.
- **Uploads.** Uploaded images are re-encoded, and non-image files download as attachments. Public files are served only while the entity that owns them is public (UPL-09).
- **Seed repairs.** Seed data already on staging is repaired only while each row still holds the old seed value: supplier categories and employee ranges, flag-rule conditions, names and descriptions, flag hits, and stored images.
- **Staging secrets script.** `scripts/ops/staging-secrets.sh` can now create `TEST_SUPPORT_SECRET` / `STAGING_TEST_SUPPORT_SECRET` and rotate `CRON_SECRET` into `STAGING_CRON_SECRET`. It prints names only.

### Fixed
- **Verification.** The assignee can start the review again on a resubmitted case (QA B1). Legal edits on an approved company can no longer bypass re-review (R1).
- **Product and company files.**
  - Images and documents of products and companies that are not public load for their suppliers and for moderators through the authorised UPL-05 path (R2, NF-1).
  - Files added in a product revision stay attached to the revision until it is approved, so they are not served publicly before moderation (M-1).
- **Appeals.** Appeal attachments are stored and shown to moderators, and a suspended supplier cannot appeal (S3, S4).
- **Impersonation audit.** Audit rows written during impersonation record the staff member (S5, M-2).
- **Document review.** A document can no longer be replaced while its case is in review, and a decision must name the file the reviewer viewed (M-3).
- **Re-review cases.** Reopening a case for re-review clears the assignee and notifies Verification (S2).
- **Test-support fixtures** use reserved `ns-…` namespaces and cannot touch seeded accounts (M-4); fixture resets also remove their stored files (L-6b).
- **Staff bank data.** Staff see only the bank name and last 4 digits (L-2).
- **Accessibility.** Focus is kept after removed triggers and invalid submits; required radio groups expose `aria-required`; the conflict banner is quieter (A11Y-01 to 08, 11, 12, 14).
- **Registration (NF-8).** The `legal_bank` step refuses only real legal changes during a re-review and shows a held-for-review notice.

### Security
- **Security review.** `docs/reviews/M1/security.md` reports CRITICAL=0 HIGH=0, and MEDIUM findings M-1 to M-4 are fixed.
- **Authorization.** Every M1 endpoint checks its permission key and ownership on the server. Another company's record returns 404.
- **Flagging rules.** The editor is limited to Super Admin and Verification (`admin.settings.verification`), and Moderator, Support and Finance are denied.

### Known issues
See `docs/KNOWN_ISSUES.md`:
- UX-34 wide admin tables at 1280 and 1440 px
- nits UX-35 to UX-38 and A11Y-09, 10 and 13
- security lows L-1, L-3 to L-5 and L-6a

Founder blockers:
- B-54: staging test-support and cron secrets not set
- B-55: the strictest-reading policy needs confirmation
- B-49 to B-53, B-56, B-57 and B-59: proposed defaults

## [M0] — 2026-11-30 — Foundations
Merged into `develop` as `2ce13e9` (PR #5) by `./scripts/merge-milestone.sh M0`. Evidence: `docs/TEST_RESULTS.md`, `docs/reviews/M0/qa.md`, `docs/TRACEABILITY.md`.

### Added
- **Development kit.** Claude Code orchestration, agents, skills, hooks, verification gates, program runner and documentation templates.
- **Kickoff and planning.**
  - Founder rulings D-01 to D-26 and ADR-001 to ADR-004.
  - Feature, wireframe, API, business-rule, roles and workflow inventories, the M0 task plan and the blocker log.
- **Repository.**
  - pnpm workspace with `apps/web`, `packages/shared`, `packages/db` and `packages/ui`.
  - Strict TypeScript, ESLint flat config and Prettier.
  - Exact-pinned dependencies, with an `effect` override for a Prisma transitive advisory.
- **Shared library** (`packages/shared`).
  - ID, money and date helpers.
  - The permission matrix (spec 12), status machines, workspace rules (D-13), feature-flag registry (D-10), upload rules (D-25 J5), auth policy constants.
  - Zod schemas shared by the API and the UI.
- **Database** (`packages/db`).
  - Prisma 7 with the `pg` adapter and the complete V1 schema: 58 models, `pg_trgm` and `citext`, ID counters.
  - Constraints and an append-only audit-log trigger.
  - M0 auth, upload, rate-limit and idempotency tables.
  - `writeAudit()` helper and an idempotent fictional seed (spec 11, D-20).
- **Design system** (`packages/ui`).
  - Tailwind v4 theme generated from `design/tokens`, self-hosted fonts.
  - Radix-based component library with status-badge mapping.
  - Non-production style guide at `/__styleguide` (WF-117 to WF-128) and ADR-DS-001.
- **App shell.**
  - Marketplace header, mega menu, search overlay, notifications panel, account menu with role-aware workspace switcher, and footer.
  - Buyer and supplier portal shells, and admin and support console shells.
  - 404, 500 and maintenance pages (WF-110 to WF-116, WF-122 to WF-124).
- **Auth.**
  - Better Auth server with email + password, 6-digit email verification code, password reset, and TOTP 2FA with backup codes.
  - Sign-in, sign-up, verify-email and buyer onboarding screens (WF-131, WF-132).
  - Admin and support staff sign-in with mandatory TOTP (WF-056, WF-057, WF-076).
  - Staff 30-minute idle timeout, failed-sign-in lock, OTP resend cooldown, and refusal of non-staff accounts on staff sign-in.
- **API layer** (`/api/v1`).
  - A `route()` wrapper with request ids, same-origin check, session and staff 2FA enforcement, permission checks, rate limits, Zod validation, ownership (404), idempotency keys and a shared error model.
  - M0 endpoints:
    - HLTH-01, CFG-01, CAT-01
    - AUTH-01..11, ME-01/02, ONB-01
    - UPL-01..09, NTF-01..04
  - OpenAPI 3.1 contract in `docs/api/openapi.yaml`.
- **File storage** (ADR-004).
  - Private Vercel Blob store with authorized, short-lived downloads and audit of private access.
  - Public-image route.
  - Local-disk driver for development and test.
- **Email.** Outbox driver, plus a Resend driver that redirects every staging message to a sandbox address.
- **Feature flags.** Database-backed overrides of the shared registry, exposed through CFG-01 and ME-01.
- **Tests.**
  - Vitest `unit` and `api` projects; the API tests run against a real PostgreSQL.
  - Local embedded PostgreSQL (ADR-003).
  - Playwright at 375, 390, 768, 1280 and 1440 with axe checks on every screen.
  - Server and browser permission-boundary suites.
- **CI and deployment.**
  - GitHub Actions `ci` (runs `verify.sh ci` on a `postgres:16` service), `security` (osv-scanner, `pnpm audit`, TruffleHog) and `e2e-preview` (runs against deployments with the protection-bypass header).
  - Vercel staging build (`scripts/vercel-build.sh`: migrate, seed, build). It refuses production.
  - Founder scripts for staging secrets and email.
- **Documentation.** System architecture, test plan, web route inventory, deployment guide, environment setup, design system, database schema and API reference.

### Changed
- Notification preferences and requester tickets moved to M2.
- Impersonation (IMP-01..03) moved to M1. Its endpoints return 404 in M0, which is tested.
- Staging email uses the outbox until `EMAIL_SANDBOX_REDIRECT` is set (B-45).

### Fixed
- AA-compliant contrast for primary button text.
- Next 16 static route handlers receive `params` as `{}`.
- Seed never uses the dev-only password on Vercel builds.
- Duplicate feature-flag names removed (`FF_BULK_IMPORT`, `FF_MODERATION_APPEAL`).
- Staff password reset returns to the right console.
- Portal 404 and 500 actions wrap at 768px.
- Account and region menus are non-modal.

### Security
- Staging and previews send `X-Robots-Tag: noindex, nofollow`, and `robots.txt` disallows everything.
- Production builds are blocked three ways: the ignored-build step, `git.deploymentEnabled.main=false`, and `vercel-build.sh`.
- Secrets live only in Vercel and GitHub secret stores. Staging rejects missing or dev-only secrets at startup.

### Known issues
Open QA findings are QA-01 to QA-07 in `docs/reviews/M0/qa.md`, none blocking:
- no staff session-timeout modal
- the console guard and the workspace switcher disagree on staff console access
- the FileUpload component has no API adapter yet
- BR-ACC-05 is enforced while still `proposed`
- `@smoke` is not part of the gate

Open blockers:
- B-44: the local network cannot reach the `*.vercel.app` edge
- B-45: staging email is in Resend test mode
