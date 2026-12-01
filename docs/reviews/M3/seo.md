# SEO review: M3 Quoting (branch `m3-quoting` @ e493f18)

I found no blocking issues. The new public route `/rfq/new` is `noindex, nofollow` in every environment. It has a sensible title, no canonical, no JSON-LD, and it is not in the sitemap. Every M3 portal route (`/buyer/*`, `/supplier/*`, `/admin/*`) is noindex through the private-path prefixes, which M3 left unchanged. Staging is still noindex in all three places. The M2 public pages keep their titles, canonicals, Open Graph tags and JSON-LD after the new CTAs were added. The sitemap is unchanged. One thing should be fixed before production: the parameterised `/rfq/new?...` links create one crawlable, noindex URL per supplier and category. I also found 3 nits.

## How I checked
- **Code:** I read the M3 diff against `origin/develop` for every public file. That covers `(marketplace)/page.tsx`, `c/[category]/[[...sub]]`, `search`, `collections/[slug]`, `s/[slugId]`, the new `rfq/new/page.tsx`, the shell header, menu, footer and `nav-config.ts`, and `components/shell/session.ts`. I also read ADR-007 including the §8 amendment (T3-07) and `docs/reviews/M3/scope.md` (D4, C4).
  - M3 does not touch `robots-noindex.ts`, `app/robots.ts`, `proxy.ts`, `server/seo/*`, `app/sitemap.xml`, `app/sitemaps/*`, the root or marketplace layouts, or the PDP page (`git diff origin/develop...HEAD` is empty for all of them).
- **Production rules:** `robotsHeader(path, {APP_ENV:"production"})` (run through tsx) returns `noindex, nofollow` for `/buyer/rfqs/new`, `/buyer/quotations`, `/supplier/rfqs`, `/admin/rfqs` and `/support`. It returns `null` for `/rfq/new` (see SEO-M3-01).
- **Running app:** I built a production server in a temporary detached worktree on port 3879 (`next build` + `next start`, with `APP_ENV=test` and `APP_BASE_URL=http://localhost:3879`) against a fresh, seeded throwaway database (`scripts/with-db.mjs`).
  - I fetched these with a Googlebot user agent: robots.txt, the sitemap index and all 6 segments, `/`, 2 categories, a PDP, a supplier profile, a collection, `/suppliers`, `/search?q=cotton`, a zero-result search, `/rfq/new` (bare, `?supplier=SUP-1002`, and `?q=…&category=…&quantity=…&destination=…&utm_source=x`), and 8 M3 portal routes.
  - For each one I checked status, `X-Robots-Tag`, the robots meta, title count, canonical, Open Graph tags, JSON-LD types, hreflang, the h1 count, and every `<a>`/`<form>` that targets `/rfq/new` or `/buyer/rfqs/new`, including whether it sits inline or in a streamed `<div hidden id="S:…">`.
  - The server has been stopped, the worktree removed, and the database dropped (with-db exited 0). I made no edits outside this report.

## What passed (verified)
- **Staging noindex is intact:**
  - robots.txt is `User-Agent: * / Disallow: /` with no `Sitemap:` line
  - every probed response carries `X-Robots-Tag: noindex, nofollow`
  - every page has `<meta name="robots" content="noindex, nofollow">`
- **`/rfq/new`:**
  - All three variants return 200 with 1 title, "Post an RFQ | Tenzen.shop", from `privateMetadata` (`app/(marketplace)/rfq/new/page.tsx:10`). That gives `noindex, nofollow` in **every** environment, production included (`server/seo/metadata.ts:17`).
  - No canonical, Open Graph tags or JSON-LD. One h1 ("Sign in to post an RFQ"), server-rendered.
  - Query parameters create no indexable variant: each variant is noindex.
  - Only `supplier`, `category`, `q`, `quantity` and `destination` are forwarded to the wizard, each capped at 200 characters; `utm_source` is dropped (`page.tsx:17-26`).
  - Signed-in users get a server-side redirect, so crawlers (guests) always see the same prompt.
- **M3 portal routes:**
  - `/buyer/rfqs`, `/buyer/rfqs/new`, `/buyer/quotations`, `/buyer/inquiries`, `/supplier/rfqs`, `/supplier/quotations`, `/admin/rfqs` and `/admin/quotations` return a 307 to sign-in with `X-Robots-Tag: noindex, nofollow`.
  - Their titles make sense: "My RFQs", "Create RFQ", "Quotations", "Inquiries", "RFQ Opportunities", "RFQ Monitoring | Admin Console", "Quotation Monitoring | Admin Console", each with "| Tenzen.shop".
  - The supplier portal pages use `privateMetadata`. The buyer and admin pages use a plain `title`, see SEO-M3-04.
