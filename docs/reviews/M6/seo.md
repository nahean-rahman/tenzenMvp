# SEO review: M6 (staging release, `m6-hardening-staging` @ 738ac60)

Reviewer: `seo` (read-only), 5 Dec 2026. Scope: the T6-10 root-relative image URLs, the T6-18 SEO test sampling, a re-check of the staging guarantees, and ADR-007.

## Checked
- **Unit tests:** 8 files and 82 tests pass, covering metadata, robots, sitemap, structured data, not-found and load-failure, `isNoindex`, and the refusal of `MARKETING_MODE=live` outside production.
- **Staging stays noindex outside production:**
  - `isNoindex()` is true whenever APP_ENV is not production, and an unset APP_ENV also counts as noindex.
  - `parseEnv` forces `ROBOTS_NOINDEX=true`, and APP_ENV=production is refused unless VERCEL_ENV=production.
  - robots.txt is `Disallow: /` with no sitemap line.
  - The `proxy.ts` X-Robots-Tag covers every path except static assets.
  - `pageRobots()` sets the robots meta.
- **Marketing:** `MARKETING_MODE=live` is refused unless APP_ENV=production (unit-tested). The code has no gtag, GTM, fbq or Meta references, and there are no feeds (D-11).
- **T6-10:** og:image, the product JSON-LD `image[]`, the supplier Organization `logo` and the sitemap `<loc>` values are still absolute. No email embeds file URLs.
- **T6-18:** no assertion was weakened. Only the product and supplier segments are sampled from seeded ids. The sample size is unchanged. A missing seeded record fails the test rather than passing.
- **ADR-007:** canonicals and og:url come from `primaryBaseUrl()`, never from the Host header. The canonical rules, paged titles and 5xx handling are unchanged.

## Findings
| ID | Severity | File | Issue | Fix |
|---|---|---|---|---|
| SEO-M6-01 | SHOULD-FIX (production readiness) | `apps/web/src/env.ts`, `server/base-url.ts` | APP_BASE_URL is optional when APP_ENV=production, so canonicals would fall back to a `*.vercel.app` host. | Require an https APP_BASE_URL in production. |
| SEO-M6-02 | NIT | `scripts/verify.sh:54` | `staging-noindex` passes when **either** the header or robots.txt matches, and `Disallow: /` would also match the production file. | Require both, with an exact `Disallow: /` line. |
| SEO-M6-03 | NIT | `server/seo/metadata.ts` | No `twitter:card`. | Add `summary_large_image`. |
| SEO-M6-04 | NIT | `e2e/marketplace/seo.spec.ts` | Nothing asserts that the supplier Organization `logo` is absolute. | Add an assertion. |
| SEO-M6-05 | NIT (production carry-over SEO-17) | `server/seo/sitemap.ts` | The draft legal and help pages would be indexable in production. | Production-launch blocker in KNOWN_ISSUES and FINAL_HANDOVER. |

**Production-launch checklist:**
1. Set APP_ENV=production and an https APP_BASE_URL.
2. Resolve SEO-17.
3. Submit the sitemap.
4. Feeds and pixels are post-V1 (D-11); any feed must make image URLs absolute.
5. Products without a public price get no rich result (SEO-15).

SEO: BLOCKING=0 SHOULD_FIX=1 NIT=4

## Fixes (T6-22)
| ID | State | Evidence |
|---|---|---|
| SEO-M6-01 | Fixed | `31648b4`: APP_ENV=production requires an https APP_BASE_URL (env.test.ts). |
| SEO-M6-02 | Fixed (stricter check) | `38414f8`: needs the X-Robots-Tag noindex header **and** an exact `Disallow: /` line. |
| SEO-M6-03, -04 | Open (NIT, KNOWN_ISSUES) | — |
| SEO-M6-05 | Production-launch blocker, recorded in KNOWN_ISSUES and FINAL_HANDOVER | — |

After fixes: SEO: BLOCKING=0 SHOULD_FIX=0 NIT=3
