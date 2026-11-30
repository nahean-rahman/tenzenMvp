# M0 QA report

Agent: qa · Date: 29 Nov 2026 · Branch: `m0-foundations` · Tested commit: `6e148b9` (all M0 suites), `d94a4b6` (smoke only; it changes `e2e/smoke.spec.ts` alone).

## Scope
- The 24 M0 screens: WF-056, 057, 076, 110–128, 131, 132.
- The M0 API surface for permission boundaries: HLTH-01, CFG-01, CAT-01, AUTH-*, ME-01/02, ONB-01, UPL-01..06, NTF-01..04.
- CTO additions after 1531f75: staff forgot-password round trip for both consoles, refusal of non-staff accounts on staff sign-in, and the code expiry on verify-email.

The gate ran in a **clean git worktree checked out at the tested commit**. A backend agent was working in the main tree at the same time with uncommitted server changes, so the evidence matches the commit exactly. The worktree shared the local Postgres cluster. Every run uses its own throwaway database (`scripts/with-db.mjs`).

## Commands and results (all run in this session)
| Command | Commit | Result |
|---|---|---|
| `pnpm lint` | 6e148b9 | exit 0 |
| `pnpm typecheck` | 6e148b9 | exit 0 |
| `pnpm test:unit` | 6e148b9 | 17 files, 183 passed, 0 failed |
| `pnpm test:api` | 6e148b9 | 13 files, 85 passed, 0 failed |
| `pnpm db:migrate:check` | 6e148b9 | exit 0: "migrations apply cleanly, no drift" |
| `E2E_GREP="$(node scripts/program.mjs tags M0)" pnpm e2e` | 6e148b9 | **457 passed, 0 failed, 23 skipped** (5 viewports: 375, 390, 768, 1280, 1440) |
| `pnpm e2e e2e/smoke.spec.ts` | 6e148b9 | 2 passed, 1 failed (QA-05) |
| `pnpm e2e e2e/smoke.spec.ts` | d94a4b6 | 15 passed, 0 failed |
| `node scripts/trace-check.mjs M0` | working tree after doc update | `TRACE M0: PASS (wireframe files=132, screens 24/24 done, APIs 30/30 done)` |

Earlier runs in this session:
- **Baseline e2e** (main working tree, before my commits): 380 passed, 2 failed. Both failures were the WF-132 journey at 768 and 1440: the test clicked Continue before the onboarding form had hydrated. The test is fixed in `4cdde1e` (it now waits for the hydration marker; no assertion changed).
- **e2e at 4cdde1e:** 437 passed, 0 failed.

The 23 skips are all intentional:
- Viewport-specific tests: desktop-only controls are skipped on mobile and vice versa.
- Run-once tests: they mutate shared seed data, so they run only in the 1280 project (NTF-04 mark-all, sign-out, maintenance toggle).

## Tests added or changed
| File | Tests | Tags |
|---|---|---|
| `tests/api/permission-boundaries.api.test.ts` (new) | 15 | API permission matrix (below) |
| `e2e/security/console-boundaries.spec.ts` (new) | 6 | @WF-056 @WF-057 @WF-076 @WF-115 @WF-120 |
| `e2e/shell/console-shell.spec.ts` (new) | 1 | @WF-110 @WF-115 |
| `e2e/shell/notifications-states.spec.ts` (new) | 3 | @WF-114 |
| `e2e/shell/maintenance-responsive.spec.ts` (new) | 1 | @WF-124 |
| `e2e/auth/staff-recovery.spec.ts` (new) | 4 | @WF-056 @WF-076 @WF-132 |
| `e2e/auth/sign-up.spec.ts` (fix) | wait for hydration | @WF-132 |
| `e2e/smoke.spec.ts` (fix) | HLTH-01 contract keys | @smoke |

New tests: 15 API + 15 e2e (75 e2e executions across 5 viewports). No test was deleted, skipped or loosened.

## Coverage (WF-ID → specs → result at 6e148b9)
Every M0 e2e test runs at all 5 viewports. It asserts no horizontal overflow, and runs axe (WCAG 2.1 A/AA, every rule, no exclusions) on the screen or its open overlay.

