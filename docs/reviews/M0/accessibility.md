# M0 accessibility review — WCAG 2.1 AA

## Round 2 (at `d49169b`, footer re-checked at `4d2826b`) — summary
Axe: 0 violations across the M0 suite (589 passed, 31 skipped, 5 failed — all 5 a stale test string "Read the Seller Guide", fixed by the CTO afterwards). Control-border contrast recomputed from generated tokens: ink-subtle 4.08 on surface-raised, 3.81 on surface; hover 7.18/6.70; invalid 4.55/4.24; checked 14.28/13.32. Round-1 status: A11Y-01 (blocking) **fixed**; A11Y-02..07, 09..15 **fixed**; A11Y-08 partial → completed by CTO (portal logo + account trigger min-w-11, footer links min-w-11). New: A11Y-R2-01 search-overlay tests tagged `@WF-110` so the M0 gate covers the overlay after D-27 (fixed by CTO); A11Y-R2-02 targets (fixed by CTO); A11Y-R2-03 multiple role=alert on empty submit (nit, open); A11Y-R2-04 footer link text vs destination (fixed by CTO: "Help Center", "Refund & Dispute Policy"); A11Y-R2-05 footer link widths (fixed by CTO). New screens `/help`, `/legal/*`, ErrorSummary, supplier portal: 0 axe violations, correct landmarks/headings/focus.

## Round 1 (at `6808e36`)

Scope: `m0-foundations` at `6808e36`. Saved by the CTO from the accessibility agent's report (agent is read-only).

## Method
Code inspection (landmarks, headings, labels/aria, live regions, focus trap/return, keyboard, autocomplete, OTP, QR alternative) of `packages/ui/src/components/*`, `apps/web/src/components/{shell,auth}/*`; contrast recomputed from tokens; axe WCAG 2.1 A/AA e2e suite at 5 viewports; throwaway keyboard walkthrough scripts (scratchpad) covering skip link, mega menu, `/` shortcut, reduced motion, sign-in/up errors, full staff enrolment + 2FA + idle modal by keyboard, focus return, 375px targets, 320px reflow.

## Results
- Canonical command hit a port clash (another reviewer's server on 3100); same M0 grep against an own server on 3200: **476 passed, 64 skipped, 0 failed**; local-DB-only specs re-run separately: **51 passed, 4 skipped (intentional), 0 failed**. **0 axe violations.**
- 320px reflow: no overflow on `/`, `/auth/sign-in`, `/auth/sign-up`, `/auth/verify-email`, `/admin/sign-in`. Reduced motion: no animations.

## Findings
| ID | Severity | SC | Screen | file:line | Issue | Fix | Status |
|---|---|---|---|---|---|---|---|
| A11Y-01 | **blocking** | 1.4.11 | all forms | `packages/ui/src/components/choice.tsx:37,118,159`; `ui-classes.ts:12-13` | Control borders `#d4d6da` on white = 1.46:1 (required Terms / backup-codes checkboxes may be invisible). | ≥3:1 border (`ink-subtle` 4.08:1); contrast table row. | open |
| A11Y-02 | should-fix | 3.3.1/3.3.3 | WF-057 | `staff-sign-in.tsx:394-398` | Wrong enrolment code shown as "sign-in expired". | Handle `INVALID_CODE` first. | open |
| A11Y-03 | should-fix | 3.3.1/1.3.1/4.1.2 | WF-132 | `sign-up-form.tsx:169-173,291-317` | Terms checkbox error not associated; focus not moved. | Checkbox `invalid`/`error` props; focus first invalid. | open |
| A11Y-04 | should-fix | 4.1.3/2.4.3 | WF-131/132/056/057 | `password-reset.tsx:60-74,171-188`; `verify-email-form.tsx:188`; `staff-sign-in.tsx:74-79`; `two-factor-challenge.tsx:173` | Success states unreliably announced; focus lost to body. | Focus new heading or persistent status region. | open |
| A11Y-05 | should-fix | 2.1.4 | WF-113 | `search.tsx:59-73`; `sidebar.tsx:228-240` | `/` single-key shortcut cannot be turned off. | Modifier shortcut or preference. | open |
| A11Y-06 | should-fix | 2.4.7 | WF-110 | `search.tsx:301-333` | Scope select/input `outline-none`; focus-within ring doesn't show which part has focus. | Per-control focus-visible ring. | open |
| A11Y-07 | should-fix | 2.2.1 | WF-117 | `feedback.tsx:96-107`; `toast-store.ts:29,66` | Action/error toasts auto-dismiss after 5 s. | `duration: 0` for action/error toasts. | open |
| A11Y-08 | should-fix | spec 10 (44×44 mobile) | WF-131/132/056/110/126 | `fields.tsx:22`; `marketplace-header.tsx:42-48`; `auth-layout.tsx:24-30`; `navigation.tsx`; `badge.tsx:~115` | Targets < 44px at 375 (password toggle 36, logo 32h, breadcrumbs 24, chip remove 32). | `max-md:size-11` / `min-h-11`. | open |
| A11Y-09 | nit | 2.2.1/4.1.2 | idle modal | `staff-idle-timeout.tsx:166-199` | Time left not in description; initial focus on ✕. | Static countdown sentence; focus Stay Signed In. | open |
| A11Y-10 | nit | 2.4.6/1.3.1 | permission denied | `states.tsx:117-147`; `shells.tsx:208` | No h1. | `headingLevel` prop. | open |
| A11Y-11 | nit | 1.3.1 | Stepper | `stepper.tsx:24` | `<nav>` without links. | div/section. | open |
| A11Y-12 | nit | 4.1.3 | WF-114 | `notifications.tsx:215` | Live region created with its text. | Persistent region / LoadingRegion. | open |
| A11Y-13 | nit | 4.1.3 | WF-117 | `feedback.tsx:80-111` | Nested live regions. | Single mechanism. | open |
| A11Y-14 | nit | 4.1.2 | sidebar | `sidebar.tsx:125-126` | aria-expanded + changing label. | One or the other. | open |
| A11Y-15 | nit | 3.3.2 | Country combobox | `combobox.tsx:113` | Opens on focus. | Open on typing/ArrowDown. | open |

## Positives
One `main`, `lang`, unique titles, one h1, skip link; token focus ring visible everywhere incl. forced colors; text contrast pairs pass (ink-muted 7.18, orange-ink 7.53, ink on orange 4.63); FormField errors associated and focused; autocomplete tokens; OTP inputs and backup-code alternative; QR `role=img` + manual key; backup-codes heading focus and explained disabled Continue; idle modal meets 2.2.1 (120 s warning, one-action extend, alertdialog, trap, return, explanatory sign-in message); overlays trap/Esc/return; menu triggers named per 2.5.3; DataTable semantics; FileUpload progress; reduced motion; 320–1440 reflow.

Round 1: BLOCKING=1 (A11Y-01, fixed in round 2).

BLOCKING=0