- **Robots rules:** `PRIVATE_PATH_PREFIXES` (`/buyer`, `/supplier`, `/admin`, `/support`, `/auth`, …) and the production robots.txt builder are unchanged.
- **Sitemap:** the index still has 6 segments: static 16, categories 40, products-0 39, suppliers-0 14, help 13, collections 2. There are no `/rfq`, `/buyer`, `/supplier/`, `/admin` or quotation/inquiry URLs. The 4 RFQ and quotation help articles (for example `/help/posting-an-rfq`) are M2 content, not new in M3. `server/seo/sitemap.ts` is unchanged.
- **M2 public pages after the new CTAs:**
  - `/`, `/c/garments-textiles/knitwear`, `/c/packaging/corrugated-cartons`, the PDP `…-PRD-5902`, `/s/ananta-apparels-SUP-1002`, `/collections/eco-jute-essentials` and `/suppliers` each have exactly 1 title and 1 h1, a self canonical built from `APP_BASE_URL`, full Open Graph tags (title, description, url, type, image, image:alt), and 0 hreflang.
  - The JSON-LD is as in M2: Organization on home; BreadcrumbList on categories, collections and `/suppliers`; Product + AggregateOffer + BreadcrumbList on the PDP; Organization + PostalAddress + BreadcrumbList on the supplier profile.
  - `/search?q=…` stays `noindex` with the canonical `?q=…&type=products`.
- **CTAs are server-rendered links, not client-only content.**
  - Inline in the server HTML: header "Post RFQ" `/rfq/new`, footer "Post an RFQ" `/rfq/new`, category "Post RFQ" `/rfq/new?category=<slug>`, collection `/rfq/new`, search `/rfq/new?q=<q>` and the zero-result `/rfq/new`, and supplier "Request Custom RFQ" `/rfq/new?supplier=SUP-…` (`/buyer/rfqs/new?…` when signed in).
  - PDP "Request Quote" is a `<button>` that opens the inquiry modal (M2 D3), so it adds no URL.
  - The home RFQ band is a GET `<form action="/rfq/new">` (crawlers do not submit it). It is streamed, see SEO-M3-03.
  - Whether a CTA shows depends on `getMarketplaceViewer()` (cached per request). Pages were already rendered per request (ADR-007 §1), so this adds no new cache variation.
- **No new feeds, GA4 or Meta code**, and no new `/feeds/*` route (D-11).

## Findings