| WF-ID | Specs | States covered | Result |
|---|---|---|---|
| WF-056 | auth/staff, auth/staff-recovery, security/console-boundaries | validation, timeout notice, buyer refused (generic error, no cookie, ME-01 401, `staff.sign_in.refused` audit), forgot → reset → back to console, visitor redirect with `next` | pass |
| WF-057 | auth/staff, security/console-boundaries | enrol (QR, setup key, backup codes once), wrong code, reload keeps the challenge, backup code, trusted device, password-only session held at the 2FA step for every console page, API 403 | pass |
| WF-076 | auth/staff, auth/staff-recovery, security/console-boundaries | sign in + TOTP, no SSO, in-console 404, forgot → reset → back to `/support/sign-in`, agent denied buyer/supplier portals, switcher lists Support only | pass |
| WF-110 | shell/header, shell/portal-shell, shell/console-shell | visitor and signed-in header, scoped search, region menu, supplier portal sidebar (collapse persists), admin console groups per spec 03 §E, support console | pass |
| WF-111 | shell/mobile-nav, shell/portal-shell | bottom nav < 768, hamburger drawer from CAT-01, portal drawer | pass |
| WF-112 | shell/mega-menu | CAT-01 data matches the DB, subcategories, Esc, keyboard | pass |
| WF-113 | shell/search | `/` shortcut, focus trap, empty-query validation, scope, recent searches | pass |
| WF-114 | shell/notifications, shell/notifications-states | feed = NTF-01, badge = NTF-02, **empty**, **error with reference + Try Again**, **session expired**, mark-all (NTF-04), **open marks read (NTF-03)** | pass |
| WF-115 | shell/account-menu, shell/console-shell, security/console-boundaries | ME-01 workspaces, switch, sign out, guard redirect, permission denied for the wrong role (buyer and supplier on /admin and /support), staff switcher (D-13), impersonation absent | pass |
| WF-116 | shell/system-pages | columns, trust badges, D-18 placeholder, D-23 year | pass |
| WF-117 | design-system/feedback | toast queue ≤ 3, auto-dismiss, action, alerts | pass |
| WF-118 | design-system/overlays | safe focus, typed confirmation, focus trap | pass |
| WF-119 | design-system/overlays | intercept, keep, discard, save draft, clean form | pass |
| WF-120 | design-system/upload, security/console-boundaries | size/type rejection, progress, error + retry, keyboard; **UPL-01..06 end to end from the browser**, cross-account 404 | pass (see QA-03) |
| WF-121 | design-system/overlays | slide-in, focus trap, Esc, action | pass |
| WF-122 | shell/system-pages, shell/portal-shell, auth/staff | marketplace 404 (status 404), in-portal and in-console 404 | pass |
| WF-123 | shell/system-pages | 500 with digest reference, no stack trace (local only) | pass |
| WF-124 | shell/system-pages, shell/maintenance-responsive | on/off from CFG-01, banner, responsive at all widths | pass |
| WF-125 | design-system/tokens | tokens, CSS variables, self-hosted fonts | pass |
| WF-126 | design-system/components | disabled-with-reason, blur errors, combobox, date format, tabs | pass |
| WF-127 | design-system/tables | column toggle, sort, selection, card list < 768, empty | pass |
| WF-128 | design-system/skeletons | announced loading regions | pass |
| WF-131 | auth/sign-in | validation, generic error, `next` (and off-site `next` rejected), timeout/suspended/unverified, forgot/reset, used link expired | pass |
| WF-132 | auth/sign-up, auth/staff-recovery | sign-up → OTP (wrong code, cooldown) → onboarding (ONB-01) → /buyer, duplicate e-mail not revealed, supplier path, **code expiry from CFG-01** | pass |

## Permission-boundary matrix (server-side)
Sources: `tests/api/permission-boundaries.api.test.ts` (P), `tests/api/staff-2fa.api.test.ts` (S), `tests/api/notifications.api.test.ts` (N), `tests/api/uploads.api.test.ts` (U), `tests/api/me-onboarding.api.test.ts` (M), and `e2e/security/console-boundaries.spec.ts` (E).

