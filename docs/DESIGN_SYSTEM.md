# Design system
Owner: design-system-engineer. Code: `packages/ui` (components, tokens, theme). Source of truth for values: `design/tokens/tokens.json` (never hand-copied). Live reference: `/__styleguide`, `/__styleguide/components`, `/__styleguide/tables`, `/__styleguide/skeletons`, `/__styleguide/records` (APP_ENV not production; 404 in production).

## ADR-DS-001: Tokens, theme and component library
Status: accepted (founder decisions D-15, D-16, D-17; contradiction C-01 in `docs/KICKOFF_REPORT.md`).

### Decisions
1. **Tokens win where defined (D-16).** Every value in `tokens.json` is used as is (card fill = `surface`, radius md/lg 6/8, h3 18/24, display weight 700, focus ring 2px `brand-orange-deep` with a surface gap, success `#059669`).
2. **Added from spec 02 (the only extras, listed in `packages/ui/scripts/build-tokens.mjs`):**
   - `error #d93a3a`, `error-tint #fcebeb`, `error-strong #a12424` (text on tint, 6.5:1);
   - `slate-teal-700 #4a6f7a` (small teal text, 4.6:1 on `slate-teal-100`, 5.1:1 on `surface`);
   - motion: `duration-fast 120ms`, `duration-base 200ms`, `duration-slow 280ms`, `ease-enter cubic-bezier(.2,.8,.2,1)`, `ease-exit cubic-bezier(.4,0,1,1)`;
   - mobile type (below 768px): display 32/40, h1 24/32, h2 20/28;
   - breakpoints (spec 02 section 6): `md 768`, `lg 1200`, `xl 1440`.
   Not added: spec `h4` (use `h3` or `body-strong`), spec shadow scale (tokens define card/raised/focus only), spec neutral/orange/blue numeric scales (tokens define named tints instead).
3. **Display font is Plus Jakarta Sans (D-15)**, body Inter, IDs JetBrains Mono. Fonts are self-hosted woff2 (copied from `design/tokens/fonts` by the generator, `font-display: swap`).
4. **Tailwind v4, CSS-first.** `pnpm --filter @tenzen/ui build:tokens` generates `packages/ui/src/styles/tokens.css` (plain custom properties, font-faces), `theme.css` (`@theme static`, base styles, typography classes `.t-h1`, `.t-body`, ...) and `src/tokens.generated.ts` (typed data for the style guide). `tokens:check` fails when committed output is stale. The default Tailwind palette, radius, shadow, easing and breakpoints are reset, so only token utilities exist (`bg-brand-orange`, `text-ink-muted`, `rounded-lg`, `shadow-card`, `shadow-focus`). Typography uses plain `.t-*` classes (not `text-*`) so `tailwind-merge` never drops them. Apps import `@tenzen/ui/styles.css` after `@import "tailwindcss"` (done in `apps/web/src/app/globals.css`).
5. **Radix primitives** (individual `@radix-ui/react-*` packages) for dialog, tooltip, dropdown menu, tabs, checkbox, radio group, switch and select; icons from `lucide-react`. Toasts, combobox, data table, file upload, stepper and pagination are own implementations.
6. **Logo is a stand-in (D-17)** rebuilt from the design-system bundle (orange disc, white globe, wordmark) until the founder supplies SVGs.

