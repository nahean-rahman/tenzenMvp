# SEO review: M4 Fulfilment (branch `m4-fulfilment` @ f3b4352)

Scope (T4-42): limited to the public pages M4 changed, which are the WF-004 search cards and the WF-006/007 product page with the new "Request order", plus the indexing controls on the new private routes and the `/buyer/orders/new` guest redirect.

I found no blocking issues and nothing that must be fixed before production. "Request order" is a `<button>` in the server HTML, so it adds no crawlable URL. Every new M4 route (`/buyer/orders/*`, `/buyer/shipments/*`, `/supplier/orders/*`, `/supplier/shipments/*`, `/admin/orders/*`, `/admin/shipments/*`) is noindex through the unchanged private-path prefixes, in staging and in production. Guests get a 307 to sign-in that keeps the full return URL. Staging is still noindex in all three places. Titles, canonicals, Open Graph tags and JSON-LD on search and the PDP are unchanged from M3, and the sitemap is unchanged. I found 3 nits.

## How I checked
- **Code.** I read the M4 diff against `origin/develop` for every public file: `(marketplace)/p/[slugId]/page.tsx`, `search/page.tsx`, `s/[slugId]/page.tsx`, `collections/[slug]/page.tsx`, `components/discovery/search-results.tsx`, `components/product/product-actions.tsx`, `components/buyer/orders/request-order{,-button}.ts(x)`, `components/inquiry/viewer.ts`, `components/discovery/public-image.tsx` and `packages/ui` `responsive-image.ts`. I also read the metadata of all 15 new M4 page files.
  - M4 does not touch `robots-noindex.ts`, `app/robots.ts`, `proxy.ts`, `server/seo/*`, `app/sitemap.xml`, `app/sitemaps/*` or the root and marketplace layouts (`git diff origin/develop...HEAD` is empty for all of them).
- **Production rules.** I ran `robotsHeader(path, {APP_ENV:"production"})` through tsx. It returns `noindex, nofollow` for `/buyer/orders`, `/buyer/orders/new`, `/buyer/orders/ORD-…/confirmation`, `/buyer/shipments/SHP-…`, `/supplier/orders`, `/supplier/shipments/SHP-…`, `/admin/orders`, `/admin/orders/lifecycle`, `/admin/shipments`, `/api/v1/buyer/orders` and `/api/v1/carriers`. It returns `null` for `/search`, the PDP and `/suppliers`.
  - The production robots.txt builder disallows `/buyer/`, `/supplier/`, `/admin/` and `/api/` (but allows `/api/v1/files/`) from the same `PRIVATE_PATH_PREFIXES` list.
- **Running app.**
  - Setup: a production build (`next build` + `next start`) in a detached worktree on port 3947, with `APP_ENV=test`, `ROBOTS_NOINDEX=true` and `APP_BASE_URL=http://localhost:3947`. It ran against a fresh throwaway database on the local cluster (54329), created by `scripts/with-db.mjs`, migrated and seeded.
  - Public pages: I fetched each one with a Googlebot user agent, as a guest and as a signed-in buyer Owner (BUY-2001): `/`, `/search?q=jute`, `?page=2`, a zero-result search, two PDPs (PRD-5101, PRD-5102), `/s/rupsha-jute-mills-SUP-1001`, `/c/jute-products` and `/suppliers`. On each I checked the status, `X-Robots-Tag`, robots meta, title count and text, canonical, `og:*` count, JSON-LD types, h1 count, every "Request order" element and every link to `/buyer/orders*`.
  - Private routes: 17 M4 URLs as a guest and 12 signed in (buyer, supplier Owner and Super Admin). I also fetched robots.txt, the sitemap index and all 6 segments.
  - Cleanup: the server was stopped, the worktree removed and the database dropped. The only file I changed is this report.

