# Feature inventory

Owner: product-analyst. Derived only from `docs/spec/00–13`, `design/wireframes/`, `docs/DECISIONS.md` (D-01…D-31, ADR-001…ADR-013) and `CLAUDE.md`. Written 29 Nov 2026 on `m0-foundations`. Statuses re-synced 11 Dec 2026 from TRACEABILITY, API_INVENTORY, TEST_RESULTS and the M6 gates: M0–M6 are `verified` and merged into `develop` (`docs/PROGRAM_STATE.json`); local gate `VERIFY M6: PASS (8 checks, commit da868cd)` (merge-milestone) and `d11f1f9`; staging gate `e2e-preview` run 47571452874 on `6dbf8c5` `VERIFY all: PASS`; `node scripts/trace-check.mjs M6` 126/126 screens, 448/448 APIs. **Status counts (212 rows, 12 Dec 2026, after D-31): 192 in scope and done (every approved rule built, its flag on outside production), 8 rejected by D-31 (their approved default rejects the feature; flag stays off), 12 deferred by founder rulings.**

**Columns**
- **Milestone** follows the wireframe mapping in `docs/GOALS.md` / `docs/WIREFRAME_INVENTORY.md`. Features with no wireframe (spec-only) are placed in the milestone whose spec-13 phase builds them.
- **Scope**: `in` (spec or founder ruling), `proposed` (D-10 screens, or wireframe-only behaviour logged in `docs/BLOCKERS.md`), `deferred` (founder ruling).
- **Flag**: feature flag guarding a `proposed` feature. D-10 flags default **on** in staging for review (D-10). Every other proposed flag defaults **off** (CLAUDE.md).
- **Status**: set by qa/CTO from recorded evidence only. No row is `todo`.
  - `done`: the feature's screens are `Done` in `docs/TRACEABILITY.md` (route on the real API and database, Playwright test tagged `@WF-xxx`, evidence recorded) and its milestone gate passed (M1 `c6be7c3`; M2 `7e8f1cd`, shown as `done (verify M2 7e8f1cd)` on rows that waited for that gate; M3 `VERIFY M3: PASS` at `c8c7945`, PR #10; M4 T4-45 before PR #25 `5d49f0b`; M5 `VERIFY M5: PASS` at `fe9ed60`, PR #41 `c53b7fc`; M6 above). M0 rows cite their TRACEABILITY WF-IDs (M0 gate `9ede5e2`); rows with no WF-ID cite the code and the unit / API / e2e tests that cover them. Spec-only rows are covered by the e2e specs and API tests of the routes they serve. A trailing note (`D-10 flag on in staging`, `export behind FF_EXTRA_EXPORTS, off`) qualifies the row without changing its status.
  - `done (API)`: the server behaviour (a job, predicate or endpoint) is built and API-tested, but there is no separate screen evidence.
  - `built, flag off`: the code exists behind a proposed flag that stays off until the founder approves the rule. It is not reachable in staging and has no screen evidence. `built behind the flag (off)` and `partly built behind the flag (off)` are the same, with the note saying what exists and what does not.
  - `not built (flag off, B-xx)`: a proposed feature with only its flag name (default off); the blocker names the open founder question. `not built (deferred, D-xx)`: in scope, but its service is deferred by that ruling.
  - `deferred (D-xx)`: out of V1 by the founder ruling cited; no code, no screen (TRACEABILITY keeps those WF-IDs `todo`).
- "spec-only" in WF-IDs means spec 03 routes it but no wireframe exists. Build it from shared patterns (WF-117–128) and spec 10 states.

