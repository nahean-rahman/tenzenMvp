# SEO review: M2 Discovery (branch `m2-discovery` @ 9b28a54)

I found no blocking issues. Staging is noindex in all three places it should be: robots.txt, the `X-Robots-Tag` header and the robots meta tag. Canonical URLs come from `primaryBaseUrl()` and never from the request's Host header. The sitemap only lists URLs that pass the public-visibility predicate. There are no ratings, reviews, GA4, Meta or feeds. I found 9 things that should be fixed and 10 nits. Most of the should-fix items only matter once the site is indexed in production.

## How I checked
- **Code:** I read the diff against `develop`, ADR-007 (amended in 306ac12), BR-MKT-04/06, BR-DISC-05 and D-11, plus `e2e/marketplace/seo.spec.ts`. Spec docs 00–13 have no SEO requirements beyond "SEO for the marketplace" (13 stack), so ADR-007 and BR-MKT-06 are what I audited against.
- **Running app:** I built a production server in a temporary detached worktree on port 3877, with `APP_ENV=test`, `APP_BASE_URL=http://localhost:3877` and a fresh seeded throwaway database.
  - I fetched all 133 sitemap URLs (with a Googlebot user agent) plus filter, sort, page, 404 and redirect variants, and checked status, title, description, canonical, robots, Open Graph/Twitter tags, hreflang, number of h1s, JSON-LD and missing image alt text.
  - The worktree and server are removed and the database was dropped. I made no edits in the main tree. It now has uncommitted changes from another agent (HEAD a824560), which this review does not cover.

## What passed (verified)
- **Staging noindex:**
  - robots.txt is `User-Agent: * / Disallow: /` with no `Sitemap:` line.
  - Every response carries `X-Robots-Tag: noindex, nofollow`: pages, the sitemap, `/api/v1/files/*`, and private routes before their 307 redirect.
  - Every page has `<meta name="robots" content="noindex, nofollow">`.
  - All of this is driven by `isNoindex()`, and `ROBOTS_NOINDEX=false` is ignored outside production (unit-tested).
- **Canonical host:** I sent a spoofed `X-Forwarded-Host`/`Host`. The canonical, `og:url` and sitemap kept `APP_BASE_URL`, with 0 occurrences of the spoofed host.
- **All 133 sitemap URLs:**
  - every one returns 200 with exactly one `<title>` in `<head>`, one h1, a description of 160 characters or fewer, and a canonical equal to the sitemap `loc`
  - no duplicate titles or descriptions
  - 0 `<img>` without alt
  - no hreflang, and `<html lang="en">`
- **Canonical rules:**
  - filters and sort → noindex, with the bare canonical
  - `?page=2` → self-canonical
  - `/search` is always noindex, with the canonical `q` first, then `type`
  - utm parameters on a product page → bare canonical
- **Redirects:** `/p/wrong-PRD-5902?utm_source=x` gives a 308 to the canonical slug with the query kept. `/p/PRD-5902`, `/s/wrong-SUP-1002`, `/c/polo-shirts` and `/c/garments-textiles/` also give a 308.
- **Unknown pages:** unknown `/p`, `/s`, `/c`, `/help`, `/collections` and `/legal` URLs return a real 404.
- **JSON-LD:**
  - Product is present on 39 of 39 products: AggregateOffer with decimal-string `lowPrice`/`highPrice`, `priceCurrency`, InStock/MadeToOrder, `sku` = PRD id, absolute images, plain-text description.
  - Organization on the homepage has name and URL only.
  - Supplier Organization has locality and country only, with 0 phone or email.
  - BreadcrumbList positions start at 1 and every item URL is absolute.
  - 0 `aggregateRating`/`review` anywhere.
- **Sitemap:**
  - The index has 6 segments, valid XML in the sitemaps.org namespace, and `Cache-Control: public, s-maxage=3600`.
  - Product, supplier and category queries use `publicProductWhere` / `listableSupplierWhere` / `loadPublicCategoryTree`, with no inline predicate.
  - Products and suppliers are split into 10,000-URL chunks by id keyset. Unknown or out-of-range chunks return 404.
