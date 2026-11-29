# M0 UX review — ux-reviewer

Round 1 at `d36d077`: BLOCKING=1 (WF-132 "Buy Now" copy vs D-01) + 5 should-fix + nits. Round 2 at `8928196` (app built and run on port 3400 against a seeded throwaway DB; Playwright screenshots at 375 and 1440 signed out, as buyer, supplier, and staff Super Admin / Verification / Moderator / Finance / Support Agent with real TOTP enrolment; real sign-up with wrong code). Saved by the CTO from the read-only ux-reviewer agent. No horizontal overflow on any route checked.

## Round-1 items — status in round 2
| Item | Status |
|---|---|
| WF-132 "Buy Now" (blocking) | fixed |
| 404ing recovery/consent links (`/help`, `/legal/*`, Contact Support, Browse Products) | fixed (`/help`, `/legal/terms|privacy|refund-dispute` 200 with "DRAFT – not legal advice"; unknown doc 404) |
| Error summary on submit | fixed (sign-in, sign-up, staff sign-in, forgot; focus to field incl. Terms checkbox) |
| Sidebar on console-level denial; admin nav not role-filtered | fixed (spec 12 filtering verified for Finance, Verification, Support Agent) |
| Milestone codes in placeholders | fixed ("coming soon" + one verb-first CTA) |
| Verify step conflicting messages | fixed (code kept and selected; banner only) |
| Nits: ERR-xxxxxx reference, "RFQ" heading, auto-height confirm sheet at 375, "Verify your email" heading, category strip cue, minimal denied top bar | fixed |
| Nit: trust text / partner logos / social links (WF-116) | open (non-blocking; content pending B-03) |
| Nit: Notification Settings link (WF-114) | deferred to M2 (settings page) |
| Nit: OTP 5 vs 15 min | founder decision (issue #4) |
| Search shortcut toggle (A11Y-05) | works ("/" toggle in overlay and account menu; Ctrl/Cmd+K always) |

## Round-2 findings
| ID | WF-ID | Severity | Issue | Resolution |
|---|---|---|---|---|
| N1 | WF-115/110 | should-fix | Workspace switcher sends staff to a console home they are denied (Support Agent → `/admin`; Finance → `/support`) | Deferred to M1 task: role-specific workspace home = first nav item the role can see (admin section pages land in M1) |
| N2 | WF-116 | nit | Footer links 404: `/sell`, `/how-it-works#verification`, `/trade-assurance` have no WF owner; others belong to M2/M3 | Fixed by CTO: Sell → `/auth/sign-up?type=supplier`, Verification → `/help`, Trade assurance → `/legal/refund-dispute`; M2/M3 links re-checked at M2 |

BLOCKING=0