### Usage rules
- **Orange means action.** At most one primary (orange) button per view region. Orange badges mean "needs your action" only. Everything else is outline, ghost or secondary. Prices and active steps may use orange; orange as small text uses `brand-orange-ink` (links) never `brand-orange`.
- Text is `ink`; secondary `ink-muted`. Never pure black. Cards share the `surface` fill and separate by `line` border + `shadow-card`; `surface-raised` only for lifted panels (modals, drawers, price tables).
- Status is never colour alone: badges carry a label and a dot.
- Buttons are verbs in Title Case: "Reject Order", "Save as Draft". Never "OK" or "Submit". Destructive confirmations name the object and the consequence.
- Record IDs (`ORD-24018`) are `RecordId` / `.t-mono-id`. Money is minor units + ISO currency via `Money`; dates are `24 Nov 2026` via `DateText`.
- Every screen needs loading (skeleton), empty, error, permission-denied and success states: use `SkeletonX`, `EmptyState`, `ErrorState`, `PermissionDenied`, `useToast`.
- Touch targets are at least 44px on mobile; inputs use 16px text on mobile; no horizontal page overflow at 375px; tables become cards under 768px.

### Contrast table (computed from tokens)
| Pair | Ratio | Use |
|---|---|---|
| `ink` on `surface` | 13.3 | all body text |
| `ink-muted` on `surface` / `neutral-100` | 6.7 / 6.1 | secondary text, neutral badges |
| `brand-orange-ink` on `surface` / `orange-tint-100` | 7.0 / 7.0 | orange text, links, action badges |
| `brand-orange-deep` on `surface` | 4.47 | 600 weight or 18px+ only; focus ring |
| `success-strong` / `caution` / `info` on their tints | 4.57 / 4.58 / 5.49 | success, warning, info badges |
| `error-strong` on `error-tint` | 6.5 | error badges, alerts, field errors |
| `slate-teal-700` on `slate-teal-100` | 4.6 | teal chips |
| `ink` on `brand-orange` | 4.63 | primary button (rest, hover, pressed), stepper current step, any text on orange |
| white on `brand-orange` | 3.08 | **not used** (ADR-DS-002) |
| `ink` border / inset edge on `surface` | 13.3 | primary hover/pressed cue (non-text) |
| white on `error` | 4.55 | danger button |
| `ink-subtle` control border on `surface-raised` / `surface` | 4.08 / 3.81 | input, textarea, select, combobox, date picker, checkbox, radio boundaries; Switch off track; upcoming Stepper circle (ADR-DS-003) |
| `ink-muted` control border (hover) on `surface-raised` / `surface` | 7.18 / 6.70 | control hover state (ADR-DS-003) |
| `error` control border (invalid) on `surface-raised` / `surface` | 4.55 / 4.24 | invalid controls (ADR-DS-003) |
| `ink` control border (checked) on `surface-raised` / `surface` | 14.3 / 13.3 | checked checkbox/radio, Switch on track |
| `line-strong` on `surface-raised` / `surface` | 1.46 / 1.36 | **decorative only** (card outlines, dividers, chips, outline buttons whose text identifies them); never a control boundary |

