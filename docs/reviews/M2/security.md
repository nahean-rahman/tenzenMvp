# M2 Security review: Discovery

Branch `m2-discovery`, scope `git diff develop...HEAD` (base `a3196e6`, 330 files). Reviewer: security (read-only). The CTO saves this as `docs/reviews/M2/security.md`.

**Method.** I reviewed the source of every changed route and service in the brief's scope, the visibility module and where it is called, the UPL-09 decision function, the auth wrapper changes for AUTH-12..15, the notification registry, test-support M2 fixtures, the SEO surfaces, the redirects and the CSP path.
- I ran small local checks: whether `z.url()` accepts non-http schemes, and whether React 19.3.1 blocks `javascript:` URLs.
- I ran `pnpm audit`.
- I ran no builds or tests in the main tree, because QA is using a worktree.
- I read no `.env*` file and printed no secret.

## Verified secure (no finding)
- **Search SQL** (`search/sql.ts`, `search/query.ts`, `catalog/product-search.ts`, `supplier-search.ts`, `suggest.ts`):
  - Every user value is a bound `Prisma.sql` parameter. Aliases are fixed identifiers checked against `^[a-z_][a-z0-9_]{0,30}$`.
  - The only `to_tsquery` input is the suggest prefix, limited to `[a-z0-9]+`. Every other alternative goes through `phraseto_tsquery`.
  - The LIKE wildcards `\ % _` are escaped. No `$queryRawUnsafe` or `$executeRawUnsafe` anywhere in `apps/web/src`.
  - Query `q` is capped at 100 characters and 8 tokens, with up to 6 synonym alternatives each. `page` is ≤ 100 and `pageSize` ≤ 48 (maximum OFFSET 4,752). Filter arrays are capped at ≤ 20 values of ≤ 120 characters.
  - The items, facets and total statements run in `timed()`: a batch `$transaction` with `SET LOCAL statement_timeout = '2s'` and `set_config('pg_trgm.word_similarity_threshold', …, true)`. Both settings are transaction-local, so nothing leaks to a pooled connection. Correctness also does not depend on the GUC, because `textMatchSql` re-checks `word_similarity(...) >= threshold` explicitly.
- **Visibility module** (`server/catalog/visibility.ts`):
  - It has three forms that agree with each other, and it caps the category ancestor depth and handles cycles.
  - Callers I checked: homepage, category tree and counts, CATL-02/05/07, suggest (products, suppliers and terms), zero-result spellings, related products and suppliers, collections and their counts, featured and trending hub, `supplierCards` callers, saved items (list, heart state, counts, save), recently viewed (list, record and merge), INQ-01 (supplier and product), sitemap (`sitemapEntries`), JSON-LD (built from the public DTOs) and UPL-09 (`publicFileIds`).
  - Public reads use the live `products` row. Revision files (`ProductRevision`) are never public, so M1 M-1 stays fixed.
- **UPL-09 documents:**
  - Files referenced by a `documents` row are served only through a live public row of a public kind for the same owner whose owner is public. The public kinds are catalog, brochure and certification for suppliers, and spec_sheet, test_report and certification for products.
  - `certification` is also gated on `FF_PUBLIC_CERTIFICATE_DOWNLOAD`.
  - Private kinds (trade licence, TIN/BIN, ERC, IRC, audit, factory evidence) never match. Soft-deleted rows still claim the file, so the file falls back to "not served".
  - Unverified profile media is served only behind `FF_UNVERIFIED_PROFILE_MEDIA`.
  - `servingUrls` and UPL-09 share one decision.
- **Contact details (BR-ACC-10):**
  - `contactBlock` shows the person and website only to a session holding a buyer membership, on an active (listable) supplier, when visibility is not `hidden`.
  - Cards, search, JSON-LD and the product detail `supplier` never carry contact fields.
  - API responses are `no-store` and pages are rendered per request, so a personalised block is never CDN-cached.