## What passed (verified)
- **Staging noindex is intact.** robots.txt is `User-Agent: * / Disallow: /`, every probed response carries `X-Robots-Tag: noindex, nofollow`, and every HTML page has `<meta name="robots" content="noindex, nofollow">`.
- **"Request order" on WF-004 search cards and WF-006/007 PDP**
  - It renders as a `<button>` both times on the PDP (the main action row and the sticky bar). On the search cards it appears once per product card (5 on `/search?q=jute`).
  - It is inline in the server HTML, before the first streamed `<div hidden id="S:0">`, for guests and buyers alike.
  - There is no `<a href>` to `/buyer/orders/new` on any public page. A guest click runs `router.push('/auth/sign-in?next=<current page>')` in the browser (`request-order.ts:43`), so crawlers see no new URL and no parameterised variant. This is unlike the M3 `/rfq/new?supplier=…` links (SEO-M3-01).
  - The only order link on public pages is the signed-in header's "Orders" → `/buyer/orders`, which is private and not shown to guests.
- **PDP metadata is unchanged from M3**: 1 title, 1 h1, a self canonical, 7 `og:*` tags, and JSON-LD Product + AggregateOffer (`MadeToOrder`, USD low/high) + BreadcrumbList. "Request order" adds no `potentialAction` and no fake offer. Supplier profile and category pages keep Organization / BreadcrumbList.
- **Search is unchanged**: `noindex`, canonical `?q=…&type=products`, 1 title, 1 h1. Zero-result and page-2 variants behave the same as in M3.
- **New private routes**
  - As a guest:
    - `/buyer/orders`, `/buyer/orders/ORD-…`, `/buyer/orders/ORD-…/confirmation`, `/buyer/shipments` and `/buyer/shipments/SHP-…` → **307** `/auth/sign-in?next=<path>` + `X-Robots-Tag: noindex, nofollow`. The `/supplier/orders*` and `/supplier/shipments*` routes behave the same.
    - `/admin/orders*` and `/admin/shipments*` → 307 `/admin/sign-in?next=…`, with the same header.
  - Signed in, titles are specific and carry the record id:
    - "Orders", "ORD-500252 · Order", "Cart", "Shipments", "SHP-514737 · Shipment tracking"
    - "SHP-514737 · Shipment"
    - "Order Operations | Admin Console", "ORD-500252 | Order Operations | Admin Console", "Shipment Monitoring | Admin Console", "SHP-… | Shipment Monitoring | Admin Console"
    - None has a canonical or JSON-LD.
- **`/buyer/orders/new` guest redirect.**
  - Each variant returns 307 to sign-in, with the full query kept in `next` (URL-encoded) and noindex on the redirect: bare, `?from=cart` and `?step=review&order=ORD-…`. Sign-in itself is under `/auth` (private).
  - Signed in, the page uses `privateMetadata` ("Cart", "Review & Shipping · Checkout", "Payment & Confirm · Checkout"), so it is noindex in production even without the header.
- **Sitemap is unchanged.** Index of 6 segments: static 16, categories 40, products-0 39, suppliers-0 14, help 13, collections 2. No `/buyer`, `/supplier/`, `/admin`, `/orders`, `/shipments` or `/rfq/` URLs. `server/seo/sitemap.ts` is unchanged.
- **Image renditions (T4-F7) do not change indexing.**
  - `srcset` and `sizes` are present on every product card and on PDP and profile images. `?w=` is outside every private prefix.
  - In production `/api/v1/files/*` stays allowed (the `PUBLIC_PATH_EXCEPTIONS`, longer match), with no header.
  - `?w=999` → 422, so there is no open-ended variant space.
- **No new feeds, GA4 or Meta code**, and no `/feeds/*` route (D-11).

## Findings

