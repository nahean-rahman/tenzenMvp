# 02 — Design System

One system shared by the Marketplace, Buyer, Supplier, Admin and Support apps. Every value below is a token, so never hard-code colors or sizes.

## 1. Color

### Brand palette (fixed)
| Token | Hex | Role |
|---|---|---|
| `brand.orange` | **#EE6C29** | Primary CTAs, active controls, key highlights, progress |
| `brand.charcoal` | **#282B2B** | Headings, primary text, navigation, dark sections |
| `brand.blue` | **#7AA6B3** | Secondary actions, info, trust indicators, filters, subtle badges |

### Scales
| Step | Orange | Blue | Neutral |
|---|---|---|---|
| 50 | #FDF0E9 | #F1F6F8 | #F8F9F9 |
| 100 | #FBDCCB | #E0ECEF | #F1F3F3 |
| 200 | #F7B996 | #C3D8DF | #E3E6E6 |
| 300 | #F39662 | #A4C3CC | #CDD2D2 |
| 400 | #F0803F | #8FB4C0 | #A3AAAA |
| 500 | **#EE6C29** | **#7AA6B3** | #7A8282 |
| 600 | #D65A1A | #5F8C9A | #5C6363 |
| 700 | #B04A15 | #4A6F7A | #444A4A |
| 800 | #8A3A11 | #375359 | #343838 |
| 900 | #64290C | #24373B | **#282B2B** |

### Semantic
| Token | Base | Background | Text on bg |
|---|---|---|---|
| `success` | #1F9D55 | #E8F6EE | #166B3B |
| `warning` | #D98E04 | #FDF4E1 | #8A5A00 |
| `error` | #D93A3A | #FCEBEB | #A12424 |
| `info` | blue-600 #5F8C9A | blue-50 | blue-800 |

### Surfaces
| Token | Value | Use |
|---|---|---|
| `surface.page` | #F8F9F9 | App background |
| `surface.card` | #FFFFFF | Cards, tables, modals |
| `surface.sunken` | #F1F3F3 | Table headers, input groups |
| `surface.inverse` | #282B2B | Sidebar, dark CTA bands |
| `border.default` | #E3E6E6 | Card and table borders |
| `border.strong` | #CDD2D2 | Inputs |
| `text.primary` | #282B2B | Body and headings |
| `text.secondary` | #5C6363 | Supporting text |
| `text.muted` | #7A8282 | Captions, placeholders |
| `text.link` | orange-700 #B04A15 | Inline links |

### Contrast rules (important)
- White on **#EE6C29** ≈ 3.1:1, which passes for large/bold text and UI components but **fails AA for small body text**. Primary buttons therefore use **16px semibold** labels minimum. For orange *text* on white, use **orange-700 #B04A15** (≈ 5.5:1).
- White on **#7AA6B3** ≈ 2.6:1, which fails. On blue fills use **charcoal text**; for blue text on white use **blue-700 #4A6F7A** (≈ 5.5:1).
- Charcoal on white ≈ 14:1, the default for all text.

### Orange budget
At most **one primary (orange) button per view region**. Everything else uses secondary, outline or ghost styles. Orange badges are for "needs action" only.

## 2. Typography
- **Display/headings:** "Plus Jakarta Sans" 700/800 (geometric, close to the wireframe headings)
- **UI/body:** "Inter" 400/500/600
- **Mono (IDs, tracking numbers):** "JetBrains Mono" 500

| Token | Size / Line | Weight | Use |
|---|---|---|---|
| `display` | 48/56 | 800 | Homepage hero |
| `h1` | 32/40 | 700 | Page titles |
| `h2` | 24/32 | 700 | Section titles |
| `h3` | 20/28 | 700 | Card titles |
| `h4` | 16/24 | 600 | Sub-sections |
| `body-lg` | 16/24 | 400 | Marketing copy |
| `body` | 14/20 | 400 | Default UI text |
| `body-strong` | 14/20 | 600 | Table emphasis, labels |
| `caption` | 12/16 | 500 | Meta, timestamps |
| `overline` | 11/16 | 600, +0.06em, uppercase | KPI labels, section eyebrows |
| `mono` | 13/20 | 500 | IDs: `ORD-24018` |