| Caller → target | ME-01/02, ONB-01, UPL-01..06, NTF-01..04 | Staff endpoint (`auth: "staff"`) | `/admin/*` page | `/support/*` page | `/buyer`, `/supplier` page |
|---|---|---|---|---|---|
| No session | 401 UNAUTHENTICATED, nothing changed (P, E) | 401 (S) | redirect `/admin/sign-in?next=` (P, E) | redirect `/support/sign-in?next=` (P, E) | redirect `/auth/sign-in?next=` (S, existing account-menu spec) |
| Forged session cookie | 401 (P) | — | — | — | — |
| Buyer owner | own data only | 403 FORBIDDEN (P, S) | Permission Denied (P, E) | Permission Denied (P, E) | buyer ok; supplier → "Set Up a Supplier Account" (E) |
| Supplier owner / sales | own data only | 403 (P) | Permission Denied (P, existing spec) | Permission Denied (P, existing spec) | buyer denied (existing spec) |
| Staff, password only, not enrolled | 403 `two_factor_required` on every endpoint; no membership or upload created (P, E) | 403 `two_factor_required` (P, S) | redirect to `/admin/sign-in?step=two-factor&next=` (P, E) | redirect to `/support/sign-in?step=two-factor&next=` (P, E) | redirect to the 2FA step (P, E) |
| Staff, enrolled, code pending | 401, no session cookie (P) | 401 (P) | 2FA challenge (existing staff spec) | same | same |
| Each of the 7 staff roles, 2FA ok | own data only | allowed (S) | allowed (spec 12 `console.admin.access`) (P) | allowed (spec 12 `console.support.access`) (P) | denied: staff hold no company (P, E) |
| ME-02 to `admin`/`support` as buyer or supplier | 403 (P, M) | — | — | — | — |
| Another user's notification | 404 on mark-read; never listed or counted, whatever the `workspace` filter; read-all leaves it untouched (P, N) | | | | |
| Another company's upload (buyer, supplier, staff) | 404 on get, content, complete, delete; never listed; no `upload.accessed` audit row (P, U, E) | | | | |
| Upload client token for upload A used on upload B, or no token | refused; B cannot complete (P) | | | | |
| Impersonation (IMP-01..03, milestone M1) | no route file under `/api`; `GET/POST/DELETE /api/v1/admin/impersonation` → 404; ME-01 `impersonation: null` (P, E) | | | | |
| CSRF: mutating request from another origin | 403 `origin_mismatch` (S) | | | | |
| Staff idle > 30 min | 401 `session_idle_timeout`, session deleted (S) | | | | |

## Defects
None are blocking: every M0 screen meets the definition of done in CLAUDE.md and every server-side boundary holds.

| ID | WF-ID | Role | Severity | Summary |
|---|---|---|---|---|
| QA-01 | WF-056, WF-057 | staff | should-fix (non-blocking) | No session-timeout **modal**. Spec 06 §1 and F-AUTH-08 call for one. |
| QA-02 | WF-115, WF-076 | staff (support, finance, …) | should-fix (non-blocking) | Console guard and the D-13 switcher disagree on who can enter which console. |
| QA-03 | WF-120 | any | should-fix (non-blocking) | The FileUpload component has no API-backed `onUpload` adapter. |
| QA-04 | WF-132, WF-115 | staff | should-fix (process) | BR-ACC-05 is `proposed` but enforced without a feature flag. |
| QA-05 | — (HLTH-01) | public | should-fix (fixed in test; gate gap open) | `@smoke` was stale, and no gate runs it. |
| QA-06 | WF-114 | buyer | nit | "View All Notifications" leads to a 404 until M5. |
| QA-07 | WF-132 | buyer | nit | The onboarding Continue button does nothing before hydration. |

### QA-01: no session-timeout modal for staff
- **Steps:**
  1. Sign in as staff with 2FA.
  2. Stay idle for more than 30 minutes on `/admin`.
  3. Click anything.
- **Expected (spec 06 §1):** a session-timeout modal on the page ("You were signed out after 30 minutes of inactivity" → Sign in again, return to page).
- **Actual:**
  - The server correctly refuses the session (401 `session_idle_timeout`, tested in `tests/api/staff-2fa.api.test.ts`).
  - On the next navigation the layout redirects to `/admin/sign-in?next=…&reason=timeout`, which shows a notice banner: `apps/web/src/components/auth/staff-sign-in.tsx:189`, `apps/web/src/server/guards.ts:47-51`.
  - The open page never shows a modal. Client fetches get a 401: `apps/web/src/components/shell/client-api.ts:52`.
- **Severity:** should-fix. The security control works; only the UX differs from the spec.
- **Owner:** frontend-engineer.