| ID | Severity | Route | File:line | Evidence | Fix |
|---|---|---|---|---|---|
| SEO-M3-01 | should-fix | `/rfq/new?supplier=…`, `/rfq/new?category=…`, `/rfq/new?q=…` (linked from `/s/*`, `/c/*`, `/search`) | `apps/web/src/app/(marketplace)/s/[slugId]/page.tsx:359`; `apps/web/src/app/(marketplace)/c/[category]/[[...sub]]/page.tsx:269`; `apps/web/src/app/(marketplace)/search/page.tsx:247`; `apps/web/src/robots-noindex.ts:16-29` | Every indexable supplier profile and category page now has a followable link to its own `/rfq/new?supplier=SUP-…` or `?category=<slug>` URL. Search adds one `?q=` variant per query. In production `/rfq/new` is not a private path (`robotsHeader("/rfq/new", prod)` → `null`), so robots.txt allows it and only the page meta says noindex. The result is one crawlable, noindex sign-in prompt per supplier and per category (54 at seed scale; thousands at launch scale), which wastes crawl budget for no indexable content. ADR-007 §4 treats auth routes as never indexed, and `/rfq/new` is functionally an auth prompt, yet `/auth/*` is disallowed and sends the header while `/rfq/new` does neither. Staging is not affected (everything is disallowed). | Add `/rfq` to `PRIVATE_PATH_PREFIXES`. Production robots.txt then disallows `/rfq/` and the proxy sends `X-Robots-Tag: noindex, nofollow`, the same as `/auth/sign-in`, which is already linked from every header. Extend `robots-noindex.test.ts` to cover it. An alternative that also works is `rel="nofollow"` on the parameterised CTA links, following the precedent of the PDP currency link (`p/[slugId]/page.tsx:656`). |
| SEO-M3-02 | nit | `/rfq/new` | `apps/web/src/app/(marketplace)/rfq/new/page.tsx:10`; `e2e/` | No test asserts that `/rfq/new` stays noindex in production. The e2e specs that touch `/rfq/new` (`e2e/shell/header.spec.ts`, `e2e/marketplace/wf-00x…`, `e2e/buyer/wf-014-015-rfq-create.spec.ts`) check navigation only. On staging the root layout forces noindex anyway, so a regression that dropped `privateMetadata` would go unnoticed until production. | Add a unit assertion on the page's `metadata.robots` (`{index:false, follow:false}`), or fold it into the SEO-M3-01 test. |
| SEO-M3-03 | nit (hand-off: performance) | `/` | `apps/web/src/app/(marketplace)/page.tsx:218-220`, `:451-453` | `<Suspense fallback={null}><RfqBand/></Suspense>` existed in M2 but rendered nothing while the switch was off. Now the band streams out of order: in the server HTML it sits in `<div hidden id="S:2">` after the footer and is swapped into the empty `<template id="B:2">` between `home-trust` and `home-sell` by the inline streaming script. The content still reaches crawlers in the same response, but the band is inserted with no reserved space above `home-sell` and the footer. It is below the fold at 375 px and 1280 px, so CLS should be about 0 unless the user has already scrolled. | Render `RfqBand` without its own Suspense boundary (`loadHomeFlags` and `getMarketplaceViewer` are cached per request and fast), or give it a fixed-height fallback. Performance is measuring CLS, so I am not duplicating that here. |
| SEO-M3-04 | nit | `/buyer/rfqs*`, `/buyer/quotations`, `/buyer/inquiries*`, `/admin/(console)/rfqs*`, `/admin/(console)/quotations*`, `/admin/(console)/inquiries*` | e.g. `apps/web/src/app/buyer/rfqs/page.tsx:8`, `apps/web/src/app/buyer/rfqs/[rfqId]/page.tsx:8`, `apps/web/src/app/admin/(console)/rfqs/page.tsx:7` | The new buyer and admin pages set a plain `{ title }` and so have no page-level robots meta in production. The supplier pages and `/buyer/rfqs/new` use `privateMetadata`. They are still noindex in production through `X-Robots-Tag` and the robots.txt `Disallow` (private prefixes), and the pattern matches the M2 buyer pages (`/buyer/saved`), so nothing is exposed. The buyer detail titles are generic ("RFQ", "Inquiry") with no id. | For consistency, use `privateMetadata("…")` on new portal pages. Optional: a `generateMetadata` title with the RFQ- or INQ- id. |

## Carry-over (M2)
- **M2 SEO-01…SEO-16 and SEO-18:** fixed in the M2 fix loop (code references are in `apps/web/src`). This run re-observed SEO-05 (the category segment now has 40 URLs, previously 49) and SEO-06 (`og:image` on every probed public page). I did not re-audit the rest because M3 does not touch that code.
- **SEO-17** (draft legal and help pages indexable in production): still open in KNOWN_ISSUES as a production-launch blocker. No change in M3, and there is no staging impact.
- **SEO-10** (no Tenzen Organization `logo`) and **SEO-15** (no `offers` without a public price; accepted trade-off): unchanged.
- **SEO-19** (sitemap counting walk): performance lane, unchanged.
- **"N5" `Vary` headers on UPL-09:** this is the performance report's Perf N5, not an SEO item (scope C4). Still open as a nit in KNOWN_ISSUES, with no M3 action.

## Out of scope / hand-offs
- **Core Web Vitals:** the performance reviewer is measuring them. The only layout risk from the new CTAs is SEO-M3-03; every other CTA is rendered inline on the server.
- **Merchant / Meta feeds:** deferred after V1 (D-11). None exist.

## Fixes (T3-37)
- SEO-M3-01 and SEO-M3-02: `/rfq` added to `PRIVATE_PATH_PREFIXES` (robots.txt `Disallow: /rfq/`, noindex in every environment), unit tests for `/rfq/new` and `/rfq/new?supplier=…` in production and for `/rfqs` staying public. Commit `2d754cc`.
- SEO-M3-03: passed to the performance review (below the fold).
- SEO-M3-04: portal routes stay covered by the response header and robots.txt; no change.

SEO: BLOCKING=0 SHOULD_FIX=1
BLOCKING=0