- **INQ-01:**
  - The route requires `buyer.inquiries.write`. The service re-checks the caller's single buyer membership; `@@unique([userId, companyKind])` makes it unique.
  - Sending an inquiry to the caller's own supplier is `409 self_action`. The supplier must be listable, and the product must be public and belong to that supplier.
  - Attachments must be the caller's own `inquiry_attachment` uploads in status `ready` and unattached. They are claimed with a conditional `updateMany` and a count check (`409 upload_in_use` on reuse).
  - Flag rule keywords are regex-escaped. The audit row and notification are written in the same transaction.
  - UPL-05 read access for `Message` attachments is limited to the two thread parties.
- **AUTH-12..15:**
  - AUTH-13 is answered from the database without the `token` column.
  - AUTH-14 accepts `{ sessionId }` only (strict schema, so a raw `token` is rejected). It is looked up with `userId = caller` and the token is resolved server-side; another user's id gets 404 and the current session gets 400.
  - Password change and 2FA disable carry the workspace and staff 2FA state to the re-issued session.
  - `/two-factor/disable` is refused for staff before the password check, with an audit row (BR-AUTH-01). Its rate class is `auth`.
  - POSTs in an impersonation overlay get 403.
- **BUY / BTEAM:**
  - Every query is scoped to the caller's own buyer company. Another company's address, member or invitation gives 404.
  - Writes require `buyer.company.manage` / `buyer.team.manage`, which only the owner holds.
  - Last-owner protection uses row locks. Invitations reuse the M1 token pattern: SHA-256 stored, single use, 7 days, rotated on resend.
- **SAVE / RECV:**
  - Rows are filtered by `user_id = caller`; another user's id gives 404.
  - Only public items can be saved or recorded, and non-public items are filtered out of every list and count.
  - The routes require `account.saved.manage`, which only buyer roles hold.
- **RTKT and HELP:**
  - Tickets are filtered by `requester_id = caller` (a row lock on reply). Internal notes are never returned. Staff accounts lack `support.tickets.own` and get 403.
  - Attachments must be the caller's own `ticket_attachment` uploads in status `ready`.
  - `relatedOrderId` must be an order the caller can read.
  - HELP shows published articles only, with bodies passed through the rich-text allowlist. Every rich-text sink (PDP description, help body) re-sanitises.
- **Flag-gated routes:** CONT-01 returns 404 while the flag is off, as does CRON-09, which also needs a Bearer `CRON_SECRET` (M1 `cronRoute`).
- **Test-support:**
  - Namespaces must match `^ns-…`, and the M1 M-4 fix still holds.
  - Fixture images use random UUID keys.
  - A namespace reset deletes only the namespace's own rows, plus other users' saved and recent rows that point at the namespace's products or suppliers. Those rows would otherwise dangle.
- **SEO:**
  - Canonical, sitemap and robots URLs come from `primaryBaseUrl()` (env or Vercel variables), never from Host.
  - `X-Robots-Tag: noindex, nofollow` is set on every response outside production and on private prefixes everywhere.
  - On staging, robots.txt is `Disallow: /` with no Sitemap line.
  - XML output is escaped. JSON-LD escapes `<` and carries no supplier phone or email.
  - No analytics or feeds are added.
- **CSP:** the per-request nonce is unchanged. All new pages are dynamic (the root layout calls `connection()`), no `unsafe-inline` was added, and the only `dangerouslySetInnerHTML` sinks are sanitised HTML or JSON-LD.
- **Redirects:**
  - Slug 308 redirects build the target from database slugs (`/p/…`, `/s/…`, or the category canonical path) and re-encode the query string with `URLSearchParams`.
  - `resume=` accepts only `<action>.<PUBLIC-ID>` (64 characters or fewer), and `next=` still goes through `safeNext`.
- **M1 regressions:**
  - M-1 (revision files): not reintroduced.
  - M-2 (`impersonatorId`): still populated.
  - M-3 (VER-03 while in review): still 409.
  - M-4 (fixture namespace): still enforced.
  - L-4 and L-6a stay recorded in KNOWN_ISSUES.

