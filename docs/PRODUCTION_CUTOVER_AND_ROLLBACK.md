# Production cutover and rollback

Owner: release-manager / devops-engineer. Written 18 Dec 2026.

- **Phase 1 (this launch):** Tenzen goes live on the subdomain **app.tenzen.shop**. The WordPress site on tenzen.shop and www.tenzen.shop stays exactly as it is.
- **Phase 2 (PLAN ONLY, do not execute):** a later move of Tenzen from app.tenzen.shop to tenzen.shop and the retirement of WordPress. It needs its own founder decision, a new version of this document and its own "go" from the founder.

DNS changes are founder-only (CLAUDE.md hard limits). Agents only read DNS. The release itself follows [PRODUCTION_DEPLOYMENT_RUNBOOK.md](PRODUCTION_DEPLOYMENT_RUNBOOK.md); nothing here runs before the founder replies "deploy now" ([FINAL_PRODUCTION_CHECKLIST.md](FINAL_PRODUCTION_CHECKLIST.md) §5).

## Phase 1: app.tenzen.shop, WordPress untouched

### 1.1 Current DNS (read-only, 18 Dec 2026)
Read with `dig @1.1.1.1` and the Cloudflare authoritative servers on 18 Dec 2026, and by the infra review over DNS-over-HTTPS.

| Name | Type | Value | Notes |
|---|---|---|---|
| tenzen.shop | NS | `ignat.ns.cloudflare.com`, `miki.ns.cloudflare.com` | the zone is on **Cloudflare** |
| tenzen.shop | A | `168.144.111.243` (TTL 300) | WordPress host; not a Cloudflare proxy IP, so DNS only |
| www.tenzen.shop | A | `168.144.111.243` | no CNAME |
| **\*.tenzen.shop** | A (wildcard) | `168.144.111.243` | every undefined name resolves to WordPress |
| app.tenzen.shop | A | `168.144.111.243` (via the wildcard, TTL 300) | **today app.tenzen.shop shows WordPress** |
| tenzen.shop | MX | `route1/2/3.mx.cloudflare.net` | Cloudflare Email Routing |
| tenzen.shop | TXT | `v=spf1 include:_spf.mx.cloudflare.net ~all`; `brevo-code:…` | the only SPF record on the root |
| _dmarc.tenzen.shop | TXT | `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com` | |
| DKIM | CNAME/TXT | `brevo1/brevo2._domainkey` (Brevo), `cf2024-1._domainkey` (Cloudflare) | no `resend._domainkey` |
| CAA | — | none | any CA may issue, so Vercel's certificate works |

### 1.2 What changes and what does not
| Name | Change |
|---|---|
| tenzen.shop (A), www (A) | **none** |
| `*.tenzen.shop` wildcard | **none** |
| MX, root SPF TXT, DMARC, Brevo and Cloudflare DKIM, `brevo-code` | **none** |
| `app` | **add** one CNAME (§1.3) |
| `_vercel` | add one TXT **only if** Vercel asks for ownership verification |
| `notify` e-mail records | add the Resend records on the `notify` subdomain (runbook §6); none on the root |

### 1.3 The record to add
In Cloudflare → tenzen.shop → DNS → Records → Add record:

| Field | Value |
|---|---|
| Type | `CNAME` |
| Name | `app` |
| Target | **the value Vercel shows** for app.tenzen.shop in project `tenzen-mvp` → Settings → Domains (normally `cname.vercel-dns.com`; Vercel may show a project-specific target such as `<hash>.vercel-dns-0xx.com`; use exactly what it shows) |
| Proxy status | **DNS only (grey cloud)** |
| TTL | Auto |

Why DNS only: Vercel terminates TLS and issues the certificate itself; a Cloudflare proxy (orange cloud) would interfere with certificate issuance, add a second CDN, and change the client IP and forwarded-host headers that the app's per-IP rate limits and Origin checks use.

**Why the explicit record overrides the wildcard for that one name only.** A DNS wildcard (`*.tenzen.shop`) answers only for names that have no records of their own (RFC 4592). Once `app.tenzen.shop` has a CNAME, resolvers get that CNAME for `app`, and the wildcard keeps answering for every other undefined name. Root, `www` and all other subdomains continue to point at WordPress. (Side effect: names below `app`, such as `x.app.tenzen.shop`, stop matching the wildcard. Nothing uses them.)