- **D-11:** there are no gtag, GTM, fbq, Meta or feed references in `apps/web/src`, and no `/feeds/*` route.
- **Pagination links** are real `<a href="?page=N">` (`LinkPagination` → `pageHref`). The seed data was too small to show them rendered.

## Findings

| ID | Severity | Route | File:line | Problem | Fix |
|---|---|---|---|---|---|
| SEO-01 | should-fix | `/p/*`, `/s/*`, Open Graph images | `apps/web/src/robots-noindex.ts:23`, `apps/web/src/app/robots.ts:18`, `apps/web/src/proxy.ts:21` | Public images are served from `/api/v1/files/<id>` (`uploads.ts:214`). `/api` is a private prefix, so **in production** robots.txt disallows `/api/` and the proxy sends `X-Robots-Tag: noindex, nofollow` on every product image and supplier logo (confirmed on the image response). Google can't crawl the images named in Product JSON-LD and `og:image`, which weakens Product rich results and Google Images. Staging is not affected. | Exempt `/api/v1/files/` in `isPrivatePath` and add `allow: /api/v1/files/` ahead of `disallow: /api/` in production robots.txt (the longest match wins), or serve public files from a non-`/api` path. Add a unit test. |
| SEO-02 | should-fix | 404s inside `(marketplace)`: `/c/nope`, `/p/x-PRD-999999`, `/s/x-SUP-…`, `/help/nope`, `/collections/nope`, `/legal/nope` | `apps/web/src/app/(marketplace)/p/[slugId]/not-found.tsx`, `apps/web/src/app/(marketplace)/s/[slugId]/not-found.tsx`, `apps/web/src/app/(marketplace)/layout.tsx` | In the production build the status is a correct 404, but the HTML is Next's error fallback: `<html id="__next_error__"><head><title>…</title></head><body><div hidden></div></body></html>`. There is no header, no h1, no search form and no `lang`, and the page only appears after client-side rendering. The root `/nope` renders properly server-side. This happens with every user agent tested. Crawlers still get the right status, but the 404-with-search page (BR-DISC-04, BR-SUP-02, WF-122) is empty without JavaScript. | Find out why the segment not-found boundary falls back to client rendering when `notFound()` is thrown from these pages. Add an e2e check that fetches a 404 with `page.request.get` and asserts that `<h1>` is in the raw HTML. Pass to reviewer and ux-reviewer. |
| SEO-03 | should-fix | `/p/*` (error), `/s/*` (error), `/collections/*` (error), `/help/*` (error) | `apps/web/src/app/(marketplace)/p/[slugId]/page.tsx:114-116,158-169`; `apps/web/src/app/(marketplace)/s/[slugId]/page.tsx:104,132-146`; `apps/web/src/app/(marketplace)/collections/[slug]/page.tsx:42,66`; `apps/web/src/app/(marketplace)/help/[article]/page.tsx:28,58-68` | A database or service failure renders an error state with **HTTP 200**. On product and help pages it also sends `noindex`, so in production a short outage can drop indexed products from the index. On supplier and collection pages the title becomes "Page not found", with no robots rule and no canonical: an indexable soft error. | Return 5xx for load errors, either by throwing to `error.tsx` or with a 503 response, and give the error metadata no "Page not found" title. Keep `noindex` for real "not available" states only. |
| SEO-04 | should-fix | `/c/*?page=999`, `/suppliers?page=N`, `/collections/*?page=N` past the end | `apps/web/src/server/seo/metadata.ts:100-115`; `apps/web/src/app/(marketplace)/c/[category]/[[...sub]]/page.tsx:369` (past-end branch); `apps/web/src/app/(marketplace)/suppliers/page.tsx:49-58`; `apps/web/src/app/(marketplace)/collections/[slug]/page.tsx:45-51` | A page past the last result renders an empty state with 200. In production it would be indexable and self-canonical (`/c/garments-textiles?page=999` returned exactly that canonical), which makes it a soft 404 and invites crawling of endless page numbers. | When `page > totalPages`, return `notFound()`, or at least `noindex, follow` with the canonical set to the bare path. |
| SEO-05 | should-fix | `/c/*` with 0 products | `apps/web/src/server/services/catalog/home.ts:131-135`; `apps/web/src/server/seo/sitemap.ts:205-216`; `apps/web/src/app/(marketplace)/c/[category]/[[...sub]]/page.tsx:61-71` | 9 of the 49 category URLs in the sitemap have no public products (for example `/c/garments-textiles/polo-shirts`, whose description reads "0 products in Polo Shirts…"). In production these thin pages would be listed and indexed. | Leave categories with a public product count of 0 out of the sitemap and mark those pages `noindex, follow` (the count is already computed on the tree node). |
| SEO-06 | should-fix | every public route except `/p/*` | `apps/web/src/server/seo/metadata.ts:80-89`; homepage, `/c/*`, `/s/*`, `/suppliers*`, `/collections/*`, info and help pages | ADR-007 §3 requires an Open Graph image on every public route. Only product pages send `og:image`. The app has no site-wide default image, favicon or logo asset at all. Supplier logos, category images and collection banners exist but aren't used. | Add a default `og:image` (a brand asset or `opengraph-image.tsx`) in `publicMetadata`. Pass the supplier logo, category image or collection banner where one exists. |
| SEO-07 | should-fix | `/s/*`, `/suppliers`, `/suppliers/featured`, `/collections/*` | `apps/web/src/app/(marketplace)/s/[slugId]/page.tsx:196-238`; `apps/web/src/app/(marketplace)/suppliers/page.tsx:194-205`; `apps/web/src/app/(marketplace)/suppliers/featured/page.tsx:75-98`; `apps/web/src/app/(marketplace)/collections/[slug]/page.tsx:95-104` | The supplier Organization and four BreadcrumbList blocks are inline object literals. The unit-tested `supplierOrganizationJsonLd()` is never used, and the tested `breadcrumbJsonLd()` is skipped here. The output is correct today, but ADR-007's "builders in `server/seo/` with unit tests" guarantee (for example, no phone or email by type) doesn't cover the code that actually renders. | Replace the inline literals with `supplierOrganizationJsonLd` and `breadcrumbJsonLd`. |
| SEO-08 | should-fix | `/help/:article` | `apps/web/src/app/(marketplace)/help/[article]/page.tsx:70-87` | The visible breadcrumb has 4 levels (Home › Help Center › *Category* › Article), but the BreadcrumbList has 3 and leaves out the category. Google expects the markup to match the visible trail. | Make the two match. Either add the category crumb, or drop it from the visible trail, since `/help?category=` is noindex. |
| SEO-09 | should-fix | `/c/*?page=N`, `/suppliers?page=N`, `/collections/*?page=N` | `apps/web/src/app/(marketplace)/c/[category]/[[...sub]]/page.tsx:67-71`; `apps/web/src/app/(marketplace)/suppliers/page.tsx:60-66`; `apps/web/src/app/(marketplace)/collections/[slug]/page.tsx:46-52` | Pages 2 and later are self-canonical and indexable, but reuse page 1's title and description (for example "Garments & Textiles \| Tenzen.shop" on both). In production that gives duplicate titles across the pages. | Append " – Page N" to the title (and description) when N > 1. |
| SEO-10 | nit | `/` | `apps/web/src/app/(marketplace)/page.tsx:92-94` | The Tenzen Organization JSON-LD has no `logo`. ADR-007 §6 lists one, but no logo asset exists. | Add it once a brand asset exists (see SEO-06). |
| SEO-11 | nit | 404 for `/p/*`, `/s/*` | `apps/web/src/app/(marketplace)/p/[slugId]/not-found.tsx`, `apps/web/src/app/(marketplace)/s/[slugId]/not-found.tsx` | The 404 title is the bare "Tenzen.shop", while `/c/nope` and `/nope` show "Page not found \| Tenzen.shop". `generateMetadata`'s `notFoundMetadata("Product not found")` is not what gets rendered. | Fix together with SEO-02. Make sure the 404 boundary renders a "… not found \| Tenzen.shop" title. |
| SEO-12 | nit | `/suppliers` | `apps/web/src/app/(marketplace)/suppliers/page.tsx:49-58` | `canonicalFor` is a hand-copied version of `listingCanonical`. | Use `listingCanonical(PATH, directoryQuery(sp))`. |
| SEO-13 | nit | `/p/*`, `/s/*` | `apps/web/src/components/product/product-view.ts:15` | `/p/x-prd-5902` (lower case) returns 404 instead of a 308 to the canonical URL. | Parse the id case-insensitively and let the existing 308 normalise it. |
| SEO-14 | nit | `/sitemaps/collections.xml` | `apps/web/src/server/seo/sitemap.ts:238-241`; `apps/web/src/server/services/discovery-hub.ts:23` | Collection entries have no `<lastmod>`, and the segment is capped at `MAX_COLLECTIONS = 50`. | Add `updatedAt`. Use an uncapped query for the sitemap. |
| SEO-15 | nit | `/p/*` without a public price | `apps/web/src/server/seo/structured-data.ts:58-69` | Following the ADR, Product has no `offers` when there is no price. That is valid schema.org, but Google then needs offers, review or rating, so these products won't get a rich result. This is a known, accepted trade-off. | Optional: record it in KNOWN_ISSUES. |
| SEO-16 | nit | `/help/:article` | `apps/web/src/app/(marketplace)/help/[article]/page.tsx:31` | The title format "X \| Help Center \| Tenzen.shop" reaches 85 characters (`/help/verification-levels`). | Drop the middle " \| Help Center" when the full title is over about 60 characters. |
| SEO-17 | nit | `/legal/*`, `/help/*` | `apps/web/src/server/seo/sitemap.ts:117-118` | The legal pages are draft placeholders (D-19) and the seeded help articles are marked "DRAFT". Both are in the static and help segments, and would be indexable in production. | Before any production launch, make them noindex and keep them out of the sitemap until approved texts land. |
| SEO-18 | nit | `/p/*?utm_…` | `apps/web/src/app/(marketplace)/p/[slugId]/page.tsx:138` | Any query parameter gives `noindex` plus a canonical pointing to a different URL. That follows ADR-007 §4, but the two are conflicting signals for Google. | Optional: ignore tracking parameters (`utm_*`, `gclid`, `fbclid`) when deciding noindex. |
| SEO-19 | nit (hand-off) | `/sitemap.xml`, `/sitemaps/products-N.xml` | `apps/web/src/server/seo/sitemap.ts:144-167,175-180` | Each index request walks every product and supplier row just to count them, and chunk N re-reads all rows before it. This is fine at seed scale, and responses are edge-cached for an hour. | Performance lane to measure against the ADR-006 limit of 2 s per segment at 5,000 rows or more. A `count()` with the visibility `where` would replace the counting walk. |

## Out of scope / hand-offs
- **Google Merchant Center / Meta Commerce feeds:** deferred to after V1 by D-11. I confirmed there are no feeds and no `/feeds/*` route, so there is nothing to validate.
- **Core Web Vitals:** handed to `performance`. Every public page is rendered per request and queries the database (ADR-007 §1). LCP on product and category pages is affected by Neon cold starts and by images served through `/api/v1/files` (`max-age=300`). See also SEO-19.
- **SEO-02** also affects UX and accessibility (empty server HTML on 404s). Pass to `reviewer` and `ux-reviewer`.

SEO: BLOCKING=0 SHOULD_FIX=9

BLOCKING=0