| ID | Severity | Route | File:line | Evidence | Fix |
|---|---|---|---|---|---|
| SEO-M4-01 | nit | PDP, supplier profile, collections (`og:image`, JSON-LD `image`) | `apps/web/src/app/(marketplace)/p/[slugId]/page.tsx:138,149` (og image = `p.images[0].url`), `:436` (JSON-LD images); `apps/web/src/server/seo/structured-data.ts:45` | `og:image` and the Product `image[]` still point at the original UPL-09 file (`/api/v1/files/<id>`, no `?w=`). Since T4-F7 a 1200 px WebP rendition exists for every public image. Originals can be up to 10 MB after the L-2 re-encode; my 3000 px test photo was 16.6 MB, against 95 KB for its `?w=1200`. Social scrapers have size limits (Facebook rejects `og:image` over 8 MB), and Google fetches the full original for image indexing. No impact on staging, and seed images are small. | Use `?w=1200` for `og:image` (and optionally the first JSON-LD image), falling back to the original when the image is narrower. Add `og:image:width`/`height` when known. Add a unit assertion in `structured-data.test.ts` / `metadata.test.ts`. |
| SEO-M4-02 | nit (carry-over of SEO-M3-04) | `/buyer/orders`, `/buyer/orders/[orderId]`, `/buyer/shipments`, `/buyer/shipments/[shipmentId]`, `/admin/(console)/orders*`, `/admin/(console)/shipments*` | e.g. `apps/web/src/app/buyer/orders/page.tsx:6`, `buyer/shipments/page.tsx:6`, `admin/(console)/orders/page.tsx:8`, `admin/(console)/shipments/page.tsx:8` | The new buyer and admin pages again set a plain `{ title }`, so in production they have no page-level robots meta. The supplier pages, `/buyer/orders/new` and the confirmation page use `privateMetadata`. Nothing is exposed: `X-Robots-Tag` and the robots.txt `Disallow` cover every one (verified above). This is the same pattern KNOWN_ISSUES already records for M3. | Optional, for consistency: `privateMetadata("…")` on new portal pages. |
| SEO-M4-03 | nit (hand-off: performance) | `/search`, PDP (public first-load JS) | `packages/ui/src/index.ts`; `apps/web/src/components/buyer/orders/request-order.ts:13` | Core Web Vitals hand-off. The M4 DS components (order lifecycle, shipment tracker, document list, delivery dialog, …) and the buyer orders API client now ship in the public first-load JS. `/search` +42.7 KB gzip and PDP +51.8 KB gzip against `develop`, so the CI bundle budget fails. The details and Lighthouse numbers are in `docs/reviews/M4/performance.md` (P1). No SEO change of its own. | See the performance report. |

## Carry-over
- **SEO-M3-01/02** (`/rfq` private prefix + tests): still in place (`robots-noindex.ts` lists `/rfq`). M4 adds no parameterised public links.
- **SEO-M3-03** (home RFQ band streams without reserved height): performance lane, unchanged.
- **SEO-M3-04**: see SEO-M4-02.
- **SEO-17** (draft legal and help pages indexable in production): still open in KNOWN_ISSUES as a production-launch blocker. M4 makes no change, and staging is not affected.
- **SEO-10** (no Organization `logo`) and **SEO-15** (no `offers` without a public price): unchanged.

## Out of scope / hand-offs
- **Core Web Vitals / bundle:** handed to performance (SEO-M4-03). CLS on search and PDP measured 0–0.007 there.
- **Category listing cards (WF-002/003):** not part of the M4 change set I was asked to review. They show no "Request order" today, which has no SEO effect either way.
- **Merchant / Meta feeds:** deferred after V1 (D-11). None exist.

SEO: BLOCKING=0 SHOULD_FIX=0
BLOCKING=0

## Fixes (T4-43)
| # | Fix | Commit | Covered by |
|---|---|---|---|
| SEO-M4-01 | `shareImageUrl()` (`server/seo/metadata.ts`) maps a UPL-09 public file URL to its `?w=1200` rendition (UPL-09 falls back to the original when no rendition that wide exists). `publicMetadata` uses it for every `og:image` (PDP, supplier profile, collections), and the PDP passes it for every Product JSON-LD `image`. Other URLs are unchanged. `og:image:width`/`height` are not added, because the rendition's height is not known on the page. | `a527e16` | `metadata.test.ts` "share image rendition (SEO-M4-01)"; checked on a local build: PDP `og:image` and JSON-LD `image[]` end in `?w=1200` and answer 200; `e2e/marketplace/seo*.spec.ts` green |
| SEO-M4-03 | Handed off as performance P1, which is fixed above in `performance.md`. | `670cae1` | see performance.md |
| SEO-M4-02 | Not changed (optional nit). | — | — |
