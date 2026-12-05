# M6 scope — Hardening and staging release

Owner: product-analyst. Written 5 Dec 2026 on `m6-hardening-staging` (base: PR #42 `chore/m5-post-merge`).
Sources: `docs/GOALS.md` §M6 and "Journeys"; `docs/DECISIONS.md` D-26, ADR-001, ADR-002, ADR-010 item 6, ADR-011;
`docs/TASK_TRACKER.md` "M6 carry-over"; `docs/BLOCKERS.md`; `docs/BUSINESS_RULES.md`. **No new WF-IDs** (GOALS §M6):
the in-scope screens are WF-001…WF-132 (`node scripts/program.mjs tags M6` returns all 132 plus `@J1`–`@J4`).

## 1. Goal (GOALS §M6, verbatim targets)
- All 132 screens re-verified on the deployed staging URL (D-26: `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app`).
- Journeys J1–J4 (`@J1`–`@J4`) pass against staging; `./scripts/verify.sh all --base-url <staging>` ends `VERIFY all: PASS`.
- Lighthouse on homepage, search, product detail, buyer dashboard: performance ≥ 85, accessibility ≥ 95.
- Security OWASP review + dependency scan: no open high/critical.
- Staging is noindex, sends no real email/payments/pixels (BR-MKT-02, BR-MKT-04, BR-NOT-18; D-24 no funds move).
- `docs/FINAL_HANDOVER.md` complete (today it is still the 13-line TEMPLATE).

## 2. Baseline (CTO facts, cited, not re-derived)
- Remote e2e of `develop` (run 47397014703, `verify.sh M5 --base-url`): 1416 passed, 3079 skipped, 5 failed — all
  chromium-1280 SEO specs: `e2e/marketplace/seo-review-fixes.spec.ts:172, :242`, `e2e/marketplace/seo.spec.ts:219, :391, :407`.
- Remote journeys: `m1-supply` and `m2-discovery` run (TSUP, `e2e/journeys/harness.ts`); `m3-inquiry-quotation`,
  `m3-rfq-award` (@J2), `m4-fulfilment`, `m5-j1-buyer`, `m5-j3-supplier`, `m5-j4-admin` skip remotely.
- PR #42 CI: `packages/shared/src/feature-flags.test.ts` still expects `ticket-sla disputes-…` in `PENDING_ROUTES` of
  `.github/workflows/staging-cron.yml`, which C6-2 removed. CTO fixes it (first M6 commit).

## 3. In scope

### 3.1 Carry-over C6-1…C6-10 (TASK_TRACKER "M6 carry-over")
| ID | In M6? | Reason |
|---|---|---|
| C6-1 remove `FF_RELEASE_M5_MONEY_SUPPORT` | **in** (first task) | ADR-007 §8 M5 amendment; release switches are not business rules; a shipped V1 must not hide M5 entry points |
| C6-2 `PENDING_ROUTES` cleanup | **done** (`2ebc098`); follow-up = the PR #42 unit test (§2) | CTO fixing |
| C6-3 Perf S7 `statement_timeout`, image-renditions backfill, B-83 | **in** (S7, backfill); B-83 **founder** | S7 and renditions affect the Lighthouse target; B-83 needs the founder (§5) |
| C6-4 open M5 review findings (UX-7/10/11/13, A11Y-6, buffered exports, `%`/`_` search escaping, Lighthouse, Turbopack `minChunkSize`) | **in** | Hardening milestone; A11Y-6 and Lighthouse map to the a11y ≥ 95 target; `%`/`_` escaping is a correctness fix |
| C6-5 refund vs Failed settlement; B-30 reassign-to-queue | **out** (founder) | Business decisions. Refund/Failed logged as **B-107**; B-30 update already logged. Code keeps current behaviour |
| C6-6 founder items B-96…B-106 | **out** (founder) | Defaults stay behind off flags / logged only; list them in FINAL_HANDOVER "Known issues" |
| C6-7 2FA attempt-limit retry + request id | **in** | Security re-check L-1 (BR-AUTH-01); in the security gate's lane |
| C6-8 purge stale `rate_limits` rows | **in** | Security L-2; free-tier Neon storage (D-26) |
| C6-9 API tests for 2FA attempt-limit concurrency | **in** | Reviewer SF-1; backs C6-7 |
| C6-10 focus-after-rejected-submit guard in ~25 components | **in** | A11y hardening (a11y ≥ 95 target, review panel) |

### 3.2 Remote harness so J1–J4 actually run on staging
`verify.sh` counts a skipped test as not failed, so today `@J2` and the M3–M5 halves of `@J1`/`@J3`/`@J4` would
"pass" vacuously. Journey → specs: **J1** = `m2-discovery` + `m3-inquiry-quotation` + `m4-fulfilment` + `m5-j1-buyer`;
**J2** = `m3-rfq-award`; **J3** = `m1-supply` + `m5-j3-supplier`; **J4** = `m1-supply` + `m5-j4-admin`.

Existing TSUP (`apps/web/src/app/api/test-support/`): `fixtures` (TSUP-03), `fixtures/reset` (TSUP-04), `otp/latest`,
`outbox/latest`, `staff-totp` (TSUP-05). Guard `testSupportAllowed` allows `APP_ENV` test|staging, never
`VERCEL_ENV=production` (`server/services/test-support.ts:37`). Fixture kinds (`TEST_FIXTURES`,
`packages/shared/src/schemas/m1.ts:884`): buyer, buyer_team, staff, supplier_owner/verified/team/catalog/suspended/
unverified_active. **Missing capabilities:**

| # | Missing | Why (file evidence) |
|---|---|---|
| H1 | **Trade-world fixture** in TSUP-03: buyer company with owner/manager/viewer + ship-to address, Verified supplier with approved product, payout bank account (last 4 only, fictional), token-named companies | `m5-helpers.ts` `tradeWorld` and `e2e/buyer/m4-order-fixtures.ts` (`buyerCompany`, `supplierWithProduct`) write through Prisma (`db.supplierBankAccount.create`, `db.address.create`, `db.membership.create`, name updates); `m3-helpers.ts` uses `db.product.create`, `db.supplierCompany.update` |
| H2 | **Trade-fixture reset**: TSUP-04 must also remove the namespace's RFQs, quotations, orders (+ events, shipments), payments, settlements, disputes, tickets/messages/escalations, notifications | `m3-helpers.ts:10-16` `NEEDS_TRADE_FIXTURES`: orders reference fixture companies `ON DELETE RESTRICT`; current reset deletes only identity/catalogue/inquiry/ticket rows (`test-support.ts` ~540-600). AuditLog rows must **not** be deleted (BR-GEN-08) |
| H3 | **Namespace time-shift ("backdate")**: move one namespace's own timestamps N days into the past (order acceptance deadline / delivered / confirmed, payment `clearance_eligible_at`, RFQ deadline, quotation `valid_until`, dispute and ticket resolution) | The clock in the journeys is row backdating via Prisma (`m5-helpers.ts:89-118` `clearanceClock`; `db.order.update`, `db.rfq.update`, `db.quotation.update`, `db.dispute.update`, `db.ticket.update`, `db.ticketMessage.update` in m3/m4/m5 specs). Clearance is a read-time predicate (M5 CTO D2), so backdating alone covers BR-PAY-03 |
| H4 | **Cron on staging without `now`**: the cron routes ignore `?now=` unless `APP_ENV` is development/test (`server/http/cron.ts` `cronClock`), and `setClock` throws on staging (`server/clock.ts`). ADR-010 item 6 says e2e uses "`setClock` through the existing test-support route" — **no such TSUP route exists** (doc/impl mismatch) | `m3-helpers.ts:18-20` `NEEDS_TEST_CLOCK`; `m3-rfq-award.spec.ts:410`, `m4-fulfilment.spec.ts:692`, `m5-helpers.ts:120` `runJob` |
| H5 | **Read-back of DB assertions**: audit rows, notifications, order events, settlement/dispute/ticket state | `db.auditLog.findMany/count`, `db.notification.*`, `db.orderEvent.findMany`, `db.settlement.*`, `db.dispute.*`, `db.ticket.*` across m3/m4/m5 specs. Prefer the real APIs (admin audit log, notifications, ADSP/ATKT/STL reads) as staff fixtures; a TSUP read endpoint only where no API exposes the fact |
| H6 | **Runner env**: `e2e-preview.yml` passes `TEST_SUPPORT_SECRET` (line 70) but not `CRON_SECRET`; `runJob` falls back to `DEV_ONLY_CRON_SECRET` | `.github/workflows/e2e-preview.yml`; `m5-helpers.ts` `cronAuth` |

Recommendation (for solution-architect to record as an ADR-010/011 amendment, CTO decision, not a business rule):
do **not** enable `?now=` or `setClock` on staging. Remote journeys use H3 (shift only their own namespace's rows) and
then call the cron route at the real clock (H4 resolved by H3 + H6). The jobs are global and idempotent, so on staging
they also process genuinely due rows — the same effect as the daily `staging-cron.yml` run that B-83 prevents. Job steps
stay in one project (`ONCE = chromium-1280`). New TSUP endpoints are contract-first (api-architect: TSUP-06+ in
OpenAPI/API_INVENTORY), keep the 404 guard, write an audit row, and accept only `ns-…` namespaces (security M-4).

Other remote skips: ~58 spec files skip with `NEEDS_DB`, ~52 with `NEEDS_STAFF_FIXTURE`, 1 with `NEEDS_FIXTURE_RESET`
(grep of `test.skip(` in `e2e/`). `NEEDS_STAFF_FIXTURE` is mostly solvable with existing TSUP-03 `staff` + TSUP-05.

### 3.3 Remote SEO failures (§2)
The 5 chromium-1280 SEO failures must be fixed or root-caused (product vs test) before `VERIFY all` can pass (BR-MKT-04,
BR-MKT-06; ADR-007). Owner: frontend/seo; qa if the assertion is wrong (fix, never loosen, CLAUDE.md).

### 3.4 Lighthouse (GOALS §M6; ADR-001 names Lighthouse CI)
No Lighthouse config or script exists in the repo. Needed: LHCI (free, GitHub Actions; no new spend, D-26) on `/`,
`/search?q=…`, a seed product page, `/buyer` dashboard. Staging is behind Vercel Authentication: send the
`x-vercel-protection-bypass` header; the dashboard needs a buyer session (TSUP `buyer` fixture). Mobile + desktop
profiles; record scores in TEST_RESULTS and FINAL_HANDOVER. Related: C6-3 (renditions, S7), C6-4 (Turbopack setting).

### 3.5 Security (GOALS §M6; ORCHESTRATION: security runs on M6)
OWASP Top 10 review of the whole app, `pnpm audit` (dependency scan) with no open high/critical, plus C6-7/C6-8/C6-9.
New TSUP endpoints (§3.2) are in the security review's scope (non-production guard, namespace restriction, no secrets).

### 3.6 Staging guarantees and the gate
- `verify.sh` M6/all steps `staging-noindex` and `staging-health` call `curl` **without** the Vercel bypass header
  (`scripts/verify.sh:51-52`); against the protected staging URL they will likely get 401. devops should pass the
  header from `VERCEL_AUTOMATION_BYPASS_SECRET` (adds access, does not weaken the check).
- Prove BR-MKT-02 (`MARKETING_MODE` off/test), BR-MKT-04 (robots + meta noindex), BR-NOT-18 (email outbox / sandbox
  redirect), D-24 (no funds move), no live pixels/feeds (BR-MKT-01 scope) on staging, with evidence in FINAL_HANDOVER.

### 3.7 FINAL_HANDOVER (release-manager, GOALS §M6)
Fill every template section: URLs; test-account **location** (never passwords); real counts of required/implemented/
tested/verified screens and APIs (from TRACEABILITY, honest per §6); known issues incl. B-83, B-96…B-108; production-
readiness assessment. `node scripts/docs-check.mjs M6` (5 Dec) also fails on `docs/PERFORMANCE_REPORT.md` and
`docs/RELEASE_CHECKLIST.md` still being templates: both are M6 deliverables (performance, release-manager).

## 4. Business rules involved (existing IDs only)
- Audit: BR-GEN-06, BR-GEN-08 (TSUP reset must keep AuditLog rows).
- Staff auth: BR-AUTH-01, BR-AUTH-02 (C6-7/8/9; TSUP-05 staff fixtures).
- Jobs exercised remotely: BR-ORD-05 (5-day auto-cancel, CRON-04), BR-ORD-16 (7-day auto-confirm, CRON-05),
  BR-PAY-03 (clearance +3 days), BR-PAY-04 and BR-DSP-02 (open dispute holds clearance / blocks auto-confirm),
  BR-DSP-10, BR-DSP-11 (CRON-08), BR-TKT-02, BR-TKT-05 (CRON-07), BR-RFQ-05 (CRON-03), BR-QT-03 (CRON-02),
  BR-VER-11 (document expiry). Proposed, enforced only behind flags: BR-ORD-35, BR-QT-13, BR-PAY-09, BR-PAY-12, BR-VER-12.
- Finance in J3: BR-FIN-03, BR-FIN-04; refunds BR-PAY-07 (B-107).
- Staging safety: BR-MKT-01…BR-MKT-06, BR-NOT-18.
No new business rule is introduced by M6.

## 5. Gaps, conflicts, blockers
- **B-54** (open): the GitHub side is now satisfied (`STAGING_TEST_SUPPORT_SECRET`, `STAGING_CRON_SECRET` exist, 4 Dec;
  m1/m2 journeys run remotely, so the Vercel Preview `TEST_SUPPORT_SECRET` exists too). Still open: the
  `.env.example` names `BANK_DETAILS_ENCRYPTION_KEY` and `TEST_SUPPORT_SECRET` (agents cannot read `.env*`; devops to
  check by name and close), and `CRON_SECRET` is not wired into `e2e-preview.yml` (H6). Recommend: close B-54 once both are done.
- **B-83** (open, founder): the schedule never fires. Risk: GitHub also requires a workflow to exist on the default
  branch for `workflow_dispatch`, so the documented `gh workflow run staging-cron.yml --ref develop` workaround may
  fail too (B-83 records a 404) — to verify. Remote journeys do not depend on it if H3 + H6 are built.
- **ADR-010 item 6 vs code** (H4): the "test-support clock" route it names does not exist; solution-architect amends.
- **B-107 (new)**: refund (PAY-08) of a payment whose settlement is Failed (C6-5, reviewer R3 follow-up to `afe768c`).
- **B-108 (new)**: what "all 132 screens re-verified on staging" means when tests skip remotely (§6).

## 6. What "all screens re-verified on staging" can honestly mean
1. **Skipped ≠ verified.** A screen is re-verified on staging only if at least one `@WF-xxx` test for it **ran and passed**
   against the staging URL in the gate run (Playwright JSON report, per WF-ID).
2. **Local-only coverage stays visible.** WF-IDs whose staging tests all skip (`NEEDS_DB`, `NEEDS_STAFF_FIXTURE`,
   `NEEDS_TRADE_FIXTURES`, `NEEDS_TEST_CLOCK`) are reported as "verified locally + API tests; staging render-only" or
   "not run on staging", never as staging-verified.
3. **Journeys must run, not skip.** `@J1`–`@J4` count as passing on staging only with zero skipped journey tests; that
   requires H1–H6.
4. **Minimum per screen.** Every WF-ID gets at least a staging smoke (route renders for its role, no 5xx, axe clean),
   using TSUP fixtures for authenticated roles, so no screen relies on DB-only specs for its staging evidence.

**Recommendation (proposed default in B-108):** adopt 1–4; qa adds a per-WF remote coverage report (ran/passed/skipped)
from the gate's JSON report, and TRACEABILITY/FINAL_HANDOVER state the real staging-verified count. If a WF-ID cannot
reach a non-skipped staging test by the M6 gate, list it as a known issue rather than counting it.