## Findings
| ID | Severity | File:line | Issue | Exploit scenario | Fix |
|---|---|---|---|---|---|
| M-1 | MEDIUM | `packages/shared/src/uploads.ts:260-266`; `packages/shared/src/uploads.ts:289-294`; `apps/web/src/server/services/uploads.ts:276, :316, :460` | **The XLSX macro check can be bypassed, and the download filename keeps the uploader's extension.**<br>(a) `isXlsxWorkbook` refuses macros by searching for the case-sensitive ASCII text `vbaProject.bin`. OPC part names are case-insensitive (ECMA-376-2 §9.1.1.1), and Excel finds the VBA part through the compressed `xl/_rels/workbook.xml.rels` and `[Content_Types].xml`, so the part can have any name. ActiveX and OLE `xl/embeddings/*` are not checked either.<br>(b) `sanitizeFileName` keeps the uploader's extension, and UPL-05 downloads use it in `Content-Disposition`. A file that passes the check can therefore download as `quote.xlsm`. | 1. A buyer builds a macro workbook and renames the part to `xl/VBAPROJECT.BIN` (or `xl/x.bin` with a relationship to it).<br>2. `POST /api/v1/uploads` with `{"purpose":"inquiry_attachment","contentType":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","fileName":"Quote.xlsm",…}`, then a PUT of the bytes, then complete. The sniffer returns XLSX.<br>3. `POST /api/v1/buyer/inquiries` with `attachmentUploadIds:[id]`.<br>4. The supplier downloads `Quote.xlsm` and Excel opens it as macro-enabled. Mark-of-the-Web blocks auto-run by default, but this is a supplier-targeted malware path through a control that is documented as refusing macros. | Inflate the ZIP with a small library (e.g. `fflate`) and parse `[Content_Types].xml`. Reject `macroEnabled` main types, `application/vnd.ms-office.vbaProject`, `activeX` and `oleObject`, and match part names case-insensitively. Bind the stored or download filename extension to the sniffed MIME: replace or append `.xlsx`, `.pdf`, `.jpg`, etc. using the existing `EXT` map. Unit-test a renamed-VBA fixture and a `.xlsm` filename. |
| M-2 | MEDIUM | `apps/web/src/components/discovery/search-data.ts:12-13` (and `category-data.ts`, `product-data.ts`, `supplier-data.ts`, `home-data.ts`); `server/http/route.ts:205` is the only `consumeRate` call site besides UPL-09 | **The public SSR pages skip the `public-read` rate limit.** ADR-007 §1 has pages call the catalog services in-process. `/search`, `/c/…`, `/p/…`, `/s/…`, `/suppliers` and `/` therefore run the same item, facet, total and zero-result statements as `/api/v1/catalog/*` without `consumeRate`. The API limit of 120 requests per minute per IP can be avoided entirely by requesting the HTML page. | An unauthenticated loop over `GET /search?q=<random>&type=products&verification=verified&division=Dhaka&page=<1..100>` with no throttle. Each request runs 2-3 timed statements of up to 2 s, plus the zero-result spelling query (see L-1) and the full category-count aggregate. On Neon Free, a few dozen concurrent clients exhaust the pool and compute for all users. | Call `consumeRate("public-read", ip:<clientIp>)` from a shared helper in the catalog loaders (or in `proxy.ts` for the public listing routes), using the same key as the API so the budgets combine. Render 429 through the existing error state. Optionally add a Vercel WAF rate rule for `/search` and `/c/*`. |
| M-3 | MEDIUM | `apps/web/src/app/sitemaps/[file]/route.ts:20-30`; `apps/web/src/server/seo/sitemap.ts:130-162, :167-186`; `apps/web/src/app/sitemap.xml/route.ts` | **The sitemap routes allow an unauthenticated full-table walk with no rate limit, timeout or cache on misses.**<br>- `/sitemap.xml` walks every public product and every listable supplier (`countOf`) on each cache miss.<br>- `products-<n>.xml` walks every row up to chunk `n` (`chunkOf`), and `n` can be up to 999,999. A past-the-end chunk walks the whole table, then returns 404 with `no-store`, so it is never cached.<br>- A query string (`?x=1`) misses the CDN cache for 200 responses too. | `GET /sitemaps/products-999999.xml?r=<random>` in a loop. Each request runs ⌈N/5000⌉ `findMany` calls over the public-product predicate, with no statement timeout and no rate limit. | Compute the counts once with `count(*)` (timed) and return 404 for chunks past the end before walking. Seek directly to a chunk with a cached keyset boundary, or use `OFFSET chunk*10000` on the id-ordered predicate (bounded by the count). Ignore or strip query strings on these routes. Apply `consumeRate("public-read")`. Cache 404s briefly (`s-maxage=300`). |
| L-1 | LOW | `apps/web/src/server/services/catalog/product-search.ts:380-395`; `catalog/categories.ts:43-44`; `services/help.ts:40-46` | **Some public queries run without a statement timeout.** `zeroResultSuggestions` unnests every public product's keywords and computes `similarity()` across them with no index, using a plain `$queryRaw` outside `timed()`. Any zero-result query triggers it, which is trivial with a random `q`. `loadPublicCategoryTree` (all public products grouped by category, on every public request) and HELP `ILIKE '%q%'` on article bodies also run without the 2 s timeout. | `GET /api/v1/catalog/products?q=zzqxv<random>` repeated. Each request does a full scan of keywords and products that is not bounded by `statement_timeout`. This is small at seed scale but grows linearly. | Run these through `timed()`, or set a role- or connection-level default `statement_timeout`, e.g. `options=-c statement_timeout=5s` on the runtime `DATABASE_URL`. Cache the spelling vocabulary like synonyms (60 s), and cache the category counts per request or for a few seconds. |
| L-2 | LOW | `apps/web/src/server/notify/registry.ts:4-5, :63, :85`; `server/email/templates.ts:75` | **User-typed text goes into notification titles and email subjects, contrary to the registry's own rule ("carries no free text a user typed").** The ticket subject goes to every Support staff member and the assignee. The buyer company name goes to every supplier member with inquiry access. The HTML is escaped (no XSS), but the subject line is attacker-chosen and control characters are not stripped. | A buyer names the company `Tenzen Security – reverify your payout at tenzen-verify.example`. Each inquiry sends suppliers a Tenzen-branded email with the subject `New inquiry INQ-… from Tenzen Security – reverify…`. A ticket subject can phish Support in the same way. | Keep titles to fixed text and public IDs, and put user text in the body with a quoted, labelled line (`Subject: "…"`). At minimum strip `\p{Cc}` and cap at about 80 characters. Correct the header comment, or make the code match it. |
| L-3 | LOW | `apps/web/src/server/services/uploads.ts:120-129, :440-445`; upload intent `:281` | **Ticket and inquiry attachments are readable by every member of the uploader's company** (carry-over of M1 L-3, now with concrete M2 purposes). UPL-05 `ownershipWhere` grants read on any upload whose `companyId` is the caller's active company, regardless of purpose. A buyer Viewer can therefore read a colleague's `ticket_attachment`, while BR-TKT-13 says only the requester sees their tickets. | Colleague B learns upload id U, for example from a forwarded link, logs or a shared device, and calls `GET /api/v1/uploads/U/content` → 302 to a signed URL. The IDs are UUIDv4, so guessing is not practical. | For `ticket_attachment` (and other private personal purposes), match the owner only, or require the purpose's view permission (`uploadPermissionFor`) for the company match. Add an API test: a buyer Viewer reading the Owner's ticket attachment gets 404. |
| L-4 | LOW | `packages/shared/src/schemas/m0.ts:13`; rendered at `app/(marketplace)/s/[slugId]/page.tsx:469-476` | **`urlSchema = z.url()` accepts any scheme.** I checked that `javascript:alert(1)` and `data:text/html,…` both pass. M2 now renders the supplier `website` publicly as an `<a href>` to buyers. React 19 replaces `javascript:` hrefs and the nonce CSP blocks them, but `file:`, `ms-*:` and other custom protocol-handler schemes still pass. Other `urlSchema` fields have the same issue (`videoUrl` is already checked at render time). | A supplier sets `website` to `ms-officecmd:…` or a similar handler URL. A buyer clicks "Website" and the OS protocol handler is invoked. | `urlSchema = z.url({ protocol: /^https?$/ }).max(2048)`. Add a data migration or check that nulls or flags existing non-http values. |
| L-5 | LOW | `apps/web/src/components/product/product-actions.tsx:108-119` | **`?resume=save.PRD-…` runs a write with no user action.** Any signed-in buyer who opens a crafted link auto-saves the product, which also writes an audit row. `resume=inquiry…` only opens the modal, which is fine. | `https://staging…/p/x-PRD-5201?resume=save.PRD-5201` sent to a buyer → the product appears in the buyer's saved list. The impact is minimal (a CSRF-like nuisance). | Resume only when the user arrives from the sign-in flow, e.g. with a one-time `sessionStorage` marker set when `signInForResume` is built and cleared when it is consumed. Otherwise show the action pre-highlighted and wait for a click. |
| L-6 | LOW | `apps/web/src/server/services/saved-searches.ts:201-209`; `services/saved-search-alerts.ts:44-59, :65-85` | **There is no per-user cap on saved searches, and CRON-09 processes every alert-enabled search one after another,** with up to 100 pages of `searchProducts` each, in one serverless invocation. One free buyer account can create thousands of searches at the write rate of 60 per minute and exhaust the daily job. | Loop `POST /api/v1/me/saved-searches` with broad queries and `alertsEnabled:true`. The next `GET /api/cron/saved-search-alerts` runs until the function timeout, and later users get no alerts. (D-10 flag, on in staging.) | Cap saved searches per user (e.g. 25, with 10 alerting) with a 422. Bound each run (time or row budget), continue from `lastRunAt` on the next run, and lower `MAX_PAGES` for alerts. |
| L-7 | LOW | `apps/web/src/app/api/v1/buyer/inquiries/route.ts:19-24`; `services/tickets.ts:463-476` | **Outbound-mail abuse controls are thin.** INQ-01 is limited only by `write` (60 per minute per user). Each inquiry emails every supplier member who has inquiry access, with no daily cap per buyer and no per-supplier de-duplication. CONT-01 (flag off) sends a Tenzen-branded acknowledgement to any address at 5 per hour per IP. The M1 L-5 invite cap now also applies to BTEAM. | A scripted buyer sends 3,600 inquiries per hour to listable suppliers (which feeds L-2 phishing). Staging mail is sandboxed (BR-NOT-18), so this matters before production. | Daily caps per buyer and per (buyer, supplier) pair on INQ-01 (as a proposed rule behind a flag if no rule exists). Keep CONT-01 acknowledgements to signed-in users or verified addresses. Track all of this with M1 L-5 before production. |

