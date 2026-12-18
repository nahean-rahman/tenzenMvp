# Final production readiness audit (soft launch at app.tenzen.shop)

Owner: release-manager. Written 18 Dec 2026 by tech-writer / release-manager on `docs/production-launch-package` (from `develop` @ `9dbf2ec3`, PR #68). Sources: the founder's mission (`.tenzen/MISSION-2026-12-18.md`, including the three conditions added later the same day), the lead's decisions and verified facts of 18 Dec 2026, and six specialist reviews run this session (business rules and finance, security, infrastructure, GitHub and cost, product and docs, PR #68). Where a specialist and the lead differ, the lead's verified facts win.

Companion documents: [FINAL_PRODUCTION_CHECKLIST.md](FINAL_PRODUCTION_CHECKLIST.md) (what to do, in order), [PRODUCTION_DEPLOYMENT_RUNBOOK.md](PRODUCTION_DEPLOYMENT_RUNBOOK.md) (exact commands), [PRODUCTION_CUTOVER_AND_ROLLBACK.md](PRODUCTION_CUTOVER_AND_ROLLBACK.md) (DNS, Phase 1 and the Phase 2 plan), [SOFT_LAUNCH_OPERATIONS_GUIDE.md](SOFT_LAUNCH_OPERATIONS_GUIDE.md) (daily procedures), [POST_LAUNCH_ROADMAP.md](POST_LAUNCH_ROADMAP.md).

**Rule for this document:** an item is DONE only when it was verified in this session (command, code read or API response) or merged into `develop` with green CI. Work that sits in an open PR is OPEN, even when that PR's CI is green.

## 1. Executive summary

**Verdict (18 Dec 2026): NO-GO for production today. CONDITIONAL GO once every P0 below is closed and the founder replies "deploy now".**

- **The code is in good shape.** On `develop` @ `9dbf2ec3`: lint and typecheck are clean, unit 2052/2052, API 1463/1463, `migrate-check` reports no drift and `pnpm build` passes. The security review found no critical or high code vulnerability, and `pnpm audit --prod` reports 0 vulnerabilities.
- **What blocks production is configuration, policy and content, not code.**
  - Payment model A or B is undecided (F-01).
  - The production flag list (D-32), invite-only sign-up (D-33), fail-closed e-mail, production crons and the gated production build exist only in **open** PRs #70 and #72.
  - The legal texts are placeholders (L-01). E-mail has never been delivered for real (E-04).
  - No production database, Blob store, env vars, domain or protection setting exists (I-01, D-01, S-01, I-02).
- **The mobile condition is not met yet.** The founder made a 375–430 px audit of all four apps on iOS Safari and Android Chrome a condition before deploy (MB-01). No mobile PR existed when this document was written.
- **Browser evidence for the current `develop` is pending.** The `e2e-preview` run on `9dbf2ec3` (run 50300577424) was **still running** when this was written (`gh run list --workflow e2e-preview.yml`). The last completed full staging run is 49083838261 on `b1b33b0` (13 Dec 2026: `VERIFY all: PASS`, 1866 passed, 0 failed).

Counts by priority (section 4): P0 = 19, P1 = 33, P2 = 16, P3 = 8, plus 8 informational rows. No P0 is DONE yet; the P0 items that are built sit in open PRs or wait for the founder.

## 2. Verified QA evidence (this session)

| Check | Result | Evidence |
|---|---|---|
| Lint | clean | lead's QA baseline on `develop` @ `9dbf2ec3` (after PR #68 merged) |
| Typecheck | clean, after the stale `apps/web/.next/dev/types` left by a dev server was deleted | lead's QA baseline |
| Unit tests | 2052 / 2052 (145 files) | lead's QA baseline |
| API tests | 1463 / 1463 (127 files) | lead's QA baseline |
| Migrations | `migrate-check` OK: no drift; `pg_trgm` and `citext` present | lead's QA baseline |
| Build | `pnpm build` OK | lead's QA baseline |
| Playwright locally | **not run** | lead's QA baseline |
| Playwright on staging (`develop` @ `9dbf2ec3`) | **still running** when written: run 50300577424, `in_progress` since 13:01 UTC | `gh run list --workflow e2e-preview.yml` |
| Last full staging run | `VERIFY all: PASS`, 1866 passed, 0 failed, 2 flaky (passed on retry), on `b1b33b0` | e2e-preview run 49083838261, 13 Dec 2026 |
| PR #68 | reviewed (verdict MERGE, no fix needed), squash-merged as `9dbf2ec3`. Its e2e and lighthouse checks were by-design skips (only `develop` and `m<N>-*` deployments run them) | `gh pr view 68`; e2e run 50294972174 log "Deployment ref is not develop or a milestone branch; skipping." |
| Staging DB | 32 / 32 migrations applied | Vercel build logs (PR #68 preview at 12:24 UTC applied `20261218000000_backfill_quote_order_placed_by`; the `develop` build at 12:58 UTC reported "No pending migrations to apply.") |
| Dev DB (`tenzen-dev`) | was 5 migrations behind; migrated by the lead today | lead |
| Dependencies | `pnpm audit --prod`: 0 vulnerabilities (387 dependencies) | security review |
| Business rules | 381 rows: 244 approved + 115 approved (D-31) + 22 rejected + 0 proposed | row count of `docs/BUSINESS_RULES.md` this session; summary table `BUSINESS_RULES.md:404-409` |
| API counts | OpenAPI 464 operations = API_INVENTORY 464 rows (identical ID sets) = 448 concrete route handlers + 15 AUTH operations via `/api/auth/[...all]` + SLA-03 (no route by design, B-101) | `grep -c x-api-id` and a row count of `docs/API_INVENTORY.md` this session (M0 30, M1 117, M2 50, M3 75, M4 64, M5 124, M6 4); 375 `route.ts` files under `apps/web/src/app/api` |
| Vercel protection | `ssoProtection.deploymentType = "all"` | Vercel API `get_project tenzen-mvp`, this session |
| Production resources | none: no Production env vars, no database, no Blob store | infra review (`vercel env ls`, names only) |
| DNS | Cloudflare zone; wildcard `*.tenzen.shop` A → the WordPress host, so `app.tenzen.shop` resolves to WordPress today | infra review (DNS-over-HTTPS); lead's read-only `dig` |
| Autonomous runner | paused by the lead (`~/tenzenMvp/.tenzen/PAUSE` exists; 6 of 6 specialists voted "pause") | file present this session |

## 3. Pull requests in this mission

State as reported by `gh pr list` when this document was written (18 Dec 2026, about 13:20 UTC).

| PR | Branch | State | Change |
|---|---|---|---|
| #68 | `fix/e2e-findings-2026-12-18` | **merged** (`9dbf2ec3`) | Bugs from the 18 Dec end-to-end run: accepting a quotation now sets `placed_by_user_id`, plus an idempotent backfill migration; RecordId heading size, quotation drawer footer, carrier field, UTC hints, delivered date |
| #69 | `ci/actions-cost` | **open** | Actions cost: no `push` CI on develop, docs-only fast path, gate job outside the `staging-shared-db` concurrency group (fixes the cancelled-develop-run bug), docs-only develop commits skip e2e and Lighthouse, timeouts, Dependabot monthly and grouped, `.gitignore` fix. About 4,380 → 2,820 min/month if private |
| #70 | `feat/soft-launch-guards` | **open** | D-32 `PRODUCTION_FLAGS` (77 flags, approved-off flags can never be on in production), D-33 `SIGNUP_MODE` / `SIGNUP_ALLOWLIST`, production requires `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM`, `BLOB_READ_WRITE_TOKEN` and a ≥ 32-character `CRON_SECRET` and refuses `EMAIL_SANDBOX_REDIRECT`; Resend timeout, one retry and `Idempotency-Key`; production outbox stores no bodies; STL-04/05 refuse 409 `open_dispute` |
| #71 | `feat/legal-draft-gate` | **open** | `LEGAL_TEXT_APPROVED` (default false everywhere): DRAFT banner, `noindex` and no sitemap entry for `/legal/*`; verification criteria keep their DRAFT label in production; unconfirmed "Registered in Bangladesh & United States" footer line removed; dead `dashboard-placeholder.tsx` removed |
| #72 | `ops/production-release-gate` | **open** | `vercel-build.sh` production path behind `PRODUCTION_RELEASE_APPROVED=true` + `APP_ENV=production` + branch `main` + https `APP_BASE_URL` + no `TEST_SUPPORT_SECRET` + `DATABASE_URL_UNPOOLED` (migrate + build, never seed); `vercel.json` `crons` (not `clearance-eligibility`; `main` stays false); MCP guard widened to the claude.ai connector tools; `prod-monitor.yml` (hourly, inert until `vars.PRODUCTION_URL`); `db:bootstrap:admin` |
| #73 | `fix/security-soft-launch` | **open** | S-04 SUP-04 needs the current password (403 `reauthentication_failed`, rate class `auth`); S-14 `/auth/reset` sends no referrer; S-11 receipt amounts masked during view-as; S-12 previous tickets limited to the caller's scope |
| mobile PRs (`fix/mobile-*`) | — | **not opened yet** | founder condition 3 (MB-01) |
| this PR | `docs/production-launch-package` | open | the six launch documents and the doc reconciliation |

## 4. Findings by area

Columns: **P** = P0 (before production), P1 (before soft launch unless the owner approves a mitigation), P2 (after launch), P3 (future). **Status** = DONE / OPEN / BLOCKED / NEEDS OWNER DECISION / NEEDS VERIFICATION / DEFERRED. **h** = effort in hours. "Founder" = the owner; "lead" = the engineering lead (CTO session).

### 4.1 Architecture and API
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| A-01 | P3 | DONE | API counts reconcile: 464 OpenAPI operations = 464 inventory rows = 448 handlers + 15 AUTH + SLA-03. "450" in the API_INVENTORY Counts table was stale (D-31 added 16 rows; the table moved by 2). Evidence: section 2 | wrong numbers in reports | Counts table fixed in this PR | tech-writer | — | 0.5 | `docs/API_INVENTORY.md` Counts says 464 with the per-milestone split above |
| A-02 | P2 | OPEN | 42 D-31-approved operations still carry `x-scope: proposed` in `docs/api/openapi.yaml`, while the inventory says `in (D-31)`. `info.version` is `1.0.0-m6` | contract vocabulary drift | set `x-scope: in` on the 42 operations (list in the product-docs review) and bump `info.version`; owned by another PR | api-architect | — | 1 | `grep -c "x-scope: proposed"` = 42 and matches the inventory's `proposed` count |
| A-03 | P1 | NEEDS OWNER DECISION | Every PR-branch preview migrates and seeds the shared staging DB before review (`scripts/vercel-build.sh`; seen on PR #68) | an unreviewed or rejected migration lands on staging | founder decision 19: keep, or limit migrate/seed to `develop` and `m<N>-*` | founder → devops | — | 0.5 | decision recorded; script changed if chosen |
| A-04 | P1 | NEEDS VERIFICATION | Staging browser evidence for `9dbf2ec3` is pending (run 50300577424 still running) | an e2e regression from PR #68 goes unnoticed | wait for the run; fix forward on failure | lead | — | 0 | run 50300577424 ends `VERIFY all: PASS` and `wf-coverage --strict` green |
| A-05 | P2 | OPEN | PR #68 follow-ups: F1 re-run the backfill UPDATE once on staging (orders accepted between the preview build and the merge); F3 an API test of the backfill SQL | stale NULLs on staging only | run the UPDATE; add the test (url-scheme-repair pattern) | lead | A-04 | 0.75 | no staging quotation order with `placed_by_user_id IS NULL` and a buyer-member creator; test green |
| A-06 | P3 | DEFERRED | `/api/docs` (rendered OpenAPI) is planned, not built | — | post-launch | api-architect | — | 2 | page renders the contract |

### 4.2 Auth and RBAC
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| AU-01 | — | DONE | Access control reviewed this session: every route uses a wrapper (`route()`, `cronRoute()`, `testSupportRoute()`, `flagGate(route())`) except five reviewed exceptions; Origin check on mutations; impersonation read-only and audited; staff 2FA and 30-min idle timeout server-side; no critical/high (security review §1, §4) | — | none | security | — | 0 | — |
| AU-02 | P1 | OPEN (PR #70) | AUTH-01 `/sign-up/email` is open to anyone; nothing restricts self-registration (`server/auth-handler.ts`). D-33 adds `SIGNUP_MODE` / `SIGNUP_ALLOWLIST`, fail-closed `allowlist` in production | strangers sign up during the controlled launch | merge #70; founder supplies the allowlist (decision 12) | lead, founder | #70 | 3 | in production an unlisted e-mail gets 403 `SIGNUP_INVITE_ONLY` and no `user.signed_up` audit row; TEAM-09 invitation registration still works |
| AU-03 | P0 | OPEN (PR #70) | `FF_AUTH_POLICY` resolves off in production (`packages/shared/src/feature-flags.ts:276-279`): a 5-failure lock lasts until a password reset (lockout DoS on any known e-mail, staff included), password minimum 8 | account lockout abuse | in the D-32 list (#70) | lead, founder | F-02 | 0 | production `/api/v1/config` shows `FF_AUTH_POLICY: true` |
| AU-04 | P1 | OPEN (PR #73) | S-04: SUP-04 changes payout bank details without re-authentication (`app/api/v1/supplier/company/bank-account/route.ts`); alerts only with `FF_BANK_CHANGE_ALERTS` | stolen session redirects payouts | merge #73 (current password, rate class `auth`); D-32 turns alerts on; founder decision 13 (72 h call-back) | lead, founder | #73, F-02 | 3 | wrong password → 403 and nothing written; alert e-mail sent on a real change |
| AU-05 | P2 | OPEN | S-10: staff can send `trustDevice: true` and skip TOTP for 30 days on that browser (`server/auth.ts` `trustDeviceMaxAge`) | weakens "staff 2FA mandatory" | refuse trusted-device sign-in for staff (diff in the security review) | backend | — | 1 | API test: staff sign-in with a trusted-device cookie still needs TOTP |
| AU-06 | P2 | NEEDS OWNER DECISION | S-06: staff invitations last 7 days like team invitations (`admin-users.ts:647`); token in the URL path; the real leak was the outbox bodies (fixed by #70) | a leaked staff invite becomes a staff account | founder decision 14 (48 h, changes B-29) | founder → backend | #70 | 1 | staff invite e-mail says 48 h and expires then |
| AU-07 | P2 | OPEN (PR #73) | S-11 receipt amounts visible during view-as; S-12 previous tickets ignore category scope; S-14 `/auth/reset` had no `referrer: no-referrer` | low data leaks | merge #73 | lead | #73 | 0 | the three tests named in #73 pass on develop |
| AU-08 | P2 | OPEN | Sign-in on the production `*.vercel.app` alias fails Better Auth's origin check, because `baseURL` is fixed to `APP_BASE_URL` | confusing failure if someone uses the alias | redirect the production alias to `app.tenzen.shop` in Vercel Domains (protection already hides it) | founder | I-02 | 0.2 | alias answers 308 → app.tenzen.shop, or requires Vercel login |
| AU-09 | P1 | DONE (code) | Cookies on app.tenzen.shop: Better Auth uses `__Secure-` prefixed, HttpOnly, Secure, SameSite=Lax, host-only cookies (no `Domain`, no `crossSubDomainCookies`), so they are never sent to WordPress on tenzen.shop (security review §4, `server/auth.ts`) | — | keep it that way; Phase 2 implications in the cutover doc | — | — | 0 | `Set-Cookie` on production has no `Domain=` attribute (smoke test) |
| AU-10 | P1 | OPEN | `AUTH_SECRET` also encrypts stored TOTP secrets; rotating it breaks every staff 2FA and session | lockout of all staff | never rotate casually; generate a fresh production value once (runbook) | founder | — | 0 | written in the runbook; production value differs from staging |

### 4.3 Finance and manual payments
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| F-01 | P0 | NEEDS OWNER DECISION | **Model A vs Model B contradiction.** Buyer copy says "Tenzen does not take payment. You pay the supplier directly" (`components/buyer/orders/checkout/confirm-step.tsx:163`, `confirmation.tsx:146`), but Finance runs a collect-and-remit model: settlement batches, payout references, supplier bank last 4, fee netting, bank-statement matching (`server/services/finance/settlements.ts`, `finance/reconciliation.ts`). Under Model A, following the settlement screens would pay suppliers money they already received. Model B (Tenzen collects buyer funds) is likely a regulated activity (Bangladesh Bank export-proceeds rules; US money transmission; EU PSD2; **legal specifics UNVERIFIED, counsel needed**) | double payment, or unlicensed money handling | founder decision 1. **Recommendation: Model A** (buyer pays the supplier by bank transfer; Finance records and verifies; settlements, reconciliation and complete-on-settlement off in production). Model B only with legal advice and a licensed partner | founder | — | 1 | decision recorded in DECISIONS (B-110); D-32 list matches the model |
| F-02 | P0 | OPEN (PR #70) + NEEDS OWNER DECISION | **Production flags.** `defaultFlagValue` returns false for every flag in production (`feature-flags.ts:276-279`) and no app path writes `feature_flags` rows, so every approved security and finance control would be off on day one (security S-01, HIGH config). D-32 `PRODUCTION_FLAGS` lists 77 flags (7 of 9 D-10, 70 of 77 approved) for Model A; off: FF_COLLECTIONS, FF_FEATURED_SUPPLIERS_HUB, FF_BANK_RECONCILIATION, FF_COMPLETE_ON_SETTLEMENT, FF_PLATFORM_FEE, FF_PRODUCT_ORDER_COUNT and the ✱ founder-confirm flags FF_PUBLIC_CERTIFICATE_DOWNLOAD, FF_GUEST_RECENTLY_VIEWED, FF_UNVERIFIED_SUPPLIER_LISTING. Approved-off flags (e.g. FF_AUTO_CLEAR) can never be on in production | controls off; or the wrong model's flags on | merge #70; founder signs D-32 (decision 2) | lead, founder | F-01 | 3 | production `/api/v1/config` `.features` equals the signed list; FF_AUTO_CLEAR false |
| F-03 | P1 | OPEN | **Clearance without a receipt.** With FF_PAYMENT_INSTALMENTS off, delivery moves an `awaiting` payment to `pending_clearance` and PAY-05 can clear it (`order-state/payment.ts:470-535`, `packages/shared/src/clearance.ts:45-59`). D-32 turns FF_PAYMENT_INSTALMENTS on, which enforces BR-PAY-08; the flag-independent check (409 `blockedBy:"no_receipt"`) is not built | an unpaid order reaches Payment Cleared → Completed | keep FF_PAYMENT_INSTALMENTS in D-32; build the decoupled check | backend | F-02 | 3 | API test: PAY-05 on a payment with `received_at IS NULL` → 409 whatever the flag |
| F-04 | P1 | OPEN (PR #70) | Open dispute vs payout: STL-04 approve and STL-05 mark-paid did not check `has_open_dispute` (`finance/settlements.ts:397-450`). Relevant under Model B only | payout while disputed | merge #70 (409 `open_dispute`) | lead | #70 | 0 | API test in `finance-settlements.api.test.ts` green on develop |
| F-05 | P3 | DONE | **B-107** approved by D-31 and built: PAY-08 refuses a refund while the payment's settlement is Scheduled, Processing or Failed (`server/services/finance/payments.ts:328` `UNPAID_SETTLEMENT`, refusal at `:363`). Verified in code this session; docs that still said "logged only" are reconciled in this PR | — | none | — | — | 0 | KNOWN_ISSUES and FINAL_HANDOVER say "built" |
| F-06 | P1 | OPEN | Under Model A the settlement screens (`/admin/finance/settlements`, "Create settlement") stay visible in production | Finance pays suppliers by mistake | short term: the operations guide forbids settlements under Model A; follow-up: hide STL create in production under Model A | backend, founder | F-01 | 3 | no settlement created in production; or the action is hidden |
| F-07 | P1 | NEEDS OWNER DECISION | Refund policy under Model A (new B-112): Finance records a refund only with the supplier's (or LC bank's) remittance reference; Tenzen does not pay or guarantee refunds. Under Model B no claw-back after `settled` exists | buyer expectations vs reality | founder approves the wording; Refund & Dispute policy text matches | founder | F-01, L-01 | 1 | policy page and operations guide say the same |
| F-08 | P0 | OPEN | Production has no USD-BDT FX rate (seed refuses production): BDT orders and quotations fail 409 `fx_rate_unavailable` (`trade-state.ts:754`, `order-state/actions.ts:230`) | BDT trade blocked | Finance sets the rate at `/admin/settings/currency` on launch day | Finance | D-05 | 0.2 | a BDT quotation can be accepted |
| F-09 | P1 | NEEDS OWNER DECISION | "Trade Assurance" is the name of Alibaba.com's buyer-protection programme, and the page says a dispute holds "the supplier's payment clearance", which has no financial effect under Model A (`app/(marketplace)/trade-assurance/page.tsx:47-75`) | trademark confusion; implied protection that does not exist | founder decision 5: rename (e.g. "Buyer trust") and rewrite | founder → frontend | F-01 | 1 | page renamed and copy approved |
| F-10 | P2 | OPEN | A buyer's receipt upload (INV-10) notifies nobody; Finance has to poll (G4) | slow receipt verification | add an in-app notice to Finance staff | backend | — | 1 | Finance sees a notification on upload |
| F-11 | P1 | NEEDS OWNER DECISION | No supplier "funds received" confirmation (G6). Under Model A Finance has only the buyer's MT103/SWIFT copy or the supplier's bank advice | receipts recorded without proof | adopt the evidence rule in the operations guide §8 | founder | F-01 | 0 | rule adopted; every `received` payment has an evidence reference |
| F-12 | P2 | DEFERRED | Platform fee stays 0% (FF_PLATFORM_FEE off, B-17) | — | commercial decision later | founder | — | — | — |

### 4.4 Email
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| E-01 | P0 | OPEN (PR #70) | `selectEmailDriver` returns the outbox driver when `EMAIL_PROVIDER_API_KEY` is missing, in production too (`apps/web/src/server/email/index.ts:126-133` on develop); nothing ever sends outbox rows, so OTP, reset and invitations silently do nothing | nobody can verify an account | merge #70 (production requires the key and `EMAIL_FROM`; never the outbox) | lead | #70 | 0 | `/api/health` 503 on a production deployment without the key (env test in #70) |
| E-02 | P1 | OPEN (PR #70) | Resend driver had no timeout, retry or idempotency key | hung requests; lost mail on a 5xx | merge #70 (10 s timeout, one retry, `Idempotency-Key`) | lead | #70 | 0 | `tests/api/email.api.test.ts` green on develop |
| E-03 | P1 | OPEN (PR #70) + P2 OPEN | The outbox stores full bodies including OTPs, reset links and raw invite tokens, with no retention (security S-02, infra F11). #70 stops storing bodies in production; a 30-day purge is not built | DB read access = account takeover | merge #70; add an `email_outbox` purge to CRON-10 | lead, backend | #70 | 1 | production outbox rows have no body; rows older than 30 days are purged |
| E-04 | P0 | NEEDS OWNER DECISION | Real delivery has never been tested. Preview has `EMAIL_PROVIDER_API_KEY` but no `EMAIL_SANDBOX_REDIRECT`, so staging always uses the outbox; no Resend DKIM exists (`resend._domainkey` has no record) | sign-up impossible on day one | founder decision 6: Resend plan (Free = 100/day cap; Pro $20/month) and the `notify.tenzen.shop` DNS records; test on staging with `EMAIL_SANDBOX_REDIRECT` | founder | DNS | 1 | Resend shows the domain verified; a staging OTP reaches the founder's inbox; production sign-up OTP arrives |
| E-05 | P1 | OPEN | M1 L-5: no per-company invitation cap ("before live email", `SECURITY_AUDIT.md`) | invitation spam from one company | mitigated by invite-only (few companies); build the cap after launch | backend | AU-02 | 2 | cap enforced with 429 |
| E-06 | P2 | DEFERRED | No bounce or complaint webhook, no provider message id | bounces visible only in the Resend dashboard | weekly dashboard check (operations guide); webhook later | ops | E-04 | 4 | — |
| E-07 | P3 | OPEN | S-15: the contact form sends an acknowledgement to any address (5/h/IP) | mail-bombing from rotating IPs | accept, or drop the guest acknowledgement | founder | — | 0.5 | decision recorded |

### 4.5 Storage and uploads
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| ST-01 | P0 | NEEDS OWNER DECISION | No production Blob store exists. Without `BLOB_READ_WRITE_TOKEN` uploads answer 503 `storage_unavailable` (fail closed) | no uploads | create private `tenzen-prod-files` (iad1), Production only (decision 7) | founder | — | 0.2 | store exists, connected to Production only; an upload works in the smoke test |
| ST-02 | — | DONE | Upload controls reviewed this session: signed intents per purpose, client token pinned to path/type/size with no overwrite, magic-byte sniffing, image re-encoding, attachment-only downloads with 5-min presigned URLs, private store (security review §3) | — | none | — | — | 0 | — |
| ST-03 | P2 | NEEDS OWNER DECISION | S-07: no virus scanning; strong compensating controls (ST-02) | a malicious PDF or a CSV/XLSX formula reaches staff | founder decision 16: accept for the soft launch; staff open supplier files in the browser viewer | founder | — | 0 | decision recorded |
| ST-04 | P3 | OPEN | Upload intents never completed leave Blob objects | storage cost creep | purge in CRON-10 | backend | — | 1 | — |

### 4.6 Database, migrations and backups
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| D-01 | P0 | NEEDS OWNER DECISION | No production Neon database. Plan: separate Marketplace resource `tenzen-prod` in iad1 (same region as the functions and the staging DB), Launch plan, history retention 7 days, connected to Production only | — | founder decision 7 | founder | — | 0.3 | resource exists; `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` present in Production only |
| D-02 | — | DONE | 32 migrations; staging at 32/32; dev migrated today; `migrate-check` no drift | — | — | — | — | 0 | — |
| D-03 | P0 | OPEN (PR #72) | No production build path: `vercel-build.sh` refuses `VERCEL_ENV=production` and only knows migrate + seed. #72 adds the gated path (generate, `prisma migrate deploy`, build; never seed) | — | merge #72 | lead | #72 | 0 | `vercel-build.test.ts` green on develop |
| D-04 | P0 | OPEN (PR #72) + NEEDS OWNER DECISION | **No production bootstrap.** The seed refuses production (`packages/db/seed/index.ts:50`), so a migrated production DB has no staff, categories, HS codes, carriers, notification templates, `system_settings`, help articles or FX rate. #72 adds `db:bootstrap:admin` (first Super Admin only). Reference data is an owner decision (the seed's data is fictional, D-20) | an empty or broken marketplace on day one | merge #72; founder decides how reference data is created (by staff in the admin console, or a reviewed import) | founder, lead | #72 | 4 | first Super Admin signs in with TOTP; categories exist; notification e-mails render |
| D-05 | P0 | NEEDS VERIFICATION | Whether the app works with **no** notification-template and `system_settings` rows (defaults in code vs required rows) was not verified | e-mails or settings fail at runtime | run the smoke test against a freshly migrated, unseeded throwaway DB (`node scripts/with-db.mjs <cmd>` applies the migrations and no seed) before launch | qa | D-04 | 2 | sign-up, OTP, order notification and settings pages work on an unseeded DB |
| D-06 | P1 | OPEN | Migration policy: a migration commits even if the later Next.js build fails, so the DB can be ahead of the live code | rollback cannot undo a migration | expand/contract only (additive; drop one release later); logical dump before every release with a migration (runbook §9) | lead, founder | — | 0 | written in the runbook; release PRs say whether they contain a migration |
| D-07 | P1 | OPEN | No restore drill done | untested recovery | practise one Neon instant restore on staging before launch | devops, founder | — | 0.5 | restore done on staging; `/api/health` ok afterwards |
| D-08 | P2 | NEEDS VERIFICATION | Perf P5: DB collation for prefix searches not checked | slow search | check after week 1 with `pg_stat_statements` | database-engineer | D-01 | 1 | — |
| D-09 | P3 | OPEN | Pool max is the pg default (10 per instance) | connection errors under load | set `max: 5` if errors appear | backend | — | 0.2 | — |

### 4.7 Scheduled jobs
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| J-01 | P0 | OPEN (PR #72) | No production scheduler: `apps/web/vercel.json` on develop has no `crons`; `staging-cron.yml` calls only staging. The fixed rules (5-day auto-cancel, 7-day auto-confirm), SLA, dispute auto-close, document expiry and rate-limit purge would not run | orders and payments stall | merge #72 (10 routes; `clearance-eligibility` never) | lead | #72 | 0 | Vercel → Cron Jobs lists 10 jobs on production; first runs 200 |
| J-02 | — | DONE (design) | All jobs are idempotent (row locks with `FOR UPDATE SKIP LOCKED`, re-check under lock); duplicate or missed Vercel Cron runs are tolerated (infra §4). Verified by code read | — | — | — | — | 0 | — |
| J-03 | P1 | OPEN | GitHub `schedule` is unreliable: `staging-monitor` (every 2 h) ran 14 times in 7 days; `staging-cron` fired hours late (github-cost F10). This also limits `prod-monitor.yml` | late alerts | complement with Vercel Observability alerts; optional free external pinger (owner) | founder | M-01 | 1 | at least one alert path fires within 1 h of an outage drill |
| J-04 | P3 | OPEN | `staging-cron` `MUST_BE_ON` lacks 6 D-10 flags and `MUST_BE_OFF` lacks 7 approved-off flags (business-rules D19) | weaker staging guard | add them | devops | — | 0.3 | workflow lists all 99 flags |

### 4.8 Monitoring
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| M-01 | P1 | OPEN (PR #72) | No production monitor. #72 adds `prod-monitor.yml` (hourly `/api/health`, 3 attempts; inert until `vars.PRODUCTION_URL`) | outage unnoticed | merge #72; set `PRODUCTION_URL` at release | lead, founder | #72 | 0.1 | manual `gh workflow run prod-monitor.yml` passes against production |
| M-02 | P1 | NEEDS VERIFICATION | Vercel Observability Plus is paid already; whether its error-rate and duration alerts are available on this plan was not checked | — | check in the dashboard; enable alerts to the founder's e-mail | founder | — | 0.3 | an alert rule exists |
| M-03 | P2 | NEEDS OWNER DECISION | Sentry, PostHog and paging are deferred (D-30); S-08 rated MEDIUM | slow incident detection | Sentry free tier is a new service: owner decision; until then M-01 + M-02 | founder | — | 2 | decision recorded |
| M-04 | P1 | NEEDS OWNER DECISION | No spend alert; projected Vercel bill $37–60/month against the $50 cap (infra §9) | cap overrun | Spend Management notification at 75%, notify only, **no auto-pause** (a pause takes production offline) | founder | — | 0.1 | notification configured |
| M-05 | P2 | OPEN | E-mail failures are visible only as `failed` outbox rows | silent delivery problems | weekly check (operations guide §13) | ops | E-04 | 0 | — |

### 4.9 Legal, content and SEO
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| L-01 | P0 | NEEDS OWNER DECISION | Every `/legal/*` page is a D-19 placeholder ("DRAFT – not legal advice"); there is no cookie policy, supplier agreement or buyer terms page; sign-up and supplier registration make users tick "I agree to the Tenzen Terms / Privacy Policy" (`sign-up-form.tsx:338`, `step-factory-team.tsx:72-106`) | users agree to texts that do not exist (EU/US consumer and privacy law) | founder decision 3: approved Terms, Privacy (with cookies), Supplier/Buyer terms, Refund, Shipping, Dispute, Prohibited items. **No real sign-up before Terms and Privacy are approved** | founder (counsel) | F-01, F-07 | founder | texts merged; `LEGAL_TEXT_APPROVED=true` set |
| L-02 | P1 | OPEN (PR #71) | SEO-17: draft legal pages would be indexable and in the sitemap in production; `/legal/verification-criteria` dropped its DRAFT label in production (`verification-policy.ts:32`) | unapproved wording looks final | merge #71 | lead | #71 | 0 | production `/legal/terms` shows the DRAFT banner and `noindex` while the variable is false |
| L-03 | P1 | OPEN (PR #71) | Footer claimed "Registered in Bangladesh & United States" without D-18 confirmation | false legal claim | merge #71; founder confirms wording before any claim returns (decision 4) | lead, founder | #71 | 0 | footer has no registration claim |
| L-04 | P1 | NEEDS OWNER DECISION | B-03: stand-in logo; contact details are "Placeholder – pending confirmation" (`contact/page.tsx`, `footer.tsx`, `contact-card.tsx`) | buyers cannot reach Tenzen; EU legal-notice expectations | founder supplies logo SVGs and official e-mail, phone and address (decision 4) | founder → frontend | — | 1.5 | contact page shows real details |
| L-05 | P1 | NEEDS OWNER DECISION | In production `ROBOTS_NOINDEX` defaults to **false** (indexable) when unset (`env.ts:150`) | an invite-only launch gets indexed with draft content | founder decision 17: set `ROBOTS_NOINDEX=true` during the invite-only phase | founder | — | 0 | `X-Robots-Tag: noindex` on production; robots.txt `Disallow: /` |
| L-06 | P1 | OPEN | Production Help Center is empty (seed refuses production); footer guide links lead to an empty `/help` | poor onboarding | Support writes and publishes articles at `/support/kb/new` (FF_KB_EDITOR is in D-32) | Support | F-02 | 4 | at least buyer guide, seller guide, payments and verification articles published |
| L-07 | P1 | OPEN | Supplier consent version is `2026-11-draft` (`SUPPLIER_TERMS_POLICY_VERSION`; moved to `server/legal.ts` by #71) | consents tied to a draft | bump with the approved texts | lead | L-01 | 0.2 | constant equals the approved version |
| L-08 | P2 | OPEN | Organization JSON-LD has no logo or contactPoint; no `twitter:card` (SEO-M6-03) | weaker previews | after B-03 | frontend | L-04 | 1 | — |

### 4.10 GitHub, cost and secrets
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| G-01 | P1 | OPEN (PR #69) | Actions used 12,051 billable-equivalent minutes in 20 days (e2e-preview 83%). Private-repo projection ≈ 4,380 min/month now, ≈ 2,860 after #69 (#69 body estimates 2,820). Free private: 2,000 min included, $0.006/min after; Pro $4/month: 3,000 min (Pro price UNVERIFIED on the page fetched) | cost once private | merge #69 (CODEOWNERS: founder review) | founder | — | 0 | next docs PR runs `docs-only` and skips `verify`; develop docs commit skips e2e |
| G-02 | P1 | OPEN (PR #69) | Concurrency bug: a feature-branch deployment could cancel a pending develop e2e run (workflow-level `staging-shared-db` group) | develop commits untested | merge #69 | founder | — | 0 | no cancelled develop e2e run after merge |
| G-03 | P1 | NEEDS OWNER DECISION | No branch protection or rulesets on `develop` or `main` (both 404); private Free repos cannot have them | unreviewed pushes to `main` | founder decision 11: GitHub Pro ($4/month) and protection on `main` | founder | G-04 | 0.5 | `main` requires a PR and checks |
| G-04 | P0 | NEEDS OWNER DECISION | The repository is public (since 29 Nov; brief says 3 Dec). It must be private before real data. Going private on Free loses secret scanning and push protection | exposure of future commits | founder decision 11; steps in github-cost §7; keep TruffleHog in `security.yml` | founder | G-01 | 0.5 | `gh api repos/nahean-rahman/tenzenMvp --jq .visibility` = `private` before the first real user |
| G-05 | — | DONE (with a limit) | No real credential in any blob of 279 commits (custom regex scanner; gitleaks and trufflehog were not installed); sampled public logs show secrets masked; all Playwright/Lighthouse artifacts are gone (B-109 clean-up done) | — | optional: run gitleaks once it is installed | security | — | 0.5 | — |
| G-06 | P1 | NEEDS OWNER DECISION | Staging secrets used in ~400 public runs (masked): rotate `VERCEL_AUTOMATION_BYPASS_SECRET`, `TEST_SUPPORT_SECRET`, `CRON_SECRET`, `SEED_USER_PASSWORD` (+ GitHub copies) on the day the repo goes private (decision 18) | replay of a leaked value | `scripts/ops/staging-secrets.sh`, then redeploy develop | founder | G-04 | 1 | names show new timestamps; develop e2e green after |
| G-07 | P2 | NEEDS OWNER DECISION | S-09: CodeQL off; free while the repo is public | missed SAST findings | founder decision 15: enable default setup now and triage one run; Semgrep CE after going private | founder | — | 2 | one CodeQL run triaged |
| G-08 | P1 | OPEN (PR #72) | The PreToolUse MCP guard matched `mcp__vercel__.*` etc. but not the connected claude.ai Vercel connector (`mcp__claude_ai_Vercel__*`, which has write tools) | an agent could deploy or change env | merge #72 | lead | #72 | 0 | `guard-mcp.test.ts` green on develop |
| G-09 | P3 | OPEN | 45 stale local branches, 13 clean worktrees, 4 runner stashes, 7 stale remote branches; `delete_branch_on_merge=false` | clutter | clean-up script in github-cost §1.5 (bundle first) | lead, founder | — | 0.5 | — |
| G-10 | — | DONE | Autonomous runner `com.tenzen.autodev` paused (`.tenzen/PAUSE`). Resume: `rm ~/tenzenMvp/.tenzen/PAUSE` | — | keep paused during the launch | founder | — | 0 | — |

### 4.11 Environment isolation and production guards
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| I-01 | — | DONE (fact) | Production has nothing connected: no env vars, no DB, no Blob (infra `vercel env ls`). Dev = `tenzen-dev` (sin1) + `tenzen-dev-files`; Preview = `tenzen-staging` (iad1) + `tenzen-staging-files` | — | keep: every production resource connected to Production only | founder | — | 0 | `vercel env ls` shows no production resource on Preview/Development |
| I-02 | P0 | NEEDS OWNER DECISION | Deployment Protection is Vercel Authentication on **all** deployments (`ssoProtection.deploymentType: "all"`, verified this session). With it, app.tenzen.shop would show a Vercel login | site unreachable | founder decision 8: **Standard Protection** (custom domains public; `*.vercel.app` previews and aliases stay protected) | founder | — | 0.1 | anonymous `curl -I https://app.tenzen.shop/` → 200; a preview URL → 401/302 to Vercel login |
| I-03 | P0 | NEEDS VERIFICATION | Three guards block production: (1) the project "Ignored Build Step" skips `main` and `VERCEL_ENV=production` (DEPLOYMENT_GUIDE, tested 29 Nov 2026; not visible in the API response read today); (2) `apps/web/vercel.json` `git.deploymentEnabled.main=false`; (3) `vercel-build.sh` refuses production (gated by #72) | a release silently skipped, or a guard left open | at release: check Settings → Git → Ignored Build Step and change it for `main` only after approval; flip (2) in a PR; arm (3) with `PRODUCTION_RELEASE_APPROVED` | founder | decision 10 | 0.3 | the first `main` build runs the gated path; after release `PRODUCTION_RELEASE_APPROVED=false` again |
| I-04 | P0 | OPEN (PR #70) | Production must refuse staging-only settings: `TEST_SUPPORT_SECRET` (already refused, `env.ts`), `EMAIL_SANDBOX_REDIRECT` (refused by #70) | test harness or mail redirect in production | merge #70; runbook env table marks them "must NOT be set" | lead | #70 | 0 | env tests green |
| I-05 | P0 | NEEDS OWNER DECISION | Production secrets must be new values never used on staging or in GitHub: `AUTH_SECRET`, `CRON_SECRET`, `BANK_DETAILS_ENCRYPTION_KEY`, DB URLs, Blob token, Resend key. Losing `BANK_DETAILS_ENCRYPTION_KEY` makes supplier bank data unreadable | key reuse; data loss | founder generates them (runbook §3) and stores the bank key offline | founder | D-01, ST-01 | 0.5 | values differ from staging (check by name/timestamp only) |
| I-06 | P1 | NEEDS OWNER DECISION | CLAUDE.md still says "Production: nothing connected; out of scope" and its hard limits forbid production work by agents | docs contradict a live production | founder updates CLAUDE.md (CODEOWNERS) after the go-live decision | founder | — | 0.3 | CLAUDE.md lists the production resources |

### 4.12 Mobile
| ID | P | Status | Finding and evidence | Risk | Action | Owner | Deps | h | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| MB-01 | P0 | OPEN | Founder condition 3: audit and fix all four apps at 375–430 px on iOS Safari and Android Chrome, verify each fix and record it. No `fix/mobile-*` PR existed when this was written. The planned method uses Playwright WebKit and Chromium device emulation, which is **engine emulation, not physical devices** | layout defects on phones at launch | mobile PRs with `docs/MOBILE_AUDIT_<AREA>.md` and `e2e/mobile/*.mobile.spec.ts` (no overflow, no input font < 16 px); founder spot-check on a real iPhone and Android phone | frontend, qa, founder | — | 8–16 | mobile PRs merged with green CI; MOBILE_AUDIT files list every route and fix; founder spot-check done |
| MB-02 | P2 | OPEN | A11Y-10: some text buttons and tab triggers are under 44 px at 375 px (≥ 24 px, so not an AA failure) | harder tapping | in the mobile PRs | frontend | MB-01 | 1 | — |
| MB-03 | — | DONE (history) | Lighthouse mobile gate passed on the six key pages (perf ≥ 85, a11y ≥ 95) on `6dbf8c5` and on later develop builds | — | re-run after the mobile PRs | qa | MB-01 | 0 | — |

## 5. Verified facts, assumptions and pending decisions

### 5.1 Verified facts (this session)
- `develop` @ `9dbf2ec3`: lint, typecheck, unit 2052/2052, API 1463/1463, migrate-check, build all pass (lead).
- PR #68 merged as `9dbf2ec3`; PRs #69–#73 are open (`gh pr list`).
- 381 business rules, 0 proposed; 109 blockers: 100 approved by D-31 (including B-107, built), B-03 open, B-109 remainder open, B-02 and B-45 deferred (B-45 now a production blocker).
- 464 / 464 / 448 + 15 + 1 API reconciliation; 375 API `route.ts` files (378 counting the 2 sitemap routes and the `server/http/route.ts` helper).
- Vercel protection = all deployments; production has no env vars or resources.
- DNS on Cloudflare; wildcard `*.tenzen.shop` → WordPress host; root MX = Cloudflare Email Routing; root SPF `v=spf1 include:_spf.mx.cloudflare.net ~all`; DMARC `p=none`; Brevo DKIM present; no CAA.
- B-107 refusal in code (`finance/payments.ts:328,363`); M5 S7 fixed (`finance/invoices.ts:392`, commit `5874a134`, PR #52).
- `pnpm audit --prod`: 0 vulnerabilities. No real secret in git history (custom scanner).

### 5.2 Assumptions (not verified)
- Legal conclusions on Model B (Bangladesh Bank, FinCEN/state money-transmitter rules, PSD2) need counsel.
- GitHub Pro price ($4/month) was not shown on the pricing page fetched.
- Vercel bill estimate $37–60/month; Resend Free (100/day) is enough only below about 70 e-mails a day.
- The value Vercel shows for the `app` CNAME is normally `cname.vercel-dns.com`; it may be project-specific.
- Vercel overwrites `X-Forwarded-For` on direct (DNS-only) traffic, so per-IP rate limits stay correct.
- The app works with no notification-template or `system_settings` rows (D-05 must check this).
- Observability Plus alerts are available on the current plan (M-02).

### 5.3 Pending founder decisions
The 19 decisions are listed in [FINAL_PRODUCTION_CHECKLIST.md](FINAL_PRODUCTION_CHECKLIST.md) section "Owner". The P0 ones are: 1 payment model, 2 D-32 flags, 3 legal texts, 6 e-mail, 7 production infrastructure, 8 Standard Protection, 9 DNS, 10 release gate and `main` as the production branch, 11 repository private (before real data), 12 allowlist.

## 6. History
- 18 Dec 2026: written (tech-writer / release-manager). Supersedes the "Production is out of V1 scope" assessment in `docs/FINAL_HANDOVER.md` for production questions; that file keeps the staging record.
