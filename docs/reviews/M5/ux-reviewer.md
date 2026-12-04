# M5 UX review — money, trust, support

Reviewer: `ux-reviewer` subagent, 4 Dec 2026, at 24af895. 241 screenshots at 375/768/1280/1440 (worktree build, seeded DB) across buyer, supplier, super_admin, support, disputes, operations; wireframes compared against scope §9 / DECISIONS rulings. No horizontal overflow at 375/768/1280; permission-denied, error and empty states render correctly; rulings (D-03, B-17, B-18, B-19, B-98, BR-TKT-14 etc.) correctly applied.

## Findings
1. **BLOCKING** — `/admin/disputes/:id` (WF-073/107–109) has no right rail at 1280; Case Actions ~2,400 px down (`disputes/admin-detail-screen.tsx:200` `@5xl`).
2. **BLOCKING** — Work queues show mobile cards at 1280: clearance queue + settlements (WF-071), invoices (WF-100), tickets (WF-078), SLA breaches (WF-081) — `tableFrom="5xl"`; same in M4 order lists.
3. Non-blocking — Orange budget exceeded (row actions, Apply Filters).
4. Non-blocking — Seed: supplier finance "bank account not on file" while settlements show •••• last 4.
5. Non-blocking — Record IDs wrap mid-ID in tables.
6. Non-blocking — Weak h1 on settlement / invoice detail (badge inside h1).
7. Non-blocking — Audit: no direct actor filter, free-text action/entity type, raw UUIDs.
8. Non-blocking — System settings shows internal B-/D-/API_REFERENCE references; purpose label capitals; Save placement; no error branch for currencies card.
9. Non-blocking — SLA targets "1 day" vs "24 hours"; due times in UTC.
10. Non-blocking — Support "Dispute cases" drops agent into Admin shell.
11. Non-blocking — Inconsistent Search/Reassign button styles; non-verb-first labels.
12. Non-blocking — Copy/content gaps (mobile invoice Issued date, Due row while flag off, FX rate display, mediation link on its own tab, dispute upload zones, dashboard activity noise, native date inputs, support settings links).
13. Non-blocking — Admin sidebar needs a scroll hint at 1280×900.

BLOCKING=2

## Fixes (T5-28) — UX re-check

Re-checked 4 Dec 2026 at 7d256c2 (worktree build; specs console-wide, wf-071-099-finance, wf-072-073-106-109-disputes, wf-077-078-080, wf-079: 136 passed, 0 failed; throwaway probe at 375/768/1280/1440, screenshots in /tmp/m5-recheck/).

| Finding | Status |
|---|---|
| UX-1 (BLOCKING) dispute rail at 1280 | fixed in bd6151c — Case Actions at top right at 1280 and 1440 |
| UX-2 (BLOCKING) queues as cards at 1280 | fixed in bd6151c, 0389a5e — real tables at 1280/1440, no sideways scroll, page overflow 0 at all widths; console-wide spec checks ~1150/1280/1440 |
| UX-3, UX-5, UX-12 | fixed in bd6151c |
| UX-4 | fixed in 0101572 |
| UX-6, UX-8, UX-9 | fixed in b834043 |
| UX-7, UX-10, UX-11, UX-13 | open, non-blocking — backlog (KNOWN_ISSUES) |

BLOCKING=0