### 1.4 Vercel domain and verification
Order: Standard Protection first (runbook §2.1), then the domain, then the DNS record.
1. Vercel → project `tenzen-mvp` → Settings → Domains → Add → `app.tenzen.shop` → environment **Production**.
2. Vercel shows the required record. Copy the CNAME target into §1.3.
3. If Vercel reports the domain is in use elsewhere and asks for verification, it shows a `_vercel` TXT record: add it in Cloudflare (DNS only) exactly as shown. Today `_vercel.tenzen.shop` has no TXT (only the wildcard A).
4. Wait for "Valid Configuration". Vercel then issues the certificate automatically (Let's Encrypt; no CAA record blocks it).
5. Optional: under Domains, redirect the production `*.vercel.app` alias to `app.tenzen.shop` (sign-in only works on `APP_BASE_URL`).

### 1.5 SSL and security headers
- The certificate is issued and renewed by Vercel. Check: `curl -vI https://app.tenzen.shop/ 2>&1 | grep -E "subject:|issuer:|expire"`.
- The app sends HSTS `max-age=63072000; includeSubDomains` (no `preload`) on staging and production (`apps/web/src/security-headers.ts`). Sent by app.tenzen.shop, it covers only app.tenzen.shop and its subdomains, never the parent tenzen.shop (RFC 6797), so WordPress is not affected. Do not add `preload` while WordPress runs on the parent.

### 1.6 Auth and cookies on app.tenzen.shop
- `APP_BASE_URL=https://app.tenzen.shop` makes it the Better Auth `baseURL` and the first trusted origin (`apps/web/src/server/base-url.ts`, `server/auth.ts`). The deployment URL (`VERCEL_URL`) is also trusted.
- Cookies are `__Secure-` prefixed, HttpOnly, Secure, SameSite=Lax and **host-only** (no `Domain` attribute, `crossSubDomainCookies` not set). The browser sends them only to app.tenzen.shop, **never to WordPress** on tenzen.shop or www, and WordPress cookies are not sent to Tenzen.
- E-mail links (OTP, reset, invitations) are built on `APP_BASE_URL`, so they point at app.tenzen.shop.
- Keep it this way: never set a cookie domain of `.tenzen.shop`.

### 1.7 Propagation checks and verification
Run from the founder's machine after adding the record (Cloudflare usually serves it within a minute; resolvers that cached the wildcard answer keep it for up to its TTL, 300 s):
```sh
dig +short CNAME app.tenzen.shop @ignat.ns.cloudflare.com   # authoritative: the Vercel target
dig +short CNAME app.tenzen.shop @1.1.1.1                    # Cloudflare resolver
dig +short CNAME app.tenzen.shop @8.8.8.8                    # Google resolver
dig +short A app.tenzen.shop @8.8.8.8                        # Vercel IPs, NOT 168.144.111.243
dig +short A tenzen.shop @8.8.8.8                            # still 168.144.111.243 (WordPress)
dig +short A www.tenzen.shop @8.8.8.8                        # still 168.144.111.243
dig +short A anything-else.tenzen.shop @8.8.8.8             # still 168.144.111.243 (wildcard unchanged)
dig +short MX tenzen.shop @8.8.8.8                           # unchanged Cloudflare routes
dig +short TXT tenzen.shop @8.8.8.8                          # one SPF record, unchanged
```
Then:
```sh
curl -sI https://app.tenzen.shop/ | head -5          # 200 from Vercel (server: Vercel), not WordPress
curl -s https://app.tenzen.shop/api/health            # {"status":"ok","db":"ok",...}
curl -sI https://tenzen.shop/ | head -5               # unchanged WordPress response
```
Followed by the full smoke test (runbook §12). Online checkers (for example dnschecker.org) can confirm worldwide propagation.

### 1.8 Rollback (Phase 1)
| Problem | Rollback | Effect |
|---|---|---|
| Tenzen must disappear from app.tenzen.shop (any reason) | Cloudflare → delete the `app` CNAME | the wildcard answers again, so app.tenzen.shop shows **WordPress** after resolvers' TTL (≤ 5 min for most). Nothing else in the zone changes |
| A bad release | Vercel → Deployments → previous production deployment → **Instant Rollback** (runbook §14) | the domain serves the previous build in seconds |
| Data damage | Neon instant restore to a time before the problem, plus Instant Rollback (runbook §4, §14) | writes after the restore point are lost; tell users |
| Certificate or domain error in Vercel | remove and re-add the domain in Vercel; if it persists, delete the `app` record (above) | — |
| E-mail records wrong | fix or delete the `notify` records; root mail is unaffected | — |

Users' sessions live only on app.tenzen.shop; deleting the record does not affect any WordPress session.

## Phase 2 (PLAN ONLY): move Tenzen from app.tenzen.shop to tenzen.shop

**Status: plan, not approved, not to be executed.** It needs a founder decision, a WordPress inventory, a dated runbook and its own go/no-go. Until then app.tenzen.shop stays the Tenzen address.

### 2.1 Goal and principle
Serve Tenzen at `https://tenzen.shop` (and `www` → root), retire WordPress, keep every useful old URL working through 301 redirects, keep a rollback path to WordPress for N days (proposed: 30).

### 2.2 WordPress content inventory and migration
1. **Inventory (read-only):** export from WordPress: Tools → Export (all content, XML), the WooCommerce product CSV export (if WooCommerce is used), the user list (Users, CSV via a plugin or WP-CLI `wp user list --format=csv`), and the full URL list (`wp post list --post_type=any --field=url`, plus the XML sitemaps `https://tenzen.shop/sitemap_index.xml` or `/wp-sitemap.xml`). Also pull the top landing pages from Google Search Console (last 16 months) and server logs.
2. **Map to Tenzen entities:**

| WordPress / WooCommerce | Tenzen | How |
|---|---|---|
| Product (title, description, images, category, SKU, price) | `Product` (PRD-) owned by a supplier company, plus `Category` | only for suppliers who have a Tenzen account; supplier CSV import (FF_PRODUCT_CSV_IMPORT, WF-042) by the supplier or with their consent; images re-uploaded (re-encoded); every product goes through moderation |
| Product category | Category (`/admin/categories`) | admin creates the tree; map old slugs |
| Vendor / supplier pages (if a multi-vendor plugin is used) | Supplier company (SUP-) + verification case | the supplier signs up (invitation), uploads verification documents; verification is never migrated as "verified" |
| Customer / buyer accounts | Buyer company (BUY-) + user | users re-register or are invited; profile data imported only with a lawful basis (Privacy policy) |
| Pages (About, Contact, policies) | the app's `/about`, `/contact`, `/legal/*` | content reviewed and approved, not copied blindly |
| Blog posts | none in V1 | keep on a `blog.` subdomain, export to static pages, or 301 to the closest Tenzen page; decide per post |
| Orders, carts, coupons, reviews | **not migrated** | different model (RFQ / quotation / manual payment); keep the WooCommerce DB backup for records |

3. **Cannot be migrated:**
   - **Passwords.** WordPress hashes (phpass/bcrypt) are not Better Auth scrypt hashes, and must not be imported. Users get a **"set your password" e-mail** (password-reset flow on the new host) or an invitation.
   - Sessions, carts, payment tokens, plugin data, WooCommerce order history (kept as an archive only).
   - Verification status and trust signals: re-earned in Tenzen.
4. **Consent:** importing personal data (names, e-mails) needs a lawful basis and a notice; an invitation-based re-registration avoids importing accounts at all. Founder and counsel decide.

### 2.3 Redirects from old WordPress/WooCommerce URLs (301)
- **Inventory method:** union of (a) WordPress sitemaps, (b) `wp post list` URLs including product, category and tag archives, (c) Search Console top pages, (d) external backlinks (Search Console → Links), (e) 30 days of server access logs (paths with 200 responses). De-duplicate, strip tracking parameters, keep the query only where it selects content (`?p=123`, `?product_cat=x`).
- **Redirect map format** (CSV, kept in the repo, reviewed by the founder):
  ```csv
  source_path,destination_path,status,note
  /product/organic-jute-bag/,/p/<product slugId>,301,product mapped by SKU JB-01 (canonical path of the Tenzen product)
  /product-category/home-textiles/,/c/home-textiles,301,category slug kept
  /shop/,/search,301,
  /about-us/,/about,301,
  /contact-us/,/contact,301,
  /my-account/,/auth/sign-in,301,old account page
  /?p=123,/how-it-works,301,blog post with no equivalent
  ```
  Rules: 301 for permanent moves; one hop only (no chains); unmapped URLs fall back to the closest category or the home page only when it truly helps the visitor, otherwise 410/404 (a mass redirect to `/` is treated as a soft 404 by search engines).
- **Implementation options (decide then):** Next.js `redirects()` in `apps/web/next.config.ts` for a few hundred entries; Vercel bulk redirects / `vercel.json` `redirects` for larger maps. Check the Tenzen route shapes (`/p/[slugId]` product, `/c/[category]` category, `/s/[slugId]` supplier) against `docs/WEB_ROUTE_INVENTORY.md` when the map is written.

### 2.4 app.tenzen.shop → tenzen.shop
- Keep app.tenzen.shop attached to the project and set it to **308/301 redirect to `https://tenzen.shop` with the path and query preserved** (Vercel Domains → Redirect to). Keep it for at least 12 months: e-mails, bookmarks and invitation links already sent point at app.
- `www.tenzen.shop` → `tenzen.shop` (301).

### 2.5 Configuration changes on the switch
| Setting | Change |
|---|---|
| `APP_BASE_URL` | `https://app.tenzen.shop` → `https://tenzen.shop` (Production), then redeploy |
| Better Auth `baseURL` and trusted origins | follow `APP_BASE_URL` automatically (`server/base-url.ts`); `VERCEL_URL` stays trusted |
| Callback and e-mail links | built from `APP_BASE_URL`; links in e-mails sent **before** the switch point at app. and keep working through the §2.4 redirect. Single-use tokens in old links still work if the redirect preserves path and query (verify invite `/auth/invite/<token>` and reset links in a dry run) |
| Canonical URLs, sitemap, robots, JSON-LD | built from `APP_BASE_URL` (`server/seo/*`); check `/sitemap.xml` and `robots.txt` show tenzen.shop |
| HSTS | Tenzen's header on the root then covers `*.tenzen.shop` (`includeSubDomains`): every subdomain still served (e.g. a blog) must support HTTPS. Consider `preload` only after months of stability |
| Cookies | host-only cookies of app.tenzen.shop are not sent to tenzen.shop: **every user is signed out once**. Staff must re-enter TOTP. Communicate it in advance (e-mail and banner, see §2.7). Keep host-only cookies on the root too (no `Domain=.tenzen.shop`) |
| `ROBOTS_NOINDEX` | decide whether the public launch is indexable (`false`) |

### 2.6 E-mail sender domain and links
- The sending domain can stay `notify.tenzen.shop` (DKIM aligned with From `@notify.tenzen.shop`); no change is needed for the move.
- Update every hard-coded mention of app.tenzen.shop in templates and help articles (grep the KB content and `server/notify` templates; the code builds links from `APP_BASE_URL`).
- Root mail (Cloudflare Email Routing, Brevo) is unaffected; review DMARC `p=none` → `quarantine` separately.

### 2.7 Search Console and sitemaps
- Verify the `tenzen.shop` domain property (DNS TXT) in Google Search Console and Bing Webmaster Tools before the switch; keep the app. property.
- After the switch: submit `https://tenzen.shop/sitemap.xml`; use the Change of Address tool only if moving between different domains (here the root takes over, so mainly the redirects matter); watch Coverage and 404 reports daily for two weeks and add missing redirects.

### 2.8 Retiring WordPress, with a rollback window
1. Before the switch: full WordPress backup (files + database dump), stored offline; the WordPress host `168.144.111.243` stays running and reachable (for example on a temporary name such as `old.tenzen.shop`) for **N days (proposed 30)**.
2. Record every DNS value before the change (export the Cloudflare zone file: DNS → Records → Export).
3. **DNS rollback path:** restore the root A record (and `www`) to `168.144.111.243` from the exported zone file; Tenzen stays reachable on app.tenzen.shop throughout (remove the §2.4 redirect again). Cloudflare TTL Auto (300 s) makes the rollback effective within minutes.
4. After N days without rollback: archive the backup, cancel the WordPress hosting, remove the wildcard `*.tenzen.shop` A record **only after** checking that no other subdomain relies on it.

### 2.9 Communication
- Two weeks and two days before: e-mail every Tenzen user (address change, one forced sign-out, staff re-enter TOTP); banner in the app.
- On the day: status note on the home page; Support briefed with a macro.

### 2.10 Phase 2 go/no-go checklist
| ✓ | Item |
|---|---|
| ☐ | Founder approved Phase 2 in writing (DECISIONS entry) and named the rollback owner |
| ☐ | WordPress inventory complete; redirect map reviewed; unmapped URLs decided |
| ☐ | Product and supplier migration done for consenting suppliers; nothing imported without a lawful basis |
| ☐ | Redirects tested on a preview (every row of the map returns one 301 to a 200 page) |
| ☐ | Dry run on staging with `APP_BASE_URL` changed: sign-in, OTP, reset, invite links, sitemap, canonical |
| ☐ | Users notified (§2.9) |
| ☐ | WordPress full backup and Cloudflare zone export stored offline |
| ☐ | Search Console property for tenzen.shop verified |
| ☐ | Rollback rehearsed (§2.8 step 3) and the founder replied "go" for Phase 2 |

## History
- 18 Dec 2026: written. Phase 1 for the soft launch; Phase 2 is a plan only.
