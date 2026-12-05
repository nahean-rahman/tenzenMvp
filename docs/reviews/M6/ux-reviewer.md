# M6 UX review: hardening and staging

Reviewer: `ux-reviewer` subagent, 5 Dec 2026, branch `m6-hardening-staging` at `738ac60` vs `develop`. Read-only.

**Method:** a line-by-line review of the 15 UI commits, checked against:
- the wireframes: WF-074, WF-072/073, WF-020, WF-069
- spec 10: states, 375–1440 px
- the tokens and the Button and DS recipes
- the e2e specs that cover each change

## Scope checked
| Area | Commit(s) | Result |
|---|---|---|
| T6-00: M5 entry points always shown | b82534e | Matches. No dead-end links. Dashboard links are still checked with `can(...)`. WF-069 linked disputes and tickets are filtered on the server. WF-075 stays behind `FF_SUPPORT_SETTINGS` (D-10). |
| T6-09: shared `deferFocus` guard | 775a624 | Matches. |
| T6-09: WF-074 audit filters (UX-7) | 4cd76fc | Mostly fixed. Gaps: UX-M6-2, -3, -4. |
| T6-09: Support breadcrumbs on admin disputes (UX-10) | 5110d04 | Fixed. Naming nit: UX-M6-5. |
| T6-09: Search / Assign button styles (UX-11) | 095eccb | Fixed. |
| T6-09: sidebar scroll fade (UX-13) | 42dd344 | Fixed. Nit: UX-M6-6. |
| T6-09: 44 px tap targets below 768 px (A11Y-6) | c052646 | Matches. Nit: UX-M6-7. |
| T6-10: WF-020 checkout button wrapping | 84192bb | Overflow fixed. The wrapped label has no vertical padding (UX-M6-1). |
| T6-10: search query weight | 0ae4afe | Matches; 600 is the `body-strong` token weight. |
| T6-10: root-relative images | 4358a1f | Matches. srcset renditions still apply. |

## Findings
| ID | Severity | WF-ID | File | Issue | Fix |
|---|---|---|---|---|---|
| UX-M6-1 | SHOULD-FIX | WF-020 | `cart-step.tsx:293`, `packages/ui/src/components/button.tsx` | The wrapped "Checkout <supplier>" label touches the button border, because Button sizes have no vertical padding. | Add a Button `wrap` option. |
| UX-M6-2 | SHOULD-FIX | WF-074 | `audit-screen.tsx` ActorPicker | Choosing a person drops focus to `<body>`. | `deferFocus` to "Change Actor", plus a status message. |
| UX-M6-3 | NIT | WF-074 | same | The "Type at least 2 characters" hint is not announced. | Show it as a field error. |
| UX-M6-4 | NIT (carried) | WF-074 | same; KNOWN_ISSUES | The wireframe's role filter and action-kind filter are missing (AUD-01 has no such parameter). | Keep in KNOWN_ISSUES; post-V1 contract change. |
| UX-M6-5 | NIT | WF-072/073 | `admin-list-screen.tsx`, `admin-detail-screen.tsx` | The breadcrumb and heading use different names for the dispute list. | Use one name. |
| UX-M6-6 | NIT | WF-110 | `sidebar.tsx` `useMoreBelow` | It observes only the first nav group. | Observe one inner wrapper. |
| UX-M6-7 | NIT | WF-079/080 | `ui-classes.ts` `tapTarget`, `kb-article-card.tsx` | The hit area is off-centre on wrapping titles. | `max-md:block`. |

**Five states on the J1–J4 screens (checked in code):**
- App-level `error.tsx`, `global-error.tsx` and `not-found.tsx` exist.
- Screens have skeleton, LoadFailure/retry and empty states.
- Page guards handle permission-denied, and toasts handle success.
- The T6-16 journey runs passed at 375/768/1280.
- Recommended: one screenshot sweep in the staging verification.

UX: BLOCKING=0 SHOULD_FIX=2 NIT=5

## Fixes (T6-22)
| ID | State | Evidence |
|---|---|---|
| UX-M6-1 | Fixed | `1915d9f`: Button `wrap` option, used on the checkout supplier button. |
| UX-M6-2 / UX-M6-3 | Fixed | `5d9c9a4`: focus goes to Change Actor; results are announced in a status message; the length error is shown in the field. Spec asserts focus and runs axe. |
| UX-M6-4 | Open (post-V1, KNOWN_ISSUES) | — |
| UX-M6-5 | Fixed | `6ca03ab` |
| UX-M6-6 | Fixed | `9510b36` |
| UX-M6-7 | Fixed | `94d8566` |

After fixes: UX: BLOCKING=0 SHOULD_FIX=0 NIT=1 (UX-M6-4 carried)