Mobile: display → 32/40, h1 → 24/32, h2 → 20/28.

## 3. Spacing (4/8 grid)
`0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96`
- Card padding: 24 desktop, 16 mobile
- Section gap: 48 desktop, 32 mobile
- Form field gap: 16 vertical; label → input 6
- Table cell: 12 × 16

## 4. Radius
| Token | Value | Use |
|---|---|---|
| `radius.sm` | 4 | Badges, chips |
| `radius.md` | 8 | Buttons, inputs |
| `radius.lg` | 12 | Cards, modals |
| `radius.xl` | 16 | Hero panels, large promos |
| `radius.full` | 999 | Avatars, pills |

## 5. Elevation
| Token | Value | Use |
|---|---|---|
| `shadow.none` | border only | Default cards (border first, shadow second) |
| `shadow.sm` | 0 1px 2px rgba(40,43,43,.06) | Hover cards |
| `shadow.md` | 0 4px 12px rgba(40,43,43,.08) | Dropdowns, popovers |
| `shadow.lg` | 0 12px 32px rgba(40,43,43,.12) | Modals, drawers |
| `focus.ring` | 0 0 0 3px rgba(238,108,41,.35) | Keyboard focus, always visible |

## 6. Grid, containers, breakpoints
| Breakpoint | Width | Columns | Gutter | Margin |
|---|---|---|---|---|
| `mobile` | 0–767 | 4 | 16 | 16 |
| `tablet` | 768–1199 | 8 | 20 | 24 |
| `desktop` | 1200–1439 | 12 | 24 | 32 |
| `wide` | ≥1440 | 12 | 24 | auto (max 1360) |

- Marketplace content max width: **1280**.
- Portal/console content: fluid next to the sidebar, max **1440**.
- Sidebar: **256** expanded, **72** collapsed (icons + tooltips), hidden as a drawer on mobile.
- Top bar height: **64** desktop, **56** mobile.
- Reading text max: **72ch**.

## 7. Iconography
Lucide icon set, 20px in UI and 16px in dense tables, 1.75 stroke, `currentColor`. Icon-only buttons always get a tooltip and an `aria-label`.

## 8. Components

### Buttons
| Variant | Style | Use |
|---|---|---|
| Primary | Orange fill, white 16/600 label | The one main action |
| Secondary | Charcoal fill, white label | Strong but not primary |
| Outline | 1px border.strong, charcoal label | Alternatives |
| Ghost | No border, charcoal label, sunken hover | Toolbar, tertiary |
| Info | Blue-100 fill, blue-800 label | Filters, informational actions |
| Danger | Error fill, white label | Destructive actions (always confirmed) |
| Disabled | Neutral-200 fill, neutral-500 label, no pointer | Unavailable, with a tooltip explaining why |
| Loading | Keeps width, spinner replaces icon, label stays | Async submit |

Sizes: `sm` 32h, `md` 40h (default), `lg` 48h (hero, mobile sticky bars). Labels are verbs: "Send inquiry", "Submit RFQ", "Accept quotation". Never "OK" or "Submit".

### Form controls
Text input, number with stepper, currency input (prefix), select, multi-select with chips, combobox (country, category), date picker, date range, textarea with counter, search field (icon + clear), file upload (drag-drop zone + file list with progress, type and size limits), image uploader (grid, reorder, set cover), toggle, checkbox, radio card, segmented control.

Rules: a visible label is always present; placeholders are hints only; helper text sits below; errors show on blur and clear instantly on fix; required fields are marked with `*`, optional ones with "(optional)".

### Navigation
Top bar · Sidebar (sections, active = orange left bar + orange icon on charcoal) · Mobile bottom nav (buyer only) · Tabs (underline style, orange active) · Breadcrumbs · Pagination (numbered + jump-to) · Stepper (numbered, orange current, success done).

