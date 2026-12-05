# M6 accessibility review (WCAG 2.1 AA): hardening and release

Reviewer: `accessibility` subagent, 5 Dec 2026, `m6-hardening-staging` at `738ac60`. Read-only code review.

**Runtime evidence used:**
- Lighthouse on staging: a11y 100 on home, search, product and buyer dashboard. Run 47415454599, and later run 47434731424.
- The e2e axe gate (`expectNoAxeViolations`, `checkPage`) runs every wcag2a/2aa/21a/21aa rule with no exclusions.

## M6 changes reviewed
| Change | Result |
|---|---|
| `deferFocus` / `focusFirstInvalid` (775a624) | Pass. Focus moves only if it has not been moved. |
| Sidebar scroll hint (42dd344) | Pass. `aria-hidden`, `pointer-events-none`, and focused links are kept clear. |
| `tapTarget` 44 px (c052646) | Pass. Closes M5 A11Y-6. |
| WF-074 audit filters (4cd76fc) | Partial: A11Y-M6-01, -02. |
| WF-020 checkout wrapping (84192bb) | Pass. Reflow at 375 (1.4.10). |
| Search subline weight (0ae4afe) | Pass. |
| Support breadcrumbs (5110d04) | Pass. |
| Button renames (095eccb) | Pass. Labels still contain the visible text (2.5.3). |
| M5 entry points unconditional (b82534e) | Pass. |

## Release-level checks
- **Axe coverage:** every screen route is visited by an axe-running spec except `/admin/settings/marketplace` and `/admin/settings/security` (A11Y-M6-05).
- **Forms:** autocomplete tokens are present. Hints and errors are linked with `aria-describedby`. Errors use `role="alert"`.
- **Checkout:** a 409 conflict moves focus to the banner, and step changes move focus to the step heading. The review step did not focus the first invalid field (A11Y-M6-04).
- **Contrast:** orange text uses `brand-orange-ink` (about 7.6:1). Control borders are guarded by `control-contrast.test.ts`.
- **Reduced motion:** the global rule covers every transition.

## Findings
| ID | Severity | WCAG SC | File | Issue | Fix |
|---|---|---|---|---|---|
| A11Y-M6-01 | SHOULD-FIX | 2.4.3 | `audit-screen.tsx` ActorPicker | Choosing a result drops focus to `<body>`. | `deferFocus` to Change Actor. |
| A11Y-M6-02 | SHOULD-FIX | 4.1.3 | same | Results and the length hint are not announced. | Status message; field error. |
| A11Y-M6-03 | NIT | coverage | `wf-074-audit.spec.ts:94` | No axe scan after an actor is chosen, or with a Select open. | Add scans. |
| A11Y-M6-04 | NIT | 3.3.1 best practice | `review-step.tsx:106-111` | Focus stays on Continue when the step has errors. | `focusFirstInvalid`. |
| A11Y-M6-05 | NIT | coverage | settings marketplace/security pages | No axe scan. | Add them to the WF-075 axe loop. |
| A11Y-M6-06 | NIT | 1.4.3 edge | `sidebar.tsx` | The fade overlaps the last partly visible label. | Keep the fade inside the padding. |
| A11Y-M6-07 | NIT | 2.4.3 advisory | `use-return-focus.ts` | Up to 400 ms on `<body>` before the h1 fallback. | Optional. |

A11Y: BLOCKING=0 SHOULD_FIX=2 NIT=5

## Fixes (T6-22)
| ID | State | Evidence |
|---|---|---|
| A11Y-M6-01, -02, -03 | Fixed | `5d9c9a4` |
| A11Y-M6-04 | Fixed | `e9c8632` |
| A11Y-M6-05 | Fixed | `de85578` |
| A11Y-M6-06 | Fixed | `9510b36` |
| A11Y-M6-07 | Open (advisory, KNOWN_ISSUES) | — |

After fixes: A11Y: BLOCKING=0 SHOULD_FIX=0 NIT=1
