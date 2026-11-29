# 10 — UX States, Responsive Rules & Accessibility

## 1. Required states for every important screen
| State | When | Pattern |
|---|---|---|
| Default | Data loaded | — |
| Loading | < 1s fetch | Inline spinner on the triggering control, no layout shift |
| Skeleton | > 1s or first load | Grey blocks matching the final layout (cards, table rows, KPI tiles) |
| Empty | No data yet | Illustration-free icon + 1-line explanation + **one** next-step CTA |
| Filtered empty | Filters return 0 | "No results for these filters" + Clear filters + alternative (Post RFQ) |
| Error | Request failed | Plain message, never blames the user, + Retry + support link with error ref |
| Validation | Form input invalid | Field-level error on blur, error summary at the top on submit |
| Success | Action done | Toast for minor actions; success screen for milestones (RFQ submitted, registration) |
| Permission denied | Missing role | "You don't have access to X. Ask your account owner/admin." + safe exit |
| Confirmation | Destructive/irreversible | Dialog naming the object + consequence; danger button with the verb |
| Unsaved changes | Leaving a dirty form | Sticky bar + leave-page dialog: "Discard changes?" |
| Offline | Network lost | Top banner "You're offline. Changes will retry." |

### Copy patterns
- Empty: "No quotations yet. Suppliers usually respond within 24 hours."
- Error: "We couldn't load your orders. Try again, or contact support (ref ERR-7F21)."
- Confirm: title "Reject quotation QT-1042?", body "Ananta Apparels will be notified. This can't be undone.", buttons [Cancel] [Reject quotation].
- Success toast: "Quotation sent to Hamburg Home GmbH." [View]

## 2. Responsive rules

| Element | Desktop ≥1200 | Tablet 768–1199 | Mobile <768 |
|---|---|---|---|
| Portal sidebar | Expanded 256 | Collapsed 72 (icons + tooltips) | Drawer from hamburger |
| Buyer nav | Top bar | Top bar | **Bottom nav** (5 items) |
| Filters | Left panel, expanded | Collapsible panel / drawer | Bottom sheet + sticky Apply |
| Data tables | Full columns, dense | Hide low-priority columns, row expand | **Card list** (title, status, 3 key fields, actions menu) |
| KPI tiles | 4–6 per row | 2–3 per row | 2 per row or horizontal scroll |
| Detail pages | Main + right rail | Rail moves below main | Single column, rail as accordions |
| Primary action | In header | In header | **Sticky bottom bar** |
| Forms | 2-column grids | 2 columns | 1 column, full-width inputs, native pickers |
| Gallery | Thumbs + zoom | Thumbs | Swipe + dots |
| Timelines | Vertical with side meta | Vertical | Vertical, compact, meta under the title |
| Modals | Centered | Centered | Full-screen sheet |
| Compare quotes | Side-by-side 4 | Side-by-side 2 + scroll in the table | Swipe cards |

Rules: no horizontal page overflow at 375px; touch targets ≥ 44×44; inputs ≥ 16px font on mobile (prevents iOS zoom); tables never scroll the page, only themselves.

### Table → card transformation (mobile)
```
┌─────────────────────────────┐
│ ORD-24018        [In Transit]│
│ 12,000 pcs Jute Tote Bags    │
│ Rupsha Jute Mills · $25,200  │
│ ETA 12 Dec 2026     [⋯]      │
└─────────────────────────────┘
```

## 3. Accessibility (WCAG 2.1 AA target)
- Contrast per 02 (§1 rules). Never use color alone: badges have text, deltas have arrows.
- Full keyboard access; logical tab order; visible orange focus ring on every interactive element.
- Skip-to-content link; landmark regions (`header`, `nav`, `main`, `aside`, `footer`).
- Modals/drawers trap focus and restore it on close; `Esc` closes.
- Form inputs have `<label>`, errors are linked with `aria-describedby`, and the error summary gets focus on submit.
- Tables use `<th scope>`, sortable headers announce their sort state.
- Live regions for toasts and async status ("3 new quotations").
- Images have alt text; decorative icons are `aria-hidden`.
- Respect `prefers-reduced-motion`.
- Language attribute set; ready for RTL is not required (English only at launch).

## 4. Performance budgets
- Marketplace LCP < 2.5s on 4G; product images responsive (`srcset`, WebP/AVIF), lazy below the fold.
- Portal route JS < 200KB gzipped per route.
- Search response < 300ms p95.
- Skeleton shown within 100ms of navigation.

## 5. Unsaved-changes & concurrency
- Autosave drafts (RFQ, product, quotation) every 10s + on blur; show "Saved · 10:42".
- Optimistic UI for low-risk actions (save, mark read) with rollback on error.
- Version check on edits; on conflict: "This order was updated by Operations at 10:41. Reload to see changes."
