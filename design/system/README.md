Tenzen is a B2B export marketplace that connects verified manufacturers with global buyers. The interface is a calm, data-dense workspace — cool off-white surfaces, a charcoal sidebar, and one warm orange that marks the action that moves trade forward.

## Content fundamentals

- **Voice:** confident, practical, trade-literate. Speak to the buyer or supplier as "you" ("Manage your global procurement and logistics from one central hub."); Tenzen speaks as "we" only in support contexts ("Our dedicated trade managers are here to help…").
- **Casing:** Title Case for page titles, card titles, buttons and nav ("Request for Quote", "Contact Supplier", "Billing & Payments"). Sentence case for subtitles, hints and body copy.
- **Buttons are verbs:** Find Suppliers, Start Order, Submit RFQ, Publish Listing, Save as Draft, View Full Profile.
- **Trade vocabulary is welcome and exact:** RFQ, MOQ, FOB, FCL/LCL, lead time, incoterms, ISO 9001, OEKO-TEX. Spell out on first use in onboarding only.
- **Numbers carry units:** "500 Units", "1000 Bags", "15-20 Days", "$12.50 - $15.00", "/ Roll". Currency defaults to USD.
- **IDs are mono:** REQ-9021, PRD-4432, RFQ-8821, TIC-8821, SHP-9901 — always `mono-id`.
- **Trust words** (Verified, Platinum Verified, Trade Assurance, Escrow Protection) are product promises: use them only where the status is real.
- No emoji. No exclamation marks outside greetings ("Welcome back, Alex" — no "!" in UI chrome).

## Colour

- Ground everything on `surface`. Cards use the SAME `surface` fill and separate by `line` border + `shadow-card`; use `surface-raised` only for panels that must lift (price tables, active segmented tab).
- Text is `ink`; secondary text is `ink-muted`. Never use pure black.
- `brand-orange` is the action colour: primary buttons, prices, progress, active steps, the logo disc, the primary chart series. Spend it sparingly — one primary button per region. When orange must be read as text at body size, use `brand-orange-deep`.
- `slate-teal` is the secondary accent: selected toggles, positive admin trends, entity links in feeds, Closed status, filled topic chips and the projected (dashed) chart series. Its tints organise space: `slate-teal-200` for the top-bar search, `slate-teal-100` for product image backdrops and icon tiles, `slate-teal-50` for tab tracks and incoming chat, `slate-teal-25` for table headers.
- `night` is the sidebar and dark callout ground; text on it is `on-night`, secondary `on-night-muted`; the active nav item is `night-active`.
- Warm tints (`orange-tint-100/200/300`) mark selection, high priority and prompts that invite action (Verification Status, Request Custom RFQ).
- Status uses paired text/tint tokens: `success`/`success-tint`, `warning`/`warning-tint`, `caution`/`caution-tint`, `info`/`info-tint`, `success-strong`/`success-strong-tint`. Always with a word.

### Contrast

Several brand pairings in the source screens fall below WCAG AA for small text. They are kept exact here; follow these rules when building:

| Pair | Ratio | Rule |
| --- | --- | --- |
| `on-brand` on `brand-orange` (primary buttons) | 3.08:1 | Keep labels 14px/600 or larger; prefer 16px on key CTAs. Proposed fix: darken orange fills to `brand-orange-deep` on hover/pressed (already done) — a full fix needs a darker brand orange. |
| `brand-orange` as text on `surface` | 2.88:1 | Use `brand-orange-deep` (4.47:1) for orange text: prices under 24px, links, "% Complete". Large prices (`kpi`, 32px) may stay `brand-orange`. |
| `slate-teal` as text on `surface` | 2.47:1 | Acceptable for 24px+ or as decoration only. For feed links and trends at 12–14px, a darker teal (proposed `#4f7f8c`, 4.13:1 — still short) is needed; not yet a token. |
| `on-brand` on `slate-teal` (toggles, Closed, chips) | 2.65:1 | Pair with a second cue (pressed state, the word itself). |
| `ink-muted` on `night` (sidebar footer in source) | 1.99:1 | Use `on-night-muted` instead. |

## Typography

- Headings, KPI numbers and big prices are **Plus Jakarta Sans** (`display`, `h1`, `h2`, `h3`, `kpi`), bold with slightly tight tracking. Everything else is **Inter** (`body`, `body-strong`, `body-lg`, `small`, `button`, `label-caps`). IDs and timestamps are **JetBrains Mono** (`mono-id`, `mono-caps`).
- One `h1` per page, followed by a `body-lg` subtitle in `ink-muted`.
- Uppercase is reserved for `label-caps` (KPI labels, product categories, field captions like ORIGIN / DESTINATION) and `mono-caps` timestamps.
- In the homepage hero, the closing words of the `display` headline may be set in `brand-orange` ("Bridge the Gap in **Global Trade**").

## Spacing, layout and shape

- 4px base: `space-1` … `space-16`. Cards pad `space-6`; gutters between cards are `space-6`; page content pads `space-8`.
- App shell: `SideNav` (`layout-sidebar-width`, 256px, `night`) on the left, `TopBar` (`layout-topbar-height`, 64px) above content. Dashboards open with a four-across row of `StatCard`s, then a 2:1 split (chart card | activity or help rail), then a full-width table.
- Controls are `layout-control-height` (40px) tall with `radius-md`. Cards use `radius-lg`; feature bands `radius-xl`; badges, chips and avatars `radius-pill`.
- Elevation is quiet: `shadow-card` on every card, `shadow-raised` only for floating panels (RFQ Center band, dark help card, menus).
- Focus: every interactive element shows `shadow-focus` (surface gap + 2px `brand-orange-deep` ring). This was added — the source screens show no focus state.

## Imagery

- Product photos are cut-out studio shots on the `slate-teal-100` backdrop, square, filling the card top. Lifestyle/industrial photography (ports, container ships, factory floors) appears only in heroes and banners, under a dark overlay with white type.
- Supplier avatars are circular portraits; company logos sit in small square tiles.
- Certification marks (ISO, verified seals) appear as small images in the footer and certificate rows.

## Iconography

- **Lucide** outline icons, 2px stroke, round caps — 16px in nav, buttons and inputs; 20px in callouts; 12px in badges and trends. Render with `Icon` so they take CSS `color`.
- Icon tiles: a 32px `radius-md` square in `slate-teal-100` holding a `brand-orange` icon (KPI cards, form section titles).
- The Icons asset group holds the set seen in the screens as SVG files in `ink` (`#282b2b`); recolour via the `Icon` component or the `lucide` package, not by editing files.
- No emoji, no illustrated icons.

## Logo

- Use `Logo` or the files in the Logos group: the orange globe disc + "Tenzen" wordmark. `tenzen-logo.svg` on light grounds, `tenzen-logo-inverse.svg` on `night`, `tenzen-mark.svg` alone in the sidebar and as an avatar/favicon.
- Keep the disc `brand-orange` with a white globe; never place it on an orange ground or recolour it.

## Components

The `Tenzen` namespace (`components/bundle.js`, React 18) provides: Button, Badge, Chip, Tabs, ToggleGroup, TextField, Select, Checkbox, ProgressBar, Stepper, Card, StatCard, Trend, ProductCard, DataTable, SideNav, TopBar, Pagination, Breadcrumb, Accordion, ChatMessage, HelpCard, ActivityFeed, Logo, Icon. Each has guidelines beside its preview.