### Data display
Card · KPI stat tile (overline label, value, delta with arrow, never color-only) · Data table (sortable headers, sticky header, row select, bulk action bar, row actions menu, density toggle, column visibility) · Description list · Timeline (vertical, icon per event, actor and time) · Status badge · Chip / filter chip · Avatar + company logo · Verification badge · Progress bar · Price block · Document row (icon, name, size, status, actions) · Chat/message thread · Chart (line, bar, donut; see dataviz rules).

### Overlays
Modal (sm 480 / md 640 / lg 880) · Confirmation dialog (names the object: "Reject quotation QT-1042 from Ananta Apparels?") · Drawer (right, 480/640, for detail previews) · Dropdown menu · Popover · Tooltip · Command/search palette (admin, `⌘K`).

### Feedback
Toast (bottom-right desktop, top mobile, 5s, with undo where possible) · Inline alert · Page banner (system-wide: maintenance, verification pending) · Empty state · Skeleton · Error state · Success state.

## 9. Status badge colors
| Tone | Use for | Style |
|---|---|---|
| Neutral | Draft, Closed, Archived | neutral-100 bg / neutral-700 text |
| Info (blue) | Submitted, Pending review, In Transit, Assigned | blue-50 / blue-800 |
| Action (orange) | Needs your action, Revision requested, Pending Supplier Acceptance | orange-50 / orange-700 |
| Warning | Expiring, Delayed, Waiting for info, SLA at risk | warning bg / text |
| Success | Approved, Verified, Delivered, Payment Cleared, Completed, Resolved | success bg / text |
| Error | Rejected, Failed, Suspended, SLA breached, Dispute open | error bg / text |

Badges always include text, and may add a dot or icon. Color is never the only signal.

## 10. Verification badges
| Level | Visual | Meaning |
|---|---|---|
| Unverified | none | Registered only |
| Verified | blue shield + "Verified" | Legal + trade docs approved |
| Verified Exporter | blue shield + "Verified Exporter" | Plus export license (ERC) approved |
| Audited Factory | orange shield + "Audited" | Plus on-site/third-party audit on file |

## 11. Motion
- Durations: 120ms (hover/press), 200ms (dropdowns, tabs), 280ms (drawers, modals).
- Easing: `cubic-bezier(.2,.8,.2,1)` enter, `cubic-bezier(.4,0,1,1)` exit.
- Animate only opacity and transform. Honor `prefers-reduced-motion` (instant or fade only).

## 12. Design tokens (CSS)
```css
:root {
  --color-orange-500:#EE6C29; --color-orange-600:#D65A1A; --color-orange-700:#B04A15; --color-orange-50:#FDF0E9;
  --color-charcoal:#282B2B;
  --color-blue-500:#7AA6B3; --color-blue-700:#4A6F7A; --color-blue-50:#F1F6F8;
  --color-success:#1F9D55; --color-warning:#D98E04; --color-error:#D93A3A;
  --surface-page:#F8F9F9; --surface-card:#FFFFFF; --surface-sunken:#F1F3F3;
  --border-default:#E3E6E6; --border-strong:#CDD2D2;
  --text-primary:#282B2B; --text-secondary:#5C6363; --text-muted:#7A8282;
  --radius-sm:4px; --radius-md:8px; --radius-lg:12px; --radius-xl:16px;
  --shadow-md:0 4px 12px rgba(40,43,43,.08); --shadow-lg:0 12px 32px rgba(40,43,43,.12);
  --focus-ring:0 0 0 3px rgba(238,108,41,.35);
  --font-display:"Plus Jakarta Sans",sans-serif; --font-ui:"Inter",sans-serif; --font-mono:"JetBrains Mono",monospace;
}
```

Recommended implementation: Tailwind CSS with these tokens + shadcn/ui (Radix) primitives restyled to this system.
