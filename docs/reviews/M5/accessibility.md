# M5 accessibility review (WCAG 2.1 AA) — money, trust, support

Reviewer: `accessibility` subagent, 4 Dec 2026, at 24af895. Existing M5 axe specs at 375/1280: 221 passed, 0 failed. Throwaway probe: axe on 37 routes + styleguide (0 violations), reflow at 320, touch targets, Tab walks, 8 dialogs (focus in, trap, Esc, return), post-action focus, reduced motion; token contrast computed. Earlier fixes 6af6c55 / label-in-name confirmed.

## Findings
1. **BLOCKING** (2.4.3) — Focus drops to `<body>` after actions that remove their trigger: ticket Resolve, settlement Approve, Clear Payment, queue Assign (`packages/ui/src/lib/use-return-focus.ts:34`, screens without fallback).
2. **BLOCKING** (1.4.10) — `/admin/finance/settlements` overflows 21 px at 320 px (`SettlementApprovalChip` nowrap, `finance-status.tsx:217-239`, `badge.tsx:36`).
3. Non-blocking (4.1.2) — Ticket composer "Message type" radiogroup lacks roving tabindex / arrow keys.
4. Non-blocking — Focus not moved to first invalid field (ticket Resolve dialog, dispute intake).
5. Non-blocking (2.4.6) — Queue "Assign" buttons share one name; error not linked to the select.
6. Non-blocking — Some mobile targets < 44 px (QueueBoard, KbArticleCard, TextLink, checkboxes).
7. Non-blocking — Truncated file names in EvidenceGallery / CaseThread.

Passing: dialogs/drawers, live regions, status never colour-only, charts with data tables, table scopes, contrast, reduced motion, focus visibility.

BLOCKING=2

## Fixes (T5-28) — accessibility re-check

Re-checked 4 Dec 2026 at 7d256c2 (same run as the UX re-check; axe WCAG 2.1 AA clean on the affected routes at all four widths).

| Finding | Status |
|---|---|
| A11Y-1 (BLOCKING) focus to body | fixed in dfb091a, ff5cdff — Clear → clearance heading; Approve → Mark Paid in the same row; queue Assign → next row's Assign; Resolve → page h1; asserted in specs |
| A11Y-2 (BLOCKING) settlements overflow at 320 px | fixed in dfb091a — chip wraps, overflow 0 at 320 on settlements, clearance, invoices; reflow check in WF-071/102 |
| A11Y-3, A11Y-4, A11Y-5, A11Y-7 | fixed (dfb091a, b834043, 0389a5e) |
| A11Y-6 targets < 44 px | open, non-blocking (KNOWN_ISSUES) |

New (advisory): focus sits on body for < 100 ms before the h1 fallback after Resolve (50 ms poll in `use-return-focus.ts`); ends on h1, spec passes.

BLOCKING=0