| F-ID | Feature | App / experience | Milestone | WF-IDs | Source | Scope | Flag | Status |
|---|---|---|---|---|---|---|---|---|
| F-PLAT-01 | Monorepo, app shell route groups (marketplace, buyer, supplier, admin, support) | platform | M0 | — | ADR-001, 13 Phase 0 | in | — | done (pnpm monorepo apps/web + packages/*; route groups (marketplace), buyer, supplier, admin, support; e2e/shell portal-shell, console-shell; TRACEABILITY WF-110) |
| F-PLAT-02 | Audit log write service (append-only, same transaction as every write/state change) | platform | M0 | — | CLAUDE.md, 06 §13, 09 AuditLog, 12 | in | — | done (server/audit.ts; tests/api/db/audit-and-ids, audit-transition) |
| F-PLAT-03 | File storage service (private documents, public images, signed URLs, MIME/size limits) | platform | M0 | WF-120 | D-25 J5, ADR-001, 13 | in | — | done (M0; TRACEABILITY WF-120; server/storage unit tests, tests/api/uploads*) |
| F-PLAT-04 | Notification service (in-app + email, templates, preferences, staging sandbox redirect) | platform | M0 | WF-114 | 08 §L, 13 Phase 0, ADR-002 | in | — | done (M0; TRACEABILITY WF-114; tests/api/notifications, email; staging email = outbox, B-45 / D-30) |
| F-PLAT-05 | Public ID generator with fixed prefixes (ORD-, RFQ-, INQ-, QT-, SHP-, TKT-, DSP-, SUP-, BUY-, PRD-, INV-, STL-) | platform | M0 | — | 00, 09, CLAUDE.md | in | — | done (packages/shared ids.test; tests/api/db/audit-and-ids) |
| F-PLAT-06 | Money (minor units + ISO currency, USD/BDT) and date (`24 Nov 2026`) formatting | platform | M0 | — | 00, 09, CLAUDE.md | in | — | done (packages/shared money.test, dates.test) |
| F-PLAT-07 | Scheduled jobs framework with injectable clock (Vercel Cron) | platform | M0 | — | ADR-001, 13 Jobs | in | — | done (server/clock.ts; `/api/cron/*` routes, tests/api/cron-*; staging calls them from `.github/workflows/staging-cron.yml`, no Vercel Cron: it only runs on production) |
| F-PLAT-08 | Feature-flag framework (named flags; D-10 on in staging, other proposed flags off) | platform | M0 | — | CLAUDE.md, D-10 | in | — | done (packages/shared feature-flags.test; tests/api/config-categories) |
| F-PLAT-09 | Staging safety: noindex, email sandbox, MARKETING_MODE guard, no real payments | platform | M0 | — | CLAUDE.md, ADR-002 | in | — | done (robots-noindex + env MARKETING_MODE unit tests, tests/api/email, verify `staging-noindex`; staging email = outbox, not sent, B-45 / D-30; payments tracking-only, D-01) |
| F-PLAT-10 | Fictional seed data from spec 11, labelled; sample images labelled | platform | M0 | — | 11, D-20 | in | — | done (packages/db/seed, labelled per D-20 / D-29; tests/api/db/seed) |
| F-PLAT-11 | Health endpoint `/api/health` reporting DB status | platform | M0 | — | GOALS M0 | in | — | done (`/api/health`; tests/api/health; verify `staging-health` in run 47571452874) |
| F-PLAT-12 | Required UX states on every screen (loading, skeleton, empty, filtered-empty, error, validation, success, permission denied, confirm, unsaved, offline) and responsive 375–1440 | platform | M0 | WF-117, WF-118, WF-119, WF-128 | 10 §1–2, D-22 | in | — | done (M0; TRACEABILITY WF-117, 118, 119, 128; 5 widths 375–1440) |
| F-DS-01 | Design tokens wired (tokens win; missing spec-02 tokens added; Plus Jakarta Sans) and style-guide page | shared | M0 | WF-125 | 02, D-15, D-16 | in | — | done (M0; TRACEABILITY WF-125) |
| F-DS-02 | Component library showcase (buttons, inputs, selects, date pickers, tabs, steppers) | shared | M0 | WF-126 | 02 §8 | in | — | done (M0; TRACEABILITY WF-126) |
| F-DS-03 | Data table pattern (column toggle, row selection, bulk actions, mobile card list) | shared | M0 | WF-127 | 02 §8, 10 §2 | in | — | done (M0; TRACEABILITY WF-127) |
| F-DS-04 | Skeleton and loading library | shared | M0 | WF-128 | 10 §1 | in | — | done (M0; TRACEABILITY WF-128) |
| F-SHELL-01 | Marketplace header (desktop) with category strip, search, Post RFQ, region/currency, auth buttons | shared | M0 | WF-110 | 03 Global shell | in | — | done (M0; TRACEABILITY WF-110) |
| F-SHELL-02 | Mobile header and buyer bottom nav (Home, Search, RFQs, Orders, Account) | shared | M0 | WF-111 | 03 Mobile, 10 §2 | in | — | done (M0; TRACEABILITY WF-111) |
| F-SHELL-03 | Mega menu / category nav panel | shared | M0 | WF-112 | 03 Global shell | in | — | done (M0; TRACEABILITY WF-112) |
| F-SHELL-04 | Global search overlay (products/suppliers, recent searches) | shared | M0 | WF-113 | 03 Global shell, 04 §2 | in | — | done |
| F-SHELL-05 | Portal/console shells: top bar, role-specific sidebars, collapsible/drawer | shared | M0 | WF-110 | 03 Portal shell, 13 gaps | in | — | done (M0; TRACEABILITY WF-110) |
| F-SHELL-06 | Account menu + role-aware workspace switcher | shared | M0 | WF-115 | 03, 13 gaps, D-13 | in | — | done (M0; TRACEABILITY WF-115) |
| F-SHELL-07 | Marketplace footer (columns, trust block, contact placeholder, computed copyright year) | shared | M0 | WF-116 | 03 Footer, D-18, D-23 | in | — | done (M0; TRACEABILITY WF-116) |
| F-SHELL-08 | Notifications panel / activity feed | shared | M0 | WF-114 | 02 §8, 03 §C, 08 §L | in | — | done (M0; TRACEABILITY WF-114) |
| F-UI-01 | Toast queue and inline alerts | shared | M0 | WF-117 | 10 §1 | in | — | done (M0; TRACEABILITY WF-117) |
| F-UI-02 | Universal confirm modal | shared | M0 | WF-118 | 10 §1 | in | — | done (M0; TRACEABILITY WF-118) |
| F-UI-03 | Unsaved-changes bar + leave dialog; draft autosave (10 s) | shared | M0 | WF-119 | 10 §1, §5 | in | — | done (M0; TRACEABILITY WF-119) |
| F-UI-04 | File upload component (drag-drop, progress, type/size errors) | shared | M0 | WF-120 | 02 §8, D-25 J5 | in | — | done (M0; TRACEABILITY WF-120) |
| F-UI-05 | "My files" asset library listing every upload and where it is used | shared | M0 | WF-120 | WF-120 only (B-38) | rejected (D-31) | FF_ASSET_LIBRARY | not in V1 (D-31: the approved default of B-38 rejects it; flag stays off); not built (flag off, B-38) |
| F-UI-06 | Right-side drawer | shared | M0 | WF-121 | 02 §8, 06 intro | in | — | done (M0; TRACEABILITY WF-121) |
| F-UI-07 | 404 page | shared | M0 | WF-122 | 10 §1 | in | — | done (M0; TRACEABILITY WF-122) |
| F-UI-08 | 500 page with error reference | shared | M0 | WF-123 | 10 §1 | in | — | done (M0; TRACEABILITY WF-123) |
| F-UI-09 | Maintenance page + maintenance-mode setting | shared | M0 | WF-124 | 06 §14 | in | — | done (M0; TRACEABILITY WF-124) |
| F-AUTH-01 | Buyer/supplier sign-in (remember me 7 days, generic errors, lockout, suspended state) | shared | M0 | WF-131 | 04 §6, 12 Rules | in | — | done (M0; TRACEABILITY WF-131) |
| F-AUTH-02 | Buyer sign-up + email verification | shared | M0 | WF-132 | 04 §6, 03 §B | in | — | done (M0; TRACEABILITY WF-132). D-31 (B-24, BR-AUTH-12): password not the email, strength meter and 24 h browser sessions built behind FF_AUTH_POLICY (tests/api/auth-policy.api.test.ts; e2e sign-up "password rule"), ready to switch on |
| F-AUTH-03 | Forgot / reset password (generic response, expired link state) | shared | M0 | WF-131 | 04 §6 | in | — | done (M0; TRACEABILITY WF-131) |
| F-AUTH-04 | Buyer company setup stepper (company, location, contact, sourcing interests) | buyer | M0 | WF-132 | 04 §6, 03 §B `/onboarding/buyer` | in | — | done (M0; TRACEABILITY WF-132) |
| F-AUTH-05 | Staff admin login (email + password) | admin | M0 | WF-056 | 06 §1 | in | — | done (M0; TRACEABILITY WF-056) |
| F-AUTH-06 | Staff mandatory TOTP 2FA (enrolment, recovery codes, trust device 30 days) | admin | M0 | WF-057 | 06 §1, 12 Rules, CLAUDE.md | in | — | done (M0; TRACEABILITY WF-057) |
| F-AUTH-07 | Support console login (same staff auth, no external SSO in V1) | support | M0 | WF-076 | 07, ADR-001 | in | — | done (M0; TRACEABILITY WF-076) |
| F-AUTH-08 | Session management: staff 30-min idle timeout modal, active sessions list, revoke | shared | M0 | WF-057, WF-029, WF-055 | 06 §1, 12 Rules, 04 §13 | in | — | done (M0; TRACEABILITY WF-057, WF-029, WF-055) |
| F-AUTH-09 | Role model + server-side permission and ownership guards (spec 12 keys) | platform | M0 | — | 12, CLAUDE.md, ROLES_AND_PERMISSIONS | in | — | done (M0; TRACEABILITY WF-056, WF-115; packages/shared permissions.test, tests/api/permission-boundaries, e2e/security permission matrices) |
| F-AUTH-10 | Access-denied (403) page / permission-denied state | shared | M0 | — (spec-only) | 06 §1, 10 §1 | in | — | done (M0; TRACEABILITY WF-115) |
| F-MKT-01 | Product analytics (PostHog test project, staging only; no-op when unset); key-action events | platform | M0 | — | D-12, 13 DoD | in | — | done (11 Dec 2026): server-side key-action events through the PostHog capture API (`apps/web/src/server/analytics`, 10 events on the J1–J4 key routes); a no-op until a PostHog test project key is set with `MARKETING_MODE=test` on staging (the project itself is deferred, D-30). Tests: apps/web/src/server/analytics/index.test.ts; tests/api/analytics-key-actions.api.test.ts |
| F-MKT-02 | Google Analytics 4 (gtag) | marketing | — | — | D-11 | deferred | — | deferred (D-11) |
| F-MKT-03 | GA4 Measurement Protocol (server events) | marketing | — | — | D-11 | deferred | — | deferred (D-11) |
| F-MKT-04 | Meta Pixel | marketing | — | — | D-11 | deferred | — | deferred (D-11) |
| F-MKT-05 | Meta Conversions API (CAPI) | marketing | — | — | D-11 | deferred | — | deferred (D-11) |
| F-MKT-06 | Google Merchant Center product feed | marketing | — | — | D-11 | deferred | — | deferred (D-11) |
| F-MKT-07 | Meta Commerce (catalog) feed | marketing | — | — | D-11 | deferred | — | deferred (D-11) |
| F-SUP-01 | Supplier sign-up (account step: email, password, name, mobile +880, email verification) | supplier | M1 | WF-031 | 05 §1 step 1 | in | — | done |
| F-SUP-02 | Supplier registration step 1: company type and basic info, products & markets | supplier | M1 | WF-031 | 05 §1 steps 2–5 | in | — | done |
| F-SUP-03 | Supplier registration step 2: legal documents and bank details (encrypted, last 4) | supplier | M1 | WF-032 | 05 §1 steps 6–7, D-25 J4 | in | — | done |
| F-SUP-04 | Supplier registration step 3: factory photos, team, terms, submit for verification | supplier | M1 | WF-033 | 05 §1 step 8, 05 §13 | in | — | done. D-31 (B-39): "Factory photos (min. 4)" at SONB-04 behind FF_PRODUCT_LIFECYCLE_EXT (tests/api/supplier-onboarding.api.test.ts), ready to switch on |
| F-SUP-05 | Supplier dashboard (verification banner, KPIs, to-do list, settlement summary, activity) | supplier | M1 | WF-035 | 05 §2 | in | — | done |
| F-SUP-06 | Company profile edit + public preview + submit for review (legal fields lock) | supplier | M1 | WF-036 | 05 §3, 03 §D | in | — | done |
| F-SUP-07 | Supplier team & access management (invite, roles, remove) | supplier | M1 | WF-037 | 05 §13, 12 | in | — | done |
| F-SUP-08 | Supplier support tickets (`/supplier/support`) | supplier | M5 | — (spec-only) | 03 §D, 07 Create ticket | in | — | done |
| F-SUP-09 | Supplier account settings: profile and security (password, 2FA, sessions) at `/supplier/settings/{profile,security}` | supplier | M5 | WF-055 | 03 §D, 05 §13 | in | — | done |
| F-VER-01 | Verification center (level progress, checklist, per-doc status, timeline, expiry warnings) | supplier | M1 | WF-034 | 05 §4 | in | — | done |
| F-VER-02 | Verification resubmission form | supplier | M1 | WF-087 | 05 §4 Resubmit | in | — | done |
| F-VER-03 | Document expiry job: 30-day warning, Expired flag, notices | platform | M1 | WF-034, WF-085 | 05 §4, 06 §5 | in | — | done |
| F-VER-04 | Auto-downgrade of level after expiry grace period | platform | M1 | WF-034 | 06 §5 (grace value missing, B-21) | in (D-31) | FF_AUTO_DOWNGRADE | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built, flag off |
| F-VER-05 | New verification case after Approved/Rejected (re-apply or request a higher level) | supplier | M1 | WF-034, WF-087 | 08 §G gap (B-49, BR-VER-20) | in (D-31) | FF_VERIFICATION_NEW_CASE | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built, flag off |
| F-VER-06 | Rejecting a legal-field re-review returns the case to Approved (held change discarded, level kept) | staff | M1 | WF-062, WF-036 | 05 §3 gap (B-56, BR-VER-25) | in (D-31) | FF_VERIFICATION_REREVIEW_RESTORE | done (API) |
| F-VER-07 | Document renewal on an approved case: old document valid until a document-only review decides the renewal | supplier, staff | M1 | WF-034, WF-087, WF-086 | 05 §4 / 08 §G gap (B-57, BR-VER-26) | in (D-31) | FF_VERIFICATION_DOCUMENT_RENEWAL | done (API) |
| F-PROD-01 | Supplier product list (tabs with counts, filters, bulk archive/submit, inline rejection reason) | supplier | M1 | WF-038 | 05 §5 | in | — | done |
| F-PROD-02 | Supplier product detail + moderation history | supplier | M1 | WF-039 | 05 §5 | in | — | done |
| F-PROD-03 | Add product multi-step form with live preview | supplier | M1 | WF-040 | 05 §6 | in | — | done |
| F-PROD-04 | Edit product (revision while live) | supplier | M1 | WF-041 | 05 §6, 08 §F | in | — | done |
| F-PROD-05 | Bulk product CSV import | supplier | M1 | WF-042 | D-10 | in (D-31) | FF_PRODUCT_CSV_IMPORT | done |
| F-PROD-06 | Product moderation appeal flow | supplier | M1 | WF-043 | D-10 | in (D-31) | FF_MODERATION_APPEALS | done |
| F-ADM-01 | User management list (buyers, suppliers, staff tabs; filters; bulk suspend; export CSV) | admin | M1 | WF-059 | 06 §3 | in | — | done (AUSR-07 export button behind FF_EXTRA_EXPORTS; safe to switch on, D-31 / B-27, B-53) |
| F-ADM-02 | User detail: profile, activity, sessions, suspend/reactivate, reset access | admin | M1 | WF-060 | 06 §3 | in | — | done |
| F-ADM-03 | Impersonation (view-as), read-only, banner, audit-logged | admin | M1 | WF-060 | 06 §3, 12 Rules, CLAUDE.md | in | — | done |
| F-ADM-04 | Staff accounts: invite, assign role, deactivate, enforce 2FA | admin | M1 | WF-059 | 06 §14 Staff accounts | in | — | done |
| F-ADM-05 | Supplier management list + supplier detail tabs + actions | admin | M1 | WF-061 | 06 §4 | in | — | done |
| F-ADM-06 | Verification dashboard / queue (tabs, SLA age, assignee, expiring docs) | admin | M1 | WF-085 | 06 §5 | in | — | done |
| F-ADM-07 | Verification review workspace (3-pane, doc preview, per-doc decisions, case actions) | admin | M1 | WF-062, WF-086 | 06 §5 | in | — | done. D-31 (B-22): WF-086 Data Match marked by the reviewer (VCASE-15) |
| F-ADM-08 | Verification audit trail / history | admin | M1 | WF-088 | 06 §5, §13 | in | — | done |
| F-ADM-09 | Compliance policy / verification criteria page (DRAFT content) | marketplace | M1 | WF-089 | 05 §4, D-19 | in | — | done |
| F-ADM-10 | Automated flagging rules editor (rule-based, admin-editable, no scoring) | admin | M1 | WF-090 | D-09 | in | — | done |
| F-ADM-11 | Product moderation queue | admin | M1 | WF-063 | 06 §6 | in | — | done |
| F-ADM-12 | Product moderation detail and action panel (diff for revisions) | admin | M1 | WF-064 | 06 §6 | in | — | done |
| F-ADM-13 | Category and taxonomy editor (tree, attributes, merge, archive) | admin | M1 | WF-065 | 06 §7 | in | — | done |
| F-ADM-14 | HS code mapping | admin | M1 | WF-066 | D-10 | in (D-31) | FF_HS_CODE_MAPPING | done |
| F-ADM-34 | Flag-rule extras: "Warn sender" action and 30-day dry run | admin | M1 | WF-090 | WF only (B-51, BR-PRD-22) | in (D-31) | FF_FLAG_RULE_EXTRAS | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built, flag off |
| F-ADM-35 | Moderation queue priority column and sort | admin | M1 | WF-063 | WF only (B-53, BR-PRD-21) | in (D-31) | FF_MODERATION_PRIORITY | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built, flag off |
| F-ADM-36 | Delete an unused category | admin | M1 | WF-065 | WF only (B-52, BR-CAT-05) | in (D-31) | FF_CATEGORY_DELETE | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built, flag off |
| F-DISC-01 | Homepage (hero search, categories, featured products, verified suppliers, hubs, RFQ band, supplier CTA) | marketplace | M2 | WF-001 | 04 §1 | in | — | done (verify M2 7e8f1cd) |
| F-DISC-02 | Category landing | marketplace | M2 | WF-002 | 04 §2, 03 §A | in | — | done (verify M2 7e8f1cd) |
| F-DISC-03 | Product search results, grid view, filters, sort, pagination | marketplace | M2 | WF-003 | 04 §2 | in | — | done |
| F-DISC-04 | Product search list view | marketplace | M2 | WF-004 | 04 §2 | in | — | done |
| F-DISC-05 | Product card (states, save, quick view, contact supplier) | marketplace | M2 | WF-005 | 04 §2, 02 §8 | in | — | done |
| F-DISC-06 | Product detail (gallery, buy box, tiered pricing, tabs, supplier rail, related) | marketplace | M2 | WF-006 | 04 §3 | in | — | done (verify M2 7e8f1cd) |
| F-DISC-07 | Product detail mobile sticky action bar: [Save] [Send inquiry] [Request quote] in M2 (Request quote behind release switch FF_RELEASE_M3_QUOTING); "Request order" (D-01) added in M4 behind FF_RELEASE_M4_ORDERS | marketplace | M2 | WF-007 | 04 §3, 10 §2, D-01, CTO D3 (M2 scope) | in | — | done |
| F-DISC-08 | Supplier discovery (filters, sort, cards) | marketplace | M2 | WF-008 | 04 §4 | in | — | done (verify M2 7e8f1cd) |
| F-DISC-09 | Supplier public profile (tabs, trust panel, certifications, contact visibility) | marketplace | M2 | WF-009 | 04 §5 | in | — | done (verify M2 7e8f1cd) |
| F-DISC-10 | Featured collections / promotional landing | marketplace | M2 | WF-010 | D-10 | in (D-31) | FF_COLLECTIONS | done (verify M2 7e8f1cd) |
| F-DISC-11 | Trending & featured suppliers hub | marketplace | M2 | WF-011 | D-10 | in (D-31) | FF_FEATURED_SUPPLIERS_HUB | done |
| F-DISC-12 | Saved products and saved suppliers | buyer | M2 | WF-012 | 03 §C, 04 §13 | in | — | done |
| F-DISC-13 | Multiple saved lists, compare from saved, "Post RFQ from saved" | buyer | M2 | WF-012, WF-005 | WF only (B-38) | rejected (D-31) | FF_SAVED_LISTS | not in V1 (D-31: the approved default of B-38 rejects it; flag stays off); not built (flag off, B-38) |
| F-DISC-14 | Saved searches and saved filter sets (with alerts) | buyer | M2 | WF-013, WF-113 | D-10 | in (D-31) | FF_SAVED_SEARCHES | done |
| F-DISC-15 | Recently viewed (strip + `/buyer/recent`) | buyer | M2 | — (spec-only) | 03 §C, 04 §2, 09 RecentView | in | — (guest part: FF_GUEST_RECENTLY_VIEWED) | done; guest strip + browser storage + merge at sign-in built 12 Dec 2026 (BR-DISC-19, B-63, D-31): CATL-12, tests/api/saved-items-recent.api.test.ts, e2e/marketplace/d31-discovery.spec.ts @WF-003 @WF-006 |
| F-DISC-16 | Guest auth modal that resumes the gated action | marketplace | M2 | WF-006 | 04 §3 | in | — | done (verify M2 7e8f1cd) |
| F-DISC-17 | Supplier trust score, ratings/reviews display, "sourcing insights" price band | marketplace | M2 | WF-006, WF-009 | WF only (B-23) | rejected (D-31) | FF_TRUST_SCORE | not in V1 (D-31: the approved default of B-23 rejects it; flag stays off); not built (flag off, B-23) |
| F-DISC-18 | Personalised recommended categories and popular-search chips (homepage) | marketplace | M2 | WF-001 | 04 §1 (B-60, approved D-31) | in | FF_DISCOVERY_PERSONALIZATION | done (D-31, flag on outside production); built 12 Dec 2026 (D-31): chips = most frequent searches of the last 30 days from `search_logs` (no user data); tests/api/popular-searches.api.test.ts, e2e/marketplace/d31-discovery.spec.ts @WF-001; flag ready to switch on |
| F-DISC-19 | Homepage buyer testimonials | marketplace | M2 | WF-001 | 04 §1 item 11 (no content source, B-60) | rejected (D-31) | FF_HOME_TESTIMONIALS | not in V1 (D-31: the approved default of B-60 rejects it; flag stays off); not built (flag off, B-60) |
| F-DISC-20 | Product page FAQ from Help Center articles tagged `product-faq` | marketplace | M2 | WF-006 | 04 §3 (no data model, B-60) | in (D-31) | FF_PRODUCT_FAQ | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built, flag off |
| F-DISC-21 | Search ranking boosts: verification level and listing freshness (ADR-006 §6) | marketplace | M2 | WF-003, WF-004 | ADR-006 §6 (BR-DISC-20, B-66, approved D-31) | in | FF_SEARCH_RANKING_BOOSTS | done (D-31, flag on outside production); built 12 Dec 2026 (D-31): score × (1 + 0.05/0.07/0.10 by level) × (1 + 0.1·e^(−age_days/90)) on CATL-02, CATL-05 (level only) and SRCH-01; tests/api/search-ranking-boosts.api.test.ts, apps/web/src/server/services/search/sql.test.ts; flag ready to switch on |
| F-INQ-01 | Send inquiry modal (product/supplier, qty, message, attachments, business card toggle); creates the inquiry in `Sent` via INQ-01 (moved M3 → M2) and notifies the supplier (BR-NOT-01); supplier inbox stays M3 | marketplace | M2 | WF-001, WF-005, WF-006, WF-007, WF-008, WF-009 | 04 §3, 13 Phase 2, CTO D1 (M2 scope) | in | — | done (verify M2 7e8f1cd) |
| F-BUY-01 | Buyer profile & account settings (personal, company, addresses, team, security, notifications, region); team tab `/buyer/settings/team` with BTEAM-01…06 (invite, role, remove, revoke, resend) | buyer | M2 | WF-029 | 04 §13, 12 Buyer, CTO D5 (M2 scope) | in | — | done |
| F-BUY-03 | Units display preference (metric / imperial) on Language & Region; convertible stored measurements shown converted | buyer | M2 | WF-029, WF-006 | 04 §13 (B-64 (a), BR-ACC-16, approved D-31) | in | FF_UNIT_PREFERENCE | done (D-31, flag on outside production); built 12 Dec 2026 (D-31): `users.units`, ME-01/03 `units`, WF-029 control, display conversion of mass/length/area/volume units; tests/api/account-security.api.test.ts, apps/web/src/lib/units.test.ts, e2e/buyer/d31-unit-preference.spec.ts @WF-029 @WF-006; flag ready to switch on |
| F-BUY-02 | Help center + knowledge base articles + contact support + my tickets (customer tickets store channel `web`, BR-TKT-17 proposed, B-64) | buyer | M2 | WF-030 | 03 §A, §C, 07, CTO D6 (M2 scope) | in | — | done |
| F-CONT-01 | About Us (DRAFT content) | marketplace | M2 | WF-129 | 03 §A, D-19 | in | — | done |
| F-CONT-02 | Contact Us (labelled placeholder details) | marketplace | M2 | WF-130 | 03 §A, D-18 | in | — | done |
| F-CONT-03 | Contact form that creates a support ticket (CONT-01) | marketplace | M2 | WF-130 | WF only (B-35), CTO D4 (M2 scope): stays off | in (D-31) | FF_CONTACT_FORM_TICKETS | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built, flag off |
| F-CONT-04 | Info pages: how it works, trade assurance, sell on Tenzen (DRAFT content) | marketplace | M2 | — (spec-only) | 03 §A, B-35 | in | — | done |
| F-CONT-05 | Legal / policy pages `/legal/:doc` (Terms, Privacy, Shipping, Refund & dispute, Prohibited items), DRAFT | marketplace | M2 | — (spec-only) | 03 §A Footer, D-19 | in | — | done |
| F-SEO-01 | SEO metadata, canonical URLs, Product/Organization structured data, sitemap, staging noindex | marketplace | M2 | WF-001–WF-009 | GOALS M2, CLAUDE.md | in | — | done (verify M2 7e8f1cd) |
| F-RFQ-01 | RFQ create step 1: product, specs, attachments, quantity, target price (save draft) | buyer | M3 | WF-014 | 04 §9 | in | — | done |
| F-RFQ-02 | RFQ create step 2: delivery, incoterm, payment, deadline, visibility, preview, submit | buyer | M3 | WF-015 | 04 §9, D-25 J2 | in | — | done |
| F-RFQ-03 | Buyer RFQ list (tabs Draft/Open/Quoting/Awarded/Closed/Expired) | buyer | M3 | WF-016 | 04 §9 | in | — | done |
| F-RFQ-04 | Buyer RFQ detail: timeline, supplier responses, shortlist, revise, reject, accept, edit/extend, close | buyer | M3 | WF-017 | 04 §9 | in | — | done |
| F-RFQ-05 | Supplier RFQ marketplace (matching/all, filters, card, detail, save, not interested, verified-to-quote lock) | supplier | M3 | WF-046 | 05 §8 | in | — | done; FF_RFQ_FEED_RULES "Email verified" card line built (12 Dec 2026); B-81 pending readers (ungated, 12 Dec 2026) |
| F-RFQ-06 | Saved RFQs (`/supplier/rfqs/saved`) | supplier | M3 | — (spec-only) | 03 §D | in | — | done |
| F-RFQ-07 | RFQ expiry job (deadline passed, no award → Expired) | platform | M3 | — | 08 §D, D-25 J2 | in | — | done (API) |
| F-RFQ-08 | Messages between the buyer and a quoting supplier on a submitted RFQ quotation | buyer, supplier | M3 | WF-017 | WF only (B-71, M3 scope) | in (D-31) | FF_RFQ_MESSAGES | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built behind the flag (off): Messages panels on WF-017 and WF-047/048 (D-31, 12 Dec 2026); ready to switch on |
| F-QT-01 | Quotation comparison (2–4 side-by-side; accept, request changes, reject) | buyer | M3 | WF-018 | 04 §10 | in | — | done; accept ship-to built behind FF_ACCEPT_SHIP_TO (off; 12 Dec 2026) |
| F-QT-02 | Buyer all received quotations (`/buyer/quotations`) | buyer | M3 | — (spec-only) | 03 §C, 08 §A Flow 1 step 8 | in | — | done |
| F-QT-03 | Quotation composer (from RFQ/inquiry; auto total; validity default 14 days) | supplier | M3 | WF-047 | 05 §9, D-25 J1 | in | — | done |
| F-QT-04 | Quotation templates, freight line | supplier | M3 | WF-047 | WF only (B-08) | in (D-31) | FF_QUOTATION_TEMPLATES | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built behind the flag (off): Templates panel and freight line on WF-047 (D-31, 12 Dec 2026); ready to switch on |
| F-QT-05 | Quotations list & history (tabs, versions, revise, withdraw) | supplier | M3 | WF-048 | 05 §9 | in | — | done |
| F-QT-06 | Quotation validity expiry job | platform | M3 | — | 08 §E, D-25 J1 | in | — | done (API) |
| F-INQ-02 | Buyer inquiries list + thread (split view, request quotation, convert to RFQ, close, report) | buyer | M3 | WF-019 | 04 §8 | in | — | done |
| F-INQ-03 | Supplier inquiries list (response-time indicator) | supplier | M3 | WF-044 | 05 §7 | in | — | done |
| F-INQ-04 | Supplier inquiry detail (reply, send quotation, internal notes, assign, close, saved replies) | supplier | M3 | WF-045, WF-121 | 05 §7, 04 §8 quick replies | in | — | done; saved replies built behind FF_SAVED_REPLIES (off; 12 Dec 2026) |
| F-ADM-15 | Inquiry / RFQ / quotation monitoring (signals, flag, escalate, assign, notes, remove RFQ) | admin | M3 | WF-067 | 06 §8 | in | — | done |
| F-ADM-37 | Hold for review on trade content (inquiry, RFQ, message rules): held items listed first in monitoring, staff Release or Close | admin | M3 | WF-067, WF-090 | BR-PRD-12, D-09; outcome undefined (B-70, review M2 R-4) | in (D-31) | FF_TRADE_HOLD | done (D-31, 12 Dec 2026: rule approved, flag on outside production); built behind the flag (off): B-70 edges settled (D-31), held quotation-thread messages, Held messages panel (12 Dec 2026); ready to switch on |
| F-ORD-01 | Direct order request ("cart"): "Request order" adds a line to the company's Draft order for that supplier (one Draft per supplier = the cart); items grouped per supplier, one order per supplier | buyer | M4 | WF-020 | D-01, M4 CTO D6; unit price BR-ORD-37 (proposed, B-93); BR-ORD-27 (approved D-31, B-40) | in | FF_DIRECT_ORDER_MOQ_CHECK (B-40 extras) | done; B-40 built 12 Dec 2026 behind FF_DIRECT_ORDER_MOQ_CHECK (below-MOQ block + Move to RFQ, WF-021 shipping option from the product incoterms, PO number and forwarder; tests/api/buyer-orders "B-40 …", e2e/buyer/wf-020-022-d31-checkout), ready for the flag switch |
| F-ORD-02 | Order request review: ship-to/consignee, incoterm/shipping option | buyer | M4 | WF-021 | D-01, M4 CTO D6 (incoterm only, shipping 0) | in | — | done |
| F-ORD-03 | Payment terms selection + place order (instructions only, no capture; submit → Pending Supplier Acceptance, 5-day deadline) | buyer | M4 | WF-022 | D-01, D-24, M4 CTO D6 | in | — | done |
| F-ORD-04 | Order confirmation (Pending Supplier Acceptance, next steps) | buyer | M4 | WF-023 | D-01, 04 §10 | in | — | done |
| F-ORD-05 | Buyer dashboard (KPIs, needs attention, active orders, RFQs, saved, activity, onboarding checklist) | buyer | M4 | WF-024 | 04 §7 (replaces the M2 placeholder) | in | — | done |
| F-ORD-06 | Buyer orders list | buyer | M4 | WF-025 | 04 §11 | in | — | done |
| F-ORD-07 | Buyer order detail (lifecycle, timeline, items, payment status (one tracking record), documents, messages, actions) | buyer | M4 | WF-026 | 04 §11, M4 CTO D1 (payment record), D8 (timeline) | in | — | done |
| F-ORD-08 | Delivery confirmation from In Transit or Delivered (condition Good/Damaged/Short, photo, auto-confirm date; payment → Pending Clearance) | buyer | M4 | WF-095 | 04 §12, 08 §B, M4 CTO D1, D2, D12 | in | — | done |
| F-ORD-09 | Supplier orders list (auto-cancel countdown; buyer company shown; Convert-to-order Drafts) | supplier | M4 | WF-049 | 05 §10, M4 CTO D5, D7 | in | — | done |
| F-ORD-10 | Supplier order detail (accept/reject/request changes, processing, PI, mark ready, create shipment, remind buyer; buyer company and contact) | supplier | M4 | WF-050 | 05 §10, M4 CTO D4, D5; BR-SHP-12 (approved D-31, B-87) | in | FF_MULTI_SHIPMENT (several shipments) | done; B-87 built 12 Dec 2026 behind FF_MULTI_SHIPMENT (Add Another Shipment, every shipment listed, the order follows the least advanced one; tests/api/order-state, shipments, e2e/admin/wf-069-098-d31-orders), ready for the flag switch |
| F-ORD-11 | Order-scoped message thread | shared | M4 | WF-026, WF-050 | 04 §11, 09 Message | in | — | done |
| F-ORD-12 | Order documents (PI, CI, packing list, B/L/AWB, CoO, inspection; download all zip; versions; locks with Delete / Replace of an unlocked document) | shared | M4 | WF-026, WF-050, WF-052, WF-069 | 04 §11, 05 §11; BR-ORD-34 (approved D-31, B-85) | in | FF_ORDER_DOCUMENT_LOCKS (locks, SORD-13 / SORD-14, AORD-09) | done; 12 Dec 2026 (B-85 fix): a newer version is always allowed (old one in history), every upload locked with the flag on, SORD-13 Delete / SORD-14 Replace once on a document Operations unlocked (WF-050 Locked chip, confirm dialogs), relocked after; tests/api/order-document-locks.api.test.ts, e2e/supplier/wf-050-order-detail.spec.ts |
| F-ORD-13 | Supplier "Convert inquiry to order" (Draft prefilled from the latest quotation, for the buyer to edit and submit) | supplier | M4 | WF-045 | 05 §7, M4 CTO D7 | in | — | done |
| F-ORD-14 | Reorder from a Completed order | buyer | M4 | WF-026 | 08 §B Completed (ORD-13) | in | — | done |
| F-ORD-15 | Auto-cancel job (Pending Supplier Acceptance > 5 days) | platform | M4 | — | 08 §B, CLAUDE.md, M4 CTO D12 (CRON-04) | in | — | done (API) |
| F-ORD-16 | Auto-confirm job (Delivered, no confirmation in 7 days, no dispute) | platform | M4 | — | 08 §B, CLAUDE.md, M4 CTO D12 (CRON-05) | in | — | done (API) |
| F-ORD-17 | Supplier review on Completed order | buyer | M4 | WF-026, WF-008, WF-009 | 08 §B "Review supplier" (B-23, BR-ORD-26, approved D-31) | in | FF_SUPPLIER_REVIEWS | done (D-31, flag on outside production); built 12 Dec 2026 (D-31): `supplier_reviews` table (audit-row reviews migrated), ORD-14 + BuyerOrder `review`, WF-026 review form, public `rating` on CatalogSupplierCard / CatalogSupplierProfile (WF-008 cards and list, WF-009 header) and supplier JSON-LD aggregateRating; no trust score. tests/api/buyer-orders.api.test.ts, tests/api/supplier-reviews.api.test.ts, apps/web/src/server/seo/structured-data.test.ts, packages/ui/src/components/rating.test.ts, e2e/buyer/wf-026-009-supplier-review.spec.ts @WF-026 @WF-009 @WF-008; flag ready to switch on |
| F-SHP-01 | Buyer shipments list (`/buyer/shipments`, spec-only) and shipment tracking (overview, route, timeline, documents, confirm delivery, remind supplier, delayed/missing/exception states) | buyer | M4 | WF-027, spec-only | 04 §12, M4 CTO D9 (list, BSHP-03) | in | — | done |
| F-SHP-02 | Supplier shipping dashboard (tabs, missing tracking warning) | supplier | M4 | WF-051 | 05 §11, M4 CTO D4 (To prepare = Accepted / Processing orders without a shipment) | in | — | done |
| F-SHP-03 | Supplier shipment detail: manual tracking entry, events up to Delivered, carrier tracking links, documents, delay + new ETA (shipment created in Ready) | supplier | M4 | WF-052 | 05 §11, D-02, M4 CTO D2, D4 | in | — | done |
| F-ADM-16 | Order operations monitor (all orders, exceptions first, flags) | admin | M4 | WF-068 | 06 §9, M4 CTO D3 (approved exceptions and manual flags first; derived triggers B-84) | in | — | done |
| F-ADM-17 | Admin order detail + manual intervention controls | admin | M4 | WF-069 | 06 §9; BR-ORD-34, BR-SHP-11, BR-SHP-12 (approved D-31: B-85, B-86, B-87) | in | FF_ORDER_DOCUMENT_LOCKS, FF_SHIPMENT_REASSIGN, FF_MULTI_SHIPMENT | done; 12 Dec 2026: Unlock Documents (AORD-09), Reassign Shipment (AORD-12) and the shipment list for several shipments built behind their flags (e2e/admin/wf-069-098-d31-orders), ready for the flag switch; B-85 fix 12 Dec 2026: the unlock allows one supplier delete (SORD-13) or replace (SORD-14) on WF-050, a newer version needs no unlock |
| F-ADM-18 | Order lifecycle map (fixed statuses, automation rules, live counts) | admin | M4 | WF-091 | 08 §B | in | — | done |
| F-ADM-19 | Shipment monitoring & exceptions dashboard (delayed, missing tracking, awaiting confirmation) | admin | M4 | WF-070 | 06 §10, M4 CTO D3 | in | — (On-time Performance chart: FF_SUPPLIER_METRICS) | done; On-time Performance chart and the CRON-11 supplier metrics job (response rate, median response time, on-time; BR-ADM-08, B-23, D-31) built 12 Dec 2026: tests/api/cron-supplier-metrics.api.test.ts, tests/api/admin-shipments.api.test.ts, e2e/admin/wf-070-098-shipments.spec.ts @WF-070; flag ready to switch on |
| F-ADM-20 | Shipment exception detail (nudge, ops note, mark delivered with evidence (staff-only), hold order) | admin | M4 | WF-098 | 06 §10, 08 §H, M4 CTO D2; ADR-010 sign-off points 1 and 3; BR-ORD-33 (approved D-31, B-84) | in | FF_ORDER_EXCEPTION_RULES (Exception flag set / clear) | done; 12 Dec 2026: Set / Resolve Exception with a reason (ASHP-06/07) built behind FF_ORDER_EXCEPTION_RULES (tests/api/admin-shipments), ready for the flag switch (the B-84 derived signals are a separate item of that flag) |
| F-ADM-21 | Shipment incident records with EXC- IDs | admin | M4 | WF-098 | WF only (B-32, approved D-31) | in (D-31) | FF_SHIPMENT_INCIDENTS | done (D-31, flag on outside production); built 12 Dec 2026 behind the flag: type, severity, impact, evidence and the incident timeline (shipment_exception_events), Set Exception / Add Update / Resolve on WF-098 (tests/api/admin-shipments, e2e/admin/wf-069-098-d31-orders); ready for the flag switch |
| F-DEF-01 | Warehouse pick & pack dashboard | admin | M4 | WF-092 | D-05 | deferred | — | deferred (D-05) |
| F-DEF-02 | Carrier integration / shipping partners | admin | M4 | WF-093 | D-02 | deferred | — | deferred (D-02) |
| F-DEF-03 | AWB creation & label printing | admin | M4 | WF-094 | D-02 | deferred | — | deferred (D-02) |
| F-DEF-04 | Return / refund request | buyer | M4 | WF-096 | D-06 | deferred | — | deferred (D-06) |
| F-DEF-05 | Return / refund management | admin | M4 | WF-097 | D-06 | deferred | — | deferred (D-06) |
| F-FIN-01 | Buyer invoices & payment status | buyer | M5 | WF-028 | 04 §11, 09 Invoice/Payment | in | — | done |
| F-FIN-02 | Buyer payment-receipt upload for Finance reconciliation | buyer | M5 | WF-028 | WF only (B-19) | in (D-31) | FF_PAYMENT_RECEIPTS | done (D-31, flag on outside production); built 12 Dec 2026 (D-31 approved; FF_PAYMENT_RECEIPTS, ready to switch on): payment_receipt upload, INV-10 form and Download Receipt on WF-028 / WF-023; API-tested on and off (tests/api/finance-d31.api.test.ts), e2e/buyer/wf-026-028-d31-finance.spec.ts passed locally |
| F-FIN-03 | Supplier finance & settlements (tiles, order payments, settlement history/detail, invoices, explainer) | supplier | M5 | WF-053 | 05 §12 | in | — | done |
| F-FIN-04 | Supplier payment & settlement history (no payout request) | supplier | M5 | WF-054 | 05 §12, D-03 | in | — | done |
| F-FIN-05 | Clearance eligibility (confirmed + 3 days, no open dispute, not on hold): a query predicate read by the clearance queue, no job (M5 CTO D2; CRON-06 only with FF_AUTO_CLEAR, B-14) | platform | M5 | — | 08 §B, CLAUDE.md, M5 CTO D2 | in | — | done |
| F-FIN-06 | Platform-generated invoice PDFs | admin | M5 | WF-101 | WF only (B-19) | rejected (D-31) | FF_INVOICE_PDF | not in V1 (D-31: the approved default of B-19 rejects it; flag stays off); not built (flag off, B-19): invoices are uploaded PDFs or the order's PI / CI document (CTO D6) |
| F-NOT-01 | Notification center pages and preferences matrix (buyer, supplier) | shared | M5 | WF-055, WF-114, WF-029 | 03 §C/§D, 04 §13, 05 §13, 08 §L | in | — | done |
| F-ADM-22 | Admin dashboard (KPIs, attention queues, charts, clearance overview, activity, alerts) | admin | M5 | WF-058 | 06 §2 | in | — | done |
| F-ADM-23 | Finance dashboard (payment status, invoiced vs cleared, aging) | admin | M5 | WF-099 | 06 §11 | in | — | done |
| F-ADM-24 | Finance settlement operations (clearance queue, clear/hold, settlement batches, two-person approval, mark paid/failed/retry) | admin | M5 | WF-071 | 06 §11, 12 Rules | in | — | done |
| F-ADM-25 | Invoices list & filters | admin | M5 | WF-100 | 06 §11 | in | — | done |
| F-ADM-26 | Invoice detail / PDF viewer | admin | M5 | WF-101 | 06 §11 | in | — | done |
| F-ADM-27 | Settlement reconciliation screen (settlement records and approvals; matching is F-ADM-28) | admin | M5 | WF-102 | 06 §11 | in | — | done |
| F-ADM-28 | Bank-statement import, line matching, manual adjustments | admin | M5 | WF-102, WF-071, WF-053 | WF only (B-18) | in (D-31) | FF_BANK_RECONCILIATION | done (D-31, flag on outside production); built 12 Dec 2026 (D-31 approved; FF_BANK_RECONCILIATION, ready to switch on): ADJ- adjustments (STL-11/12), CSV import and manual matching (STL-13…16), STL-08 stored, SFIN-06 ledger; API-tested on and off; e2e wf-071-102-d31-finance and wf-053-d31-ledger passed locally |
| F-ADM-29 | FX display rates (USD/BDT) and off-platform payment methods list | admin | M5 | WF-103 | D-07 | in | — | done |
| F-ADM-30 | Finance exports (CSV/XLSX by date range) | admin | M5 | WF-071, WF-100 | 06 §11 | in | — | done |
| F-DEF-06 | Chargebacks / refunds / dispute ledger | admin | M5 | WF-104 | D-08 | deferred | — | deferred (D-08) |
| F-DSP-01 | Dispute intake (buyer and supplier) with evidence | buyer/supplier | M5 | WF-105 | 06 §12, 08 §J; B-104, B-105 (approved D-31, no flag) | in | — | done; 12 Dec 2026: the supplier window starts at Accepted (B-104) and a claim above the order total is 422 `exceeds_order_total` (B-105) (tests/api/disputes-party, order-dispute-links). D-31 (B-31): "Target first response: 48 hours." shown ungated |
| F-DSP-02 | Dispute list / case board (shared admin implementation) | admin | M5 | WF-072, WF-106 | 06 §12, D-13 | in | — | done |
| F-DSP-03 | Dispute detail & case actions (evidence, timeline, assign, request info, escalate) | admin | M5 | WF-073, WF-107 | 06 §12, D-13 | in | — | done. D-31 (B-31): priority (ADSP-14) and first-response target ungated; FF_DISPUTE_MEDIATION stays off |
| F-DSP-04 | Mediation / resolution workspace (3-way thread, internal notes, record decision) | admin | M5 | WF-108 | 06 §12 | in | — | done |
| F-DSP-05 | Private per-party mediation channels, shared proposals, party response deadline | admin | M5 | WF-108 | WF only (B-31) | rejected (D-31) | FF_DISPUTE_MEDIATION | not in V1 (D-31: the approved default of B-31 rejects it; flag stays off); partly built behind the flag (off): ADSP-13 proposals route (404 while off, tested); no per-party channels or deadline; the flag-on path has no test |
| F-DSP-06 | Resolution outcome + notifications (email + in-app) | admin | M5 | WF-109 | 06 §12, 08 §L | in | — | done |
| F-DSP-07 | Dispute auto-close job (Resolved + 7 days, no appeal) | platform | M5 | — | 06 §12 | in | — | done |
| F-DSP-08 | Buyer/supplier dispute view and response (evidence, thread) | buyer/supplier | M5 | WF-105, WF-026, WF-050 | 06 §12, 12 | in | — | done |
| F-ADM-31 | Audit logs (search, filters, JSON diff, entity timeline, export) | admin | M5 | WF-074 | 06 §13 | in | — | done |
| F-ADM-32 | System settings & localization (currencies, English only, formats, business rules view) | admin | M5 | WF-075 | 06 §14, D-04 | in | — | done |
| F-ADM-33 | Admin settings: roles & permission matrix, notification templates, marketplace, orders, verification, categories, security | admin | M5 | — (spec-only) | 06 §14 | in | — | done |
| F-SUPP-01 | Support agent dashboard | support | M5 | WF-077 | 07 Dashboard | in | — | done |
| F-SUPP-02 | Tickets list (saved views, SLA indicator, bulk assign/priority/merge/close) | support | M5 | WF-078 | 07 Ticket list | in | — | done |
| F-SUPP-03 | Ticket detail (reply/internal note, canned responses, related records, KB panel, escalate, merge, resolve) | support | M5 | WF-079 | 07 Ticket detail | in | — | done. D-31 (B-30): Unassign (TKT-17) back to the queue; CRON-07 reassign returns Assigned tickets to the queue |
| F-SUPP-04 | Ticket assignment / queue management (manual assignment, load view) | support | M5 | WF-080 | 07 | in | — | done |
| F-SUPP-05 | Automatic ticket routing (round-robin, skills, max load) | support | M5 | WF-080 | WF only (B-30) | rejected (D-31) | FF_TICKET_AUTO_ROUTING | not in V1 (D-31: the approved default of B-30 rejects it; flag stays off); not built (flag off, B-30): WF-080 shows the manual queue; SSET-04 refuses routing `auto` while the flag is off |
| F-SUPP-06 | SLA dashboard & escalation rules | support | M5 | WF-081 | D-10 | in (D-31) | FF_SLA_ESCALATION_RULES | done, D-10 flag on in staging |
| F-SUPP-07 | Knowledge base list / search | support | M5 | WF-082 | 03 §F, 07 | in | — | done |
| F-SUPP-08 | KB article editor & suggested replies | support | M5 | WF-083 | D-10 | in (D-31) | FF_KB_EDITOR | done, D-10 flag on in staging |
| F-SUPP-09 | Support settings & team management | support | M5 | WF-084 | D-10 | in (D-31) | FF_SUPPORT_SETTINGS | done, D-10 flag on in staging |
| F-SUPP-10 | Create ticket on behalf of a customer (`/support/tickets/new`) | support | M5 | — (spec-only) | 07 Create ticket | in | — | done |
| F-SUPP-11 | Customer lookup (`/support/search`) with quick-view drawer | support | M5 | — (spec-only) | 07 Customer lookup | in | — | done |
| F-SUPP-12 | Ticket SLA timers, at-risk/breach events, auto-close job | platform | M5 | WF-078, WF-079 | 07, D-25 J3 | in | — | done |
| F-MISC-01 | Extra CSV exports (comparison M3; buyer orders M4; supplier ledger, verification trail M5) | shared | M3 | WF-018, WF-025, WF-053, WF-088 | WF only (B-38) | in (D-31) | FF_EXTRA_EXPORTS | done (D-31, 12 Dec 2026: flag on outside production; the built exports SFIN-05, VCASE-14, ASUP-09, AUSR-07 are served; B-38 keeps the other wireframe-only exports out of V1); partly built behind the flag: SFIN-05, VCASE-14, ASUP-09 built and tested; the comparison (WF-018) and buyer orders (WF-025) CSVs are not built and show no button (B-38). Checked 12 Dec 2026: safe to switch FF_EXTRA_EXPORTS on |
| F-MISC-02 | Supplier marketplace announcements and revenue projection | supplier | M1 | WF-035 | WF only (B-38) | rejected (D-31) | FF_ANNOUNCEMENTS | not in V1 (D-31: the approved default of B-38 rejects it; flag stays off); not built (flag off, B-38) |

## Counts
| Milestone | in | proposed | deferred | Total |
|---|---|---|---|---|
| M0 | 43 | 1 | 0 | 44 |
| M1 | 27 | 11 | 0 | 38 |
| M2 | 20 | 9 | 0 | 29 |
| M3 | 16 | 4 | 0 | 20 |
| M4 | 24 | 2 | 5 | 31 |
| M5 | 33 | 8 | 1 | 42 |
| post-V1 (marketing, D-11) | 0 | 0 | 6 | 6 |
| **Total** | **163** | **35** | **12** | **210** |

Re-verify at each milestone start: `grep -cE '^\| F-[A-Z]+-[0-9]' docs/FEATURE_INVENTORY.md` (209 rows after the M3 scope added F-RFQ-08 and F-ADM-37 on 30 Nov 2026; 207 rows at M2; recounted 30 Nov 2026 at M2 start: the table said 202 while the file held 204, because M1 has 11 proposed features, not 9).

## Coverage notes
- All 132 WF-IDs appear in at least one row. The 6 deferred screens map to F-DEF-01…06.
- The D-10 screens are F-DISC-10, F-DISC-11, F-DISC-14, F-PROD-05, F-PROD-06, F-ADM-14, F-SUPP-06, F-SUPP-08 and F-SUPP-09. Their flags default on in staging.
- Marketing integrations F-MKT-02…07 are deferred by D-11. F-MKT-01 (PostHog) is in scope by D-12.
- **M2 CTO decisions (30 Nov 2026, `docs/reviews/M2/scope.md` "CTO decisions", cited as "CTO D<n> (M2 scope)"):**
  - D1: F-INQ-01 ships in M2 with INQ-01 on WF-001, 005, 006, 007, 008 and 009.
  - D2: RFQ and order-request entry points on M2 screens sit behind two **release switches** (ADR-007 §8), not business-rule flags, off in every environment until the target milestone ships and re-tests the M2 screens. `FF_RELEASE_M3_QUOTING`: header "Post RFQ", WF-001 RFQ band, WF-002 "Post RFQ in …", filtered-empty "Post RFQ" (WF-003/004), WF-006/007 "Request quote", WF-009 "Request Custom RFQ", WF-012 "Post RFQ" (targets F-RFQ-01…, M3). `FF_RELEASE_M4_ORDERS`: WF-004/006/007 "Request order" (D-01, target WF-020, M4). These buttons belong to the M3/M4 features; no M2 row is added and no button links to a 404.
  - D3: F-DISC-07 bar wording. D4: F-CONT-03 stays off (B-35). D5: F-BUY-01 team tab. D6: F-BUY-02 ticket channel `web`. D9: saves and recent views are audited (BR-GEN-23 proposed, B-65).
- **M3 scope (30 Nov 2026, `docs/reviews/M3/scope.md`):**
  - Added proposed **F-RFQ-08** (FF_RFQ_MESSAGES, B-71) and **F-ADM-37** (FF_TRADE_HOLD, B-70). M3 now has 20 features: 16 in, 4 proposed.
  - New flags that change existing M3 features without adding rows: F-RFQ-05 (FF_RFQ_FEED_RULES, B-72), F-INQ-04 saved replies (FF_SAVED_REPLIES, B-73), F-QT-01 / F-RFQ-04 reject reasons, revision fields, un-shortlist (FF_QUOTATION_REASON_CODES, B-74), F-ADM-15 Escalate (FF_TRADE_ESCALATION, B-75), F-QT-01 order ship-to on accept (FF_ACCEPT_SHIP_TO, B-69), trade notices (FF_NOTIFY_TRADE_EVENTS, B-68).
  - Release switch FF_RELEASE_M3_QUOTING flips on in M3 (entry points on F-SHELL-01/02, F-DISC-01…04, 06, 07, 09, 12); FF_RELEASE_M4_ORDERS stays off.
- **M4 CTO decisions (2 Dec 2026, `docs/reviews/M4/scope.md` "CTO decisions", cited as "M4 CTO D<n>"; synced in T4-01 with ADR-010 and the T4-02 / T4-03 contract):**
  - No feature row is added or removed. M4 keeps 31 features: 24 in, 2 proposed (F-ORD-17, F-ADM-21), 5 deferred (F-DEF-01…05). The nine proposed rules of the M4 scope (B-84…B-92) and BR-ORD-37 (B-93) refine existing rows behind their own flags.
  - D1 payment tracking record on accept (F-ORD-07, F-ORD-08, F-ORD-09); D2 actors (F-ORD-08, F-SHP-03, F-ADM-20); D3 ops exceptions (F-ADM-16, F-ADM-19); D4 shipment created in Ready (F-ORD-10, F-SHP-02, F-SHP-03); D5 buyer identity on order surfaces (F-ORD-09, F-ORD-10); D6 Draft per supplier as the cart (F-ORD-01…03); D7 Convert to order (F-ORD-13 on WF-045); D8 order timeline (F-ORD-07, F-ADM-17); D9 `/buyer/shipments` list (F-SHP-01, spec-only route); D10 API additions ORD-13 (F-ORD-14), BSHP-03 (F-SHP-01), AORD-13 (F-ADM-16/17), ORD-14 and AORD-12 proposed (F-ORD-17, F-ADM-17); D11 `FF_RELEASE_M4_ORDERS` flips on in M4, so the M2/M3 entry points of F-DISC-04/06/07, F-INQ-02, F-INQ-04, F-QT-01, F-QT-05, F-RFQ-04 and F-SHELL-01/02 appear; D12 effective deadlines (F-ORD-15, F-ORD-16).
  - T4-F3 adds SINQ-13 (assignable members) to F-INQ-03/04 (WF-044/045); no new feature.
- The "Buy Now / Add to Cart" labels on WF-004, 006, 007, 019 and 132 become "Request order / Send inquiry" (D-01). "Request Return / Refund" buttons (WF-026, WF-095, WF-105) are hidden (D-06). "Request Payout" (WF-053, WF-054) is removed (D-03). "Create AWB" (WF-050, WF-051) becomes "Create shipment" with manual tracking (D-02).
- **M5 scope (3 Dec 2026, `docs/reviews/M5/scope.md`):** added **F-SUP-09** (supplier profile and security settings, 03 §D, WF-055 security block; it had no row), so M5 has 42 features: 33 in, 8 proposed, 1 deferred (210 rows in total). F-FIN-05 stays `in` but is a query predicate, not a job (scope §9 D2; CRON-06 moves to proposed under FF_AUTO_CLEAR). New flags that change existing M5 features without adding rows: F-DSP-03 / F-SUPP-03 escalation routing (FF_ESCALATION_ROUTING, B-96), F-ADM-24 refund outcomes and settlement guards (FF_REFUND_OUTCOMES B-97, FF_SETTLEMENT_GUARDS B-99), F-FIN-01 / F-ADM-25 invoice status (FF_INVOICE_STATUS, B-98), F-ADM-32 / F-ADM-33 editable settings (FF_EDITABLE_PLATFORM_SETTINGS, B-101), F-DSP-08 party resume (FF_DISPUTE_PARTY_RESUME, B-31); F-ADM-22 / F-SUPP-01 metric definitions B-100 (implemented as proposed).
- **M5 plan coverage (3 Dec 2026, T5-01; CTO decisions D1–D16 accepted, task plan T5-00…T5-31 in `docs/TASK_TRACKER.md`):** no row added or removed; 42 M5 features (33 in, 8 proposed, 1 deferred). Feature → tasks (backend · frontend · QA):
  - F-FIN-01, F-FIN-03, F-FIN-04, F-ADM-23…27, F-ADM-29, F-ADM-30 → T5-09 · T5-15 · T5-20; F-FIN-05 → T5-08 (predicate), T5-09 (CRON-06 404); F-FIN-02, F-FIN-06, F-ADM-28 (proposed) → T5-02 / T5-09 (404 or hidden while off).
  - F-DSP-01…04, F-DSP-06, F-DSP-08 → T5-10 · T5-16 · T5-21; F-DSP-07 → T5-10 (CRON-08), T5-31 (staging cron); F-DSP-05 (proposed) → T5-03 / T5-10 (ADSP-13 404).
  - F-SUPP-01…04, F-SUPP-07, F-SUPP-10…12, F-SUP-08 → T5-11 · T5-17 · T5-22 (F-SUPP-12 also T5-31); F-SUPP-05 (proposed) → T5-11 (off); D-10 screens F-SUPP-06, F-SUPP-08, F-SUPP-09 → T5-11 · T5-17 · T5-22, staging flags on in T5-31.
  - F-NOT-01, F-SUP-09, F-ADM-22, F-ADM-31…33 → T5-12 · T5-18 · T5-23.
  - F-DEF-06 (WF-104, D-08) → no task, out of the M5 gate (T5-30).
  - Cross-cutting: entry points on M4 screens (F-ORD-07 WF-026, F-ORD-10 WF-050, F-ADM-17 WF-069) → T5-19; M5 release switch (D1) → T5-00, T5-19, T5-25; F-ADM-03 impersonation regression (D13) → T5-23, T5-24.