### QA-02: console guard versus switcher
- **Steps:**
  1. Sign in a support-only agent with 2FA.
  2. Open `/admin`.
- **Actual:**
  - `decideAccess` allows it: `can(…, "console.admin.access")` holds for all 7 staff roles per `docs/ROLES_AND_PERMISSIONS.md:145-146`.
  - The "Admin dashboard" placeholder renders without a page-level `admin.dashboard.view` check (`apps/web/src/app/admin/(console)/page.tsx`).
  - The ME-01 switcher omits `admin` for support-only agents (`packages/shared/src/workspaces.ts:63-96`).
  - Likewise, finance, operations and other roles can open `/support`, but their switcher has no Support entry.
- **Expected:** a single rule.
  - Either the switcher lists every console the guard allows.
  - Or the guard follows the ME-01 contract.
  - Either way, `/admin` (dashboard) enforces `admin.dashboard.view`, which Support does not hold (spec 12 "Dashboard: V (support)").
- **Exposure:** no data is exposed in M0 (placeholders only). This must be settled before M1 admin pages ship.
- **Evidence:** `tests/api/permission-boundaries.api.test.ts` ("every staff role that passed 2FA may enter both console shells") asserts the current spec-12 behaviour.
- **Owner:** product-analyst to rule, then backend-engineer and frontend-engineer.

### QA-03: WF-120 has no real upload adapter
- **Actual:**
  - The only UI consumer of `FileUpload` and `AssetManager` is the style-guide demo, which uses `fakeUpload` (`apps/web/src/app/__styleguide/components/components-demo.tsx:565-583`).
  - The upload API itself works end to end from the browser: `e2e/security/console-boundaries.spec.ts` "UPL-01..06 from the browser".
  - The component-to-API integration (intent → PUT → complete, MIME-spoof error surfaced in the list) is not built yet.
- **Expected:** a shared `onUpload` adapter that calls UPL-01/02 and lands with the first M1 consumer (product images WF-040, verification documents WF-034), with an e2e test through the component.
- **Severity:** should-fix for M1. WF-120 is a component in M0.

### QA-04: BR-ACC-05 enforced while `proposed`
- **Where:** `apps/web/src/server/guards.ts:74` and `apps/web/src/server/services/onboarding.ts:40-41` enforce "staff hold no company membership".
- **Rule status:** BR-ACC-05 is `proposed` in `docs/BUSINESS_RULES.md:59` and has no flag. B-29 records "Enforced as proposed; no flag".
- **Conflict:** this contradicts CLAUDE.md ("Only rules with status approved may be enforced … default behind a named feature flag that is off").
- **Severity:** should-fix (process). It needs a founder ruling on B-29, or a flag.

### QA-05: stale smoke check, not in any gate
- **Problem:** `e2e/smoke.spec.ts` expected HLTH-01 keys `commit, env`. The route and `components.schemas.Health` use `status, db, time, version`. The spec failed at 6e148b9.
- **Gate gap:** `verify.sh` selects only `@WF-…` tags, so `@smoke` never ran.
- **Fixed:** the test (`d94a4b6`, exact key match, now 15/15).
- **Still open:** add `@smoke` to the e2e selection in `scripts/verify.config.sh` or `program.mjs tags` (devops-engineer lane; QA does not edit gate scripts).

### QA-06: notification-centre link is a 404 in M0
- "View All Notifications" points to `/buyer/notifications`, which renders the in-portal 404. The centre is F-NOT-01 (M5).
- **Fix options:** hide the link until M5, or point it at a placeholder.
- **Severity:** nit.

### QA-07: onboarding Continue is inert before hydration
- **Steps:**
  1. Arrive at `/onboarding/buyer` via the full page load that follows e-mail verification.
  2. Click Continue immediately.
- **Actual:** the click is lost. No validation appears and nothing happens.
- **Found by:** the WF-132 e2e race (test fixed in `4cdde1e`).
- **Users affected:** only those on slow devices or networks.
- **Severity:** nit (frontend).

## Notes for other lanes
- **Backend:** while the `20261129040000_feature_flag_names` migration was uncommitted, `tests/api/db/schema.api.test.ts` failed in the main tree. It passes at `aab20c1` and later (85/85 at 6e148b9).
- **API inventory:** UPL-07..09 were added in `967f1ff`. trace-check counts 30/30 M0 APIs done.

BLOCKING=0