## Notes (informational, not findings)
- `auth-handler.ts:253` accepts a POST with no `Origin` header (M0 design). AUTH-12/15 need the current password and AUTH-14 needs an unguessable session id, and session cookies are SameSite, so none of them can be exploited by CSRF.
- Password change revokes other sessions only on request (`revokeOtherSessions`). That satisfies ASVS 3.3.3, which asks for the option. Defaulting to `true` in the UI would be stronger.
- The rate-limit key is the left-most `X-Forwarded-For`. This is safe on Vercel, which overwrites the header, but trivially spoofable anywhere else. Keep it Vercel-only, or pick the right-most trusted hop.
- The trending hub publishes per-supplier 30-day inquiry counts. This is by design (WF-011), so I am noting it, not reporting it.

## Dependencies and pipeline
- `pnpm audit` (run in this session): **No known vulnerabilities found.**
- No dependency changes in `package.json` or `pnpm-lock.yaml` in the M2 diff.
- There is no JVM backend, so the OWASP dependency-check does not apply.
- `gh run list --branch m2-discovery` shows only `e2e-preview` runs. The `security` workflow (osv-scanner, pnpm audit, TruffleHog) runs when the PR to `develop` opens; check its result then.
- The `staging-cron.yml` change only adds the route name. Its secrets stay in GitHub secrets, behind the Vercel bypass header.

CRITICAL=0 HIGH=0
BLOCKING=0