## ADR-DS-002: Text on brand orange is `ink`
Status: accepted (CTO ruling). Supersedes open item 1 of ADR-DS-001.
- The primary button keeps the `brand-orange` (#ee6c29) fill and uses the `ink` (#282b2b) label: **4.63:1**, AA for all sizes.
- Hover and pressed states must pass AA with their label colour. Darkening the fill to `brand-orange-deep` would drop `ink` to about 2.9:1, so the fill does **not** change: hover adds an `ink` border (label stays 4.63:1; border 13.3:1 on `surface`), pressed adds an inset `ink` top edge. Ratios: rest 4.63, hover 4.63, pressed 4.63.
- Same rule everywhere text sits on orange: stepper current step (already `ink`). The logo disc keeps its white globe icon (a logo mark with no text, exempt from the contrast requirement). White on orange (3.08:1) is not used.
- The axe e2e helper no longer excludes anything: the full colour-contrast rule runs on every scan.

## ADR-DS-003: Control boundaries reach 3:1 (WCAG 1.4.11)
Status: accepted (fix for accessibility finding A11Y-01, M0 review round 1).
- The boundary that identifies a form control uses `ink-subtle` (existing token, no new colour): 4.08:1 on `surface-raised`, 3.81:1 on `surface`. Hover darkens to `ink-muted` (7.18 / 6.70), invalid is `error` (4.55 / 4.24), checked is `ink`. Focus adds the token ring on top of the border, so no state drops below 3:1.
- Applies to `controlBorder()` in `ui-classes.ts` (Input, Textarea, Select, Combobox, DatePicker), Checkbox, Radio, Switch off track (`ink-subtle`, white thumb 4.08:1) and the upcoming Stepper circle. `line` / `line-strong` stay for decorative edges only.
- FileUpload's dashed dropzone keeps `line-strong`: it is a drop area, not the operable control; the keyboard/pointer control is the labelled "Browse Files" button, and drag state is announced in text.
- **Guard.** axe does not test non-text contrast, so `packages/ui/src/control-contrast.test.ts` (unit) computes every control-border token against `surface` and `surface-raised` from the generated token data and fails below 3:1; it also fails if a control file reintroduces a `border-line*` / `bg-line*` boundary. Apps that hand-roll a control (e.g. the header search field) must use `controlBorder()` or the same tokens.

### Open items for the CTO (mismatches between tokens.json and spec 02, not resolved here)
1. **Primary button contrast.** Resolved by ADR-DS-002 (ink label on orange).
2. **Orange text.** Spec text link is `orange-700 #B04A15` (5.5:1); tokens define `brand-orange-deep #c34d00` (4.47:1 on `surface`, just under AA). Components use `brand-orange-ink #923800` (7.0:1) for link/text; `brand-orange-deep` stays for hover fills and the focus ring.
3. **Focus ring.** Spec: 3px orange at 35%. Tokens: 2px `brand-orange-deep` with a gap (`shadow-focus`, used). Components add a transparent outline so it stays visible in forced-colors mode.
4. **Spec 02 vs wireframes**: WF-127 says tables scroll horizontally on mobile; spec 10 says card list. Spec 10 is implemented.
5. Success/warning/info base colours (`#059669`, `#d97706`) fail AA as small text on their tints; badges use `success-strong`, `caution`, `info` text pairs instead.

## ADR-DS-004: RichTextEditor is contenteditable + execCommand (no editor framework)
Status: accepted (design-system-engineer, M1 T1-07). Reversible: the component API (`value` / `onChange(html)`) does not expose the engine.
- **Context.** M1 needs a limited editor (bold, italic, bulleted/numbered list, link) for product descriptions and the company profile (WF-036, WF-040, WF-041). The server sanitises the HTML anyway.
- **Options.** (a) Tiptap (`@tiptap/react` + starter-kit + link, on ProseMirror): robust, but roughly 100 KB+ min+gzip of new client JavaScript and several new dependencies for five commands. (b) Lexical: similar weight, its own document model. (c) `contenteditable` + `document.execCommand`: zero dependencies, about 4 KB of our code.
- **Decision.** (c). `execCommand` is marked deprecated but is implemented by every evergreen browser and is still the only built-in way to apply formatting with native undo/redo. The editor only ever issues `bold`, `italic`, `insertUnorderedList`, `insertOrderedList`, `createLink`, `unlink`, `insertText` and `insertHTML` (for a link on an empty selection).
- **Safety.** Paste and drop insert **plain text only**. Output (and any incoming `value`) goes through `sanitiseRichTextHtml`: an inert `DOMParser` document, allowlist `RICH_TEXT_ALLOWED_TAGS` (`p br div b strong i em ul ol li a`), every attribute removed except `a[href]`, which must pass `normaliseLink` (http, https or mailto only; bare domains get `https://`; `javascript:`, `data:` and control-character tricks are rejected) and gets `rel="noopener noreferrer nofollow"`. **The server must re-sanitise with the same allowlist**; the client pass is defence in depth only.
- **Revisit** if we need tables, headings, images, mentions or collaborative editing; then (a) is the default.

## Tokens
Generated; browse `/__styleguide` (WF-125).
- **Colour** (41 tokens): brand (`brand-orange`, `-deep`, `-ink`, `on-brand`), text (`ink`, `ink-muted`, `ink-subtle`), surfaces/lines (`surface`, `surface-raised`, `line`, `line-strong`, `neutral-100`, `field`), warm tints (`orange-tint-100/200/300`), slate-teal (`slate-teal`, `-700`, `-200`, `-100`, `-50`, `-25`), night (`night`, `-raised`, `-active`, `-deep`, `on-night`, `on-night-muted`), status (`success*`, `warning*`, `caution*`, `info*`, `error*`).
- **Spacing** 4px base: `space-1..16` (Tailwind `p-1` = 4px matches). **Radius** `sm 4, md 6, lg 8, xl 16, pill`. **Shadow** `card`, `raised`, `focus`. **Layout** sidebar 256, top bar 64, control 40, content max 1120.
- **Motion** durations 120/200/280ms, enter/exit easing; only opacity and transform animate; `prefers-reduced-motion` makes everything instant.

## Typography
Plus Jakarta Sans (`display 48/52`, `h1 32/40`, `kpi 32/36`, `h2 24/32`, `h3 18/24`, 700, tight tracking); Inter (`body-lg 16/24`, `body 14/20`, `body-strong`, `button`, `small 12/16`, `label-caps`); JetBrains Mono (`mono-id 12/16`, `mono-caps 11/16`). Classes: `.t-display`, `.t-h1`, ... One `h1` per page followed by a `body-lg` `ink-muted` subtitle.

## Components
All exported from `@tenzen/ui`. Every one is keyboard operable, uses the token focus ring (`focus-visible`), and is covered by the `/__styleguide` pages and the axe e2e scans.

| Component | Variants and states | Accessibility notes |
|---|---|---|
| `Button` | `primary, secondary, outline, ghost, danger, info, link`; `sm 32 / md 40 / lg 48`; `loading` (keeps width, spinner, `aria-busy`, blocks clicks); `disabled`; `disabledReason` (stays focusable via `aria-disabled`, tooltip + sr-only text); `asChild` for links | verbs only; 44px on mobile |
| `IconButton` | ghost/outline/secondary/danger/info | `label` required (aria-label + tooltip) |
| `FormField` | label, `required` (*), `optional`, hint, error | sets id, `aria-describedby`, `aria-invalid`, `required` on the child control via context; error is `role="alert"` |
| Control borders | rest `ink-subtle`, hover `ink-muted`, invalid `error`, checked `ink` | 3:1 against `surface` and `surface-raised` (ADR-DS-003); use `controlBorder(invalid)` for any custom control |
| `Input`, `Textarea` | default, invalid, disabled, prefix/suffix (currency), counter | 16px on mobile |
| `Select` (Radix) | placeholder, disabled options, form `name` | arrows, type-ahead, Esc |
| `Combobox` | filter, empty text, hidden form input | ARIA 1.2 combobox, `aria-activedescendant`; opens on typing, ArrowDown / Alt+ArrowDown or click, **never on focus** (A11Y-15); arrows/Enter/Esc/Home/End, Alt+ArrowUp closes |
| `Checkbox`, `RadioGroup`, `Switch` | checked, indeterminate, disabled, **invalid** | label click target; roving tabindex; `role=switch`. Validation (A11Y-03): `Checkbox` takes `invalid`, `error` (rendered under the label, `role="alert"`), `aria-describedby` (extra ids) and `ref` (focus the first invalid control on submit); it sets `aria-invalid="true"` and `aria-describedby` = error, hint, extra ids. `RadioGroup` takes the same `invalid` / `error` / `aria-describedby` when used without `FormField` (inside a `FormField` it inherits label, hint and error). Example: `<Checkbox ref={termsRef} required label="I agree to the Terms" error={termsError} />` |
| `DatePicker` | ISO value, min/max, shows `24 Nov 2026` | native input (native pickers on mobile) |
| `Badge`, `StatusBadge`, `VerificationBadge`, `Chip` | tones `neutral, info, action, warning, success, error, teal` | text always present; removable chip has a labelled button, 24px on desktop and 44×44 below 768px (the chip grows to 44px high, A11Y-08) |
| `Card`, `CardHeader` | default, raised, warm, cool | 24px padding desktop, 16px mobile |
| `Tabs` (Radix) | underline, orange active | arrows/Home/End; panels focusable |
| `Breadcrumbs` | `linkComponent` prop for `next/link` | `nav` + `aria-current="page"`; links are at least 44×44 below 768px (A11Y-08) |
| `Pagination`, `CursorPagination` | numbered with ellipsis; cursor prev/next with summary | `aria-current`, labelled buttons |
| `Avatar`, `Tooltip`, `DropdownMenu*`, `Logo`, `Money`, `DateText`, `RecordId` | | tooltip opens on focus; menus Esc and return focus |
| `Dialog`, `ConfirmDialog` (WF-118), `UnsavedChangesDialog` + `useUnsavedChangesGuard` (WF-119) | sizes 480/640/880; under 768px `mobileSheet="full"` (default, forms and long content) is a full-screen sheet and `mobileSheet="auto"` a bottom sheet only as tall as its content (max 85vh); `ConfirmDialog` and `UnsavedChangesDialog` use `auto`; danger tone with typed confirmation | focus trap, Esc, focus returns to the opener, `alertdialog` for confirms, safe action focused first |
| `Drawer` (WF-121) | right side, 480/640, full width on mobile | same as dialog |
| `ToastProvider` / `useToast`, `InlineAlert` (WF-117) | success/error/warning/info; max 3 visible, queue, 5s auto-dismiss, pause on hover/focus, action. Toasts with an `action` or tone `error` default to `duration: 0` (stay until dismissed, WCAG 2.2.1, A11Y-07); pass `duration` only with a good reason | Toasts: one announcement mechanism (A11Y-13): the "Notifications" region is a persistent polite live region from first render; toasts are appended to it and have no live role of their own (no nesting); error toasts carry a visually hidden "Error:" prefix. Never put the only copy of a blocking error in a toast; use `InlineAlert` / `FormField` errors. `InlineAlert`: errors `role=alert`, others `role=status` |
| `FileUpload`, `AssetList`, `AssetManager` (WF-120) | drag-drop, browse, progress, cancel, retry, reject message; `label` (what is uploaded, e.g. "CSV file"); `itemExtra(item)` renders extra content under a file's row, such as the reference to copy after upload (UX-27), so a screen keeps one upload list; `listTestId`; `disabled` uses a muted surface instead of opacity so its text keeps AA contrast | D-25 J5 limits; `onUpload` prop (no network code); status announced; `label` names the Browse button and the upload list so two uploaders on one page are told apart (A11Y-11) |
| `DataTable` (WF-127) | sortable, column toggle, row selection + bulk bar, sticky header, loading, empty, row actions; `tableFrom` (`2xl` 672 px default, `3xl` 768, `4xl` 896, `5xl` 1024): the table shows once the DataTable's **own width** reaches it (container query), otherwise the card list; `mobileStatus` (`aside` default, beside the title; `below`, on its own row for status cells that carry more than a badge); `mobileFieldLimit` (default 3 `mobile: "field"` columns per card); a field whose cell renders nothing is left off the card (UX-32) | `th scope`, `aria-sort`; card list (title, status, fields, actions) while narrow; an overflowing table box is a focusable, named scroll region that contains its sr-only text |
| `Skeleton*`, `LoadingRegion` (WF-128) | text, avatar, card, table, product card, thread, detail page | one polite "Loading" announcement per region |
| `EmptyState`, `ErrorState`, `PermissionDenied` | `headingLevel` 1-4 (default 2) | error has Retry + support link + ref; denied has a safe exit. Pass `headingLevel={1}` when the state replaces the page or console content, so the page still has an `h1` (A11Y-10) |
| `Stepper` | done/current/upcoming | `section aria-label="Progress"` (not `nav`: steps are not links, A11Y-11) + ordered list, `aria-current="step"`, text status; upcoming circle border `ink-subtle` |
| `StatusTimeline` (T1-06) | entries `{ action, actor?, actorRole?, at, note?, status?, current? }` in the order given; `loading`, `error` + `onRetry`, empty (`emptyTitle`, `emptyDescription`) | `<ol aria-label>`; actor, action and `<time>` date (`24 Nov 2026`) are text, dots and connector are decorative; current entry has a visible "Current" tag + `aria-current="true"`; notes are plain text (never HTML) |
| `ConflictBanner` (T1-06) | `resource`, `changedBy?`, `changedAt?`, `onReload`, `reloading`, `onViewChanges?`, `children` (replace the second sentence) | ADR-005 409 `stale_version` state. `role="alert"`, `tabIndex=-1` + `ref` so the form moves focus to it after the failed save; never auto-dismisses. Pair "View Changes" with `FieldDiff` in a `Dialog` |
| `DocumentChecklist` (T1-06) | rows `{ label, description?, required?, status, uploadedAt?, expiresAt?, reviewNote?, error?, locked?, actions? }` (`status` = `document` machine); `onUpload(itemId, file, ctx)`, `rules` (default PDF + images, D-25 J5), `loading`, `error`, `disabled` + `disabledReason`, `showSummary` | labelled list; "(required)" in text; "x of y required documents approved · n need action" summary (`checklistSummary`); Upload/Replace toggle has `aria-expanded` + `aria-controls` and opens the shared `FileUpload`; rejected/expired/error rows get an error border **and** text (`role="alert"` for row errors). The component never decides expiry: `expiring`/`expired` come from the API |
| `FieldDiff`, `FieldDiffList` (T1-06) | `label`, `current`, `proposed`, `emptyText` ("Not set"), `changed` override, `currentLabel` / `proposedLabel`; list `label`, `changedCount` | `<dl>`; each side has a visible text label, old value in `<del>` (struck through) and new in `<ins>` with sr-only "Current:" / "Proposed:" prefixes, a "Changed" tag, unchanged rows say "(No change)". Never colour-only. `FieldDiff` must sit inside `FieldDiffList` |
| `RichTextEditor` (T1-07, ADR-DS-004) | `value` / `defaultValue`, `onChange(html)`, `placeholder`, `maxLength` (visible chars, counter, invalid when over, typing not blocked), `name` (hidden input), `loading`, `disabled`, `readOnly`, `invalid`, `required`; works inside `FormField` | `role="textbox" aria-multiline`, named by the FormField label (`aria-labelledby`) or `aria-label`. Toolbar `role="toolbar"` with one tab stop (arrows/Home/End), `aria-pressed` for active formats, `aria-keyshortcuts`. Shortcuts: Mod+B, Mod+I, Mod+K (link panel; Esc closes and returns to the text), Mod+Shift+8 bulleted, Mod+Shift+7 numbered. Link panel validates with `normaliseLink`. 44px toolbar buttons below 768px |
| `MediaGalleryEditor` (T1-07) | `items { id, url, name, alt }`, `primaryId`, `onReorder(items)`, `onSetPrimary(id)`, `onAltChange(id, alt)`, `onRemove(item)` (async; throw to keep the dialog open with the error), `onUpload` + `rules` (default images, wraps `FileUpload`), `maxItems`, `altRequired`, `loading`, `error`, `disabled` | Pointer: drag handle (≥768px). Keyboard and touch: "Move {name} earlier/later" buttons (focus stays on the button after the move). "Set as Primary" / "Remove" keep the visible text first in the name (WCAG 2.5.3). Remove uses `ConfirmDialog` "Remove {name}?" (Cancel focused); focus then moves to the next image. Moves, primary changes and removals are announced in one polite live region. Primary shown as a "Primary" badge + orange 2px border |
| `TreeEditor` (T1-07) | `nodes: TreeNode[] { id, label, children?, archived?, meta? }`, `label`, `noun` ("category"), `defaultExpanded`, `onSelect`, `onAddChild(parentId \| null, label)`, `onRename`, `onMove(id, "up" \| "down")`, `onArchive(node)` (omit a handler to hide that action; throw to show the message), `archiveDescription`, `maxLabelLength` (80), `loading`, `error`, `disabled` + `disabledReason` (navigation still works) | WAI-ARIA tree (flat rendering with `aria-level` / `aria-setsize` / `aria-posinset`, roving tabindex, selection follows focus): Up/Down, Right expands or enters, Left collapses or goes to parent, Home/End, `*`, type-ahead, Enter/Space toggles. Actions for the selected node sit in a group named "Actions for {label}" above the tree: Add Child, Rename (F2), Move Up / Move Down (Alt+Arrow, within the same parent), Archive (named `ConfirmDialog`). Add/rename open a labelled form (Enter saves, Esc cancels, focus returns to the node). Helpers `addChild`, `renameNode`, `moveSibling`, `archiveNode`, `flattenVisible` for optimistic updates |

`StatusBadge` mapping: `STATUS_MAP` in `packages/ui/src/status.ts` covers order, inquiry, RFQ, quotation, product, verification, document, shipment, payment, settlement, dispute and ticket (labels spec 08, keys spec 09). Machine display names come from `STATUS_DOMAIN_LABELS` (e.g. `rfq` → "RFQ"); never title-case the key. Not built here: app shells, headers, footers, auth screens (frontend agent / later). M1 components are demonstrated with every state on `/__styleguide/records` and covered by `e2e/design-system/records.spec.ts` (`@WF-126 @T1-06` / `@T1-07`) and `packages/ui/src/components/m1-components.test.ts`.

## Patterns
- **Tables to cards.** `DataTable` switches on its own width, not the viewport: a table from `tableFrom` (default 672 px) and a card list below it (title column, status column, up to `mobileFieldLimit` `mobile: "field"` columns, row actions). Wide console tables use `3xl` or `4xl`. Tables scroll inside their frame, never the page.
- **Console and portal layouts use container queries (UX-21, M1).** The portal and console `<main>` (`data-testid="portal-main"` in `apps/web/src/components/shell/shells.tsx`) is a CSS container (`@container`). At 768 px the sidebar leaves about 450 px of content width, so M1 portal and console screens use container variants instead of viewport ones: `md:` → `@2xl:`, `lg:` → `@3xl:`, `xl:` → `@5xl:`. Filter, invite and form rows then stay one column until the content area itself is wide enough. Dialog and drawer content keeps viewport variants, because it is not inside the container.
- **No `sm:` variant.** `theme.css` defines only the spec 02 §6 breakpoints (`md` 768, `lg` 1200, `xl` 1440), so `sm:` generates no CSS and silently does nothing (UX-2). ESLint (`eslint.config.mjs`, `no-restricted-syntax`) fails on any `sm:` class in a string or template literal under `apps/web/src` and `packages/ui/src`. Use `md:`, or a container variant inside the portal main. Object keys such as `sm: "…"` in size maps are not matched.
- **Forms.** `FormField` + control; errors on blur, cleared on fix; summary at the top on submit (frontend); `useUnsavedChangesGuard` on dirty forms.
- **Loading.** No loader under 100 ms; inline `Spinner`/`Button loading` up to 1 s; skeletons beyond that.
- **Empty / error / denied.** One CTA on empty; plain, non-blaming error text with Retry and a reference; permission-denied names the resource and offers a safe exit.
