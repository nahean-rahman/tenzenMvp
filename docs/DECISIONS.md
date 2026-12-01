# Decisions and architecture decision records

Owner: CTO / solution-architect.

Founder rulings (D-IDs) and ADRs. The CTO and agents may add ADRs for engineering choices. Changes to stack, scope, budget or authority need the founder.

**Approval record.** On 29 Nov 2026 the founder approved the kickoff ("Kickoff is approved … execute Phase 2-4 (M0-M6) autonomously under the approved policies"). No item was changed, so every ★ recommendation in `docs/KICKOFF_QUESTIONNAIRE.md` is approved as written. The rulings below restate them; questionnaire IDs are in the Source column.

## Founder rulings
| D-ID | Topic | Decision | Date | Source (questionnaire item) |
|---|---|---|---|---|
| D-01 | Cart / checkout / payment (WF-020–023, WF-007 buttons) | **Tracking-only.** "Place order" (from an accepted quotation or a direct order request) creates an order in `Pending Supplier Acceptance` with recorded payment terms. No payment capture; WF-022 shows payment instructions and terms only. WF-007 "Add to Cart / Buy Now" become "Request order / Send inquiry". | 29 Nov 2026 | A1 (C-02) |
| D-02 | Carrier integration, AWB, labels | **WF-052 manual tracking entry + carrier links. WF-093 and WF-094 deferred to V2.** | 29 Nov 2026 | A2 (C-03) |
| D-03 | Payout request (WF-054) | **Settlement history only**; no payout request action. | 29 Nov 2026 | A3 (C-04) |
| D-04 | Localization settings (WF-075) | **Build; language locked to English** ("English only at launch"). | 29 Nov 2026 | A4 (C-06) |
| D-05 | Warehouse pick-pack (WF-092) | **Deferred to V2.** | 29 Nov 2026 | A5 (C-09) |
| D-06 | Returns and refunds (WF-096, WF-097) | **Deferred**; refunds are recorded as dispute outcomes. | 29 Nov 2026 | A6 (C-10) |
| D-07 | Payment gateway and FX (WF-103) | **FX display rates only (USD/BDT)**; no gateway. | 29 Nov 2026 | A7 (C-04) |
| D-08 | Chargebacks ledger (WF-104) | **Deferred.** | 29 Nov 2026 | A8 (C-04) |
| D-09 | Automated flagging (WF-090) | **Rule-based flags, admin-editable, no scoring.** | 29 Nov 2026 | A9 (C-07) |
| D-10 | Unspecified screens WF-010, 011, 013, 042, 043, 066, 081, 083, 084 | **Build per wireframe**, logged as `proposed` features behind named flags (default **on** on staging for review). | 29 Nov 2026 | A10 (G-04) |
| D-11 | Marketing integrations (GA4, Meta Pixel/CAPI, product feeds) | **Deferred to post-V1.** | 29 Nov 2026 | A11 (C-15) |
| D-12 | Product analytics | **PostHog free tier, test project, staging only.** No-op when not configured. | 29 Nov 2026 | A12 |
| D-13 | Duplicate dispute screens; workspace switcher | **One shared dispute implementation** (WF-106/107 = WF-072/073 in admin context). **Role-aware switcher** showing only the user's workspaces. | 29 Nov 2026 | A13 (C-11, C-14) |
| D-14 | Approved screen set | **The 132 bundled wireframes** are the approved set (6 deferred by D-02/05/06/08 → 126 in scope). | 29 Nov 2026 | B1 |
| D-15 | Display font | **Plus Jakarta Sans** (Outfit dropped). | 29 Nov 2026 | B2 |
| D-16 | Token conflicts | **Tokens win where defined; add missing spec-02 tokens** (error/danger, slate-teal-700, motion, mobile type). Recorded in ADR-DS-001. | 29 Nov 2026 | B3 (C-01) |
| D-17 | Logo | Founder supplies SVGs; until then the **stand-in from the design-system bundle**. | 29 Nov 2026 | B4 (G-01) |
| D-18 | Official contact details | Founder to confirm; until then a **labelled placeholder** on staging. | 29 Nov 2026 | B5 (C-05) |
| D-19 | Legal/policy pages, About text | **Placeholders marked "DRAFT – not legal advice"** on staging. | 29 Nov 2026 | B6 (G-02, G-03) |
| D-20 | Seed data | **Spec 11 fictional data only, labelled; sample images labelled; no real companies.** | 29 Nov 2026 | B7 (G-08, G-07) |
| D-21 | Staging deploys from `develop` | GOALS M6 wording corrected accordingly. | 29 Nov 2026 | G6 (C-08) |
| D-22 | Breakpoints tested | **375, 390, 768, 1280, 1440.** | 29 Nov 2026 | C-16 (report) |
| D-23 | Copyright year | Current year, computed. | 29 Nov 2026 | C-18 (report) |
| D-24 | Order payment status | Statuses kept as **tracking records set by Finance staff**; no funds move in the platform. | 29 Nov 2026 | C-13 (report) |
| D-25 | Open business-rule defaults | J1 quotation validity 14 days (supplier-editable); J2 RFQ expiry 30 days after publish; J3 ticket SLA per spec 07, else P1 4h / P2 24h / P3 72h first response; J4 bank details encrypted, last 4 shown, Owner + Finance only; J5 images ≤ 10 MB (jpg/png/webp), documents ≤ 20 MB (pdf), no AV scan in V1 (known issue). Recorded as `approved` in BUSINESS_RULES. | 29 Nov 2026 | J1–J5 |
| D-26 | Plans and staging hosting | **Free tiers only** (supersedes D1/D2 Pro recommendations and E2 pre-approved upgrades): Vercel **Hobby**, GitHub Free, Neon Free (`free_v3`), Vercel Blob (private store). Staging = the stable branch URL of `develop` on the Preview environment: `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app` (Vercel Authentication on for all deployments; Protection Bypass for Automation for CI). Resend, Sentry and PostHog are non-blocking: staging uses the email outbox and runs without Sentry/PostHog until keys exist. Hobby cron is limited to daily runs; frequent jobs are triggered by a scheduled GitHub Actions workflow calling `/api/cron/*` with `CRON_SECRET` (ADR in M4). | 29 Nov 2026 | founder message 29 Nov 2026 |
| D-27 | WF-113 milestone | **WF-113 (global search overlay with results) moves from M0 to M2** (CTO, within approved scope): its results list and the `/search` page depend on the M2 search API. M0 ships the overlay shell only (open/close, scope, recent searches); WF-113 is marked Done only when results work end to end in M2. | 29 Nov 2026 | CTO (review finding S8) |
| D-28 | Rate limit for public file bytes (UPL-09) | **Public file bytes get their own rate class `public-file` = 600 requests per 60 s per client IP** (CTO, engineering decision within approved scope; not a business rule), separate from `public-read`, which stays 120/min per IP for SSR catalogue pages and `/api/v1/catalog/*` (security review M2 M-2 unchanged). Reason: at the M2 gate every image on a listing spent one `public-read` unit, so one `/suppliers` view cost about 61 units (60 images) and `/` about 34; with link prefetching (fixed separately in f0a1b9a) the budget drained and buyers got broken images and then refused pages (perf/QA gate finding). Files are immutable, cacheable bytes (ETag, `s-maxage=3600`), not catalogue queries, so they keep a limit of their own instead of sharing the page budget. Same `ip:<client ip>` subject, 429 + `Retry-After`. | 1 Dec 2026 | CTO (M2 gate, perf/QA finding) |

## Authority and limits
- Auto-merge milestone PRs into develop: **yes** (G3), only through `scripts/merge-milestone.sh` after every gate passes.
- Monthly infrastructure budget cap (USD): **50** (E1). Expected spend: Vercel Pro 20 + GitHub Pro 4.
- Per-milestone Claude budget (USD): **none — founder's Claude subscription** (E3); `MILESTONE_BUDGET_USD` unset.
- Pre-approved plan upgrades: **none** — free tiers only (D-26). Neon Launch only if free limits block M4+, after a blocker issue (E2).
- Install policy: F1 machine tools `pnpm libpq shellcheck` (installed 29 Nov 2026); F2 project dependencies allowed when from npm, exact-pinned, ≥ 14 days old, official vendor or ≥ 100k weekly downloads with no open critical advisory, recorded in `pnpm-lock.yaml` and `docs/TECHNOLOGY_STACK.md`; F3 MCP: Vercel + Playwright (pinned) only; F4 no extra plugins/skills; F5 CI security: osv-scanner + `pnpm audit --audit-level high` + Dependabot + TruffleHog (pinned), no GHAS.
- Parallelism: max **3** concurrent agents (H1).
- Branches: `main` founder-only; `develop` = staging; `m<N>-<name>` per milestone (G1, G4).
- CODEOWNERS: `@nahean-rahman` (G5).
- Staging URL (D-26): **`https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app`** — the Preview deployment of `develop` (Vercel project `tenzen-mvp`, `prj_jAjKavgatOUytJ6bRtqKst8Qj31D`). Builds of `main`/production are disabled in the project (ignored build step + `git.deploymentEnabled.main=false`); `scripts/vercel-build.sh` refuses `VERCEL_ENV=production`. Protected by Vercel Authentication; tests use the Protection Bypass for Automation header (I2).
- Production: not in V1 scope. main is founder-only and is not attached to the live tenzen.shop domain. The live tenzen.shop is never touched (I3).

## ADR-001 — Technology stack
- **Status:** Accepted (founder, 29 Nov 2026; C1–C9).
- **Context:** Four apps (marketplace/buyer, supplier, admin, support) share one design system and data model; SEO matters for the marketplace; one small team; Vercel hosting.
- **Options:** (a) Next.js full-stack TypeScript on Vercel; (b) Spring Boot API + Next.js front end; (c) hosted auth (Clerk) vs self-hosted (Better Auth).
- **Decision:** Next.js (App Router) + TypeScript, single app with route groups, pnpm workspace (`apps/web`, `packages/ui`, `packages/db`, `packages/shared`); Tailwind CSS mapped to `design/tokens` + Radix primitives; Route Handlers under `/api/v1/*` with an OpenAPI 3.1 contract written first and Zod validation shared with the UI; PostgreSQL (Neon via Vercel Marketplace) with Prisma ORM/migrations; Better Auth (email + password, email verification, mandatory TOTP for staff, 30-min staff idle timeout; Google sign-in off); Vercel Blob for files; Resend with staging sandbox redirect; Vercel Cron for jobs with an injectable clock; Postgres FTS + pg_trgm for search; Sentry free tier; Vitest, Playwright, axe-core, Lighthouse CI.
- **Consequences:** One deploy; shared Zod schemas; Spring Boot / JDK and Docker are not used. Local and CI tests run against a real PostgreSQL (CI: `postgres:16` service; local: `embedded-postgres` npm package, see ADR-003).
- **Sources:** nextjs.org/docs (App Router), prisma.io/docs, better-auth.com/docs, vercel.com/docs (Cron, Blob, Marketplace Neon) — consulted 29 Nov 2026.

## ADR-002 — Environments and staging
- **Status:** Accepted (I1–I4, C2).
- **Decision (amended by D-26, 29 Nov 2026):** `develop` deploys to the Vercel **Preview** environment on the Hobby plan; its stable branch URL is the staging URL. All previews share the Neon free database `tenzen-staging` (no per-PR branches). `APP_ENV=staging`, `ROBOTS_NOINDEX=true`, `MARKETING_MODE=off|test`. Every staging email is redirected to `EMAIL_SANDBOX_REDIRECT`. No custom domain.
- **Consequences:** Staging is blocked until the founder completes the §K steps (see `docs/PROGRESS.md` blockers).

## ADR-003 — Local PostgreSQL without Docker
- **Status:** Accepted (CTO, 29 Nov 2026).
- **Context:** F1 excludes Docker; tests must run against a real PostgreSQL (CLAUDE.md "no mocks"). Neon is not provisioned yet.
- **Decision:** Use the `embedded-postgres` npm devDependency (≈2.3M weekly downloads; real PostgreSQL binaries per platform) started by `scripts/db-local.mjs` on a fixed local port for development, API tests and Playwright. CI keeps the `postgres:16` service container.
- **Consequences:** No new machine install; identical SQL engine locally and in CI.

## ADR-004 — Private file storage and served-through-the-app downloads
- **Status:** Accepted (CTO, 29 Nov 2026; follows D-26 "Vercel Blob (private store)").
- **Context:** The Vercel Blob store provisioned for staging is private. Spec and BR-FILE-06 require private documents to be served only after an authorization check; product and company images are public content.
- **Decision:** Every object is written with `access: "private"` (`@vercel/blob` 2.9.0; the UPL-01 intent returns `access: "private"` for the client `put`). Raw blob URLs are never exposed. Private files are served only by UPL-05 (`GET /api/v1/uploads/{id}/content`) after the permission and ownership check, as a 302 to a 5-minute presigned GET; access to private purposes is audit-logged. Files whose logical `visibility` is `public` (product, company and category images, catalogs) are additionally streamed by a cached public route `GET /api/v1/files/{id}` that returns 404 for anything not `public` and `ready`/`attached`. Outside production without `BLOB_READ_WRITE_TOKEN`, a local-disk driver (`.local/uploads`, HMAC-signed PUT/GET URLs) stands in (B-01).
- **Consequences:** Downloads cost a function invocation; public images are cached at the CDN by the public route (`s-maxage=86400`). The local driver's upload URL (`PUT /api/v1/uploads/{id}/local-content`) and the public file route are not yet in `docs/api/openapi.yaml` (api-architect to add as non-production / public operations).

## ADR-005 — Optimistic concurrency for edited records
- **Status:** Accepted (CTO, 30 Nov 2026; M1 scope decision 3).
- **Context:** Suppliers, staff and team members can edit the same supplier profile, product or category at once (WF-033/035/059/066 show "changed by someone else" states). Only `Quotation` has a `version` column today.
- **Options:** (a) compare `updated_at` timestamps; (b) integer `version` column incremented on every write.
- **Decision:** (b). Edited aggregates (`SupplierCompany`, `Product`, `Category`, and any later editable aggregate) carry `version Int @default(1)`. PATCH/PUT bodies send the `version` they read; the update is a conditional `updateMany({ where: { id, version } , data: { ..., version: { increment: 1 } } })`. Zero rows → `409 CONFLICT` with `reason: "stale_version"` and `details.currentVersion`. Timestamps are not used because millisecond precision and clock skew make them unreliable as a token.
- **Consequences:** One migration adds the columns; responses include `version`; the UI shows the conflict state and offers a reload.

## ADR-006 — Search, ranking, facets and the public-visibility predicate
- **Status:** Accepted (solution-architect, 30 Nov 2026; M2 T2-06). Implements BR-GEN-17 and BR-DISC-05. Covers SRCH-01, CATL-02, CATL-05, and the lists that reuse them: CATL-01/04/07/08/09/10, SAVE-01, RECV-01, the sitemap and JSON-LD.
- **Context:** Spec 09 "Search" and spec 13 name Meilisearch, Typesense or OpenSearch. ADR-001 (founder-approved) replaced them with Postgres FTS + pg_trgm, and D-26 allows free tiers only, so there is **no external search service** and no second datastore to keep in sync. BR-GEN-17 requires typo tolerance, synonyms (hessian = jute, tee = t-shirt) and facets matching the 04 §2 filters. Spec 10 §4 sets "Search response < 300ms p95". V1 content is English only (BR-GEN-16, D-04). Many product names are romanised Bangla (kantha, jamdani, nakshi, shital pati).
- **Options:**
  - Text config: (a) `english` (stemming and stop words); (b) `simple` (lower-casing only); (c) both vectors.
  - Pagination: (a) offset `page`/`pageSize`; (b) keyset cursor.
  - Facets: (a) one query per facet; (b) one statement with per-row filter booleans; (c) precomputed counts table.
- **Decision:**
  1. **Index.** We keep the stored generated `tsvector` columns with GIN indexes that the M2 migration (`20261130100000_m2_discovery`) creates:
     - `products.search_vector`: name A, keywords B, materials B, description C, attribute values D
     - `supplier_companies.search_vector`: legal and brand name A, main products B, about C
     
     pg_trgm `gin_trgm_ops` indexes cover `products.name`, `supplier_companies.legal_name` and `brand_name`, and `categories.name` if the database engineer adds one; suggest falls back to a sequential scan of the small category table otherwise.
  2. **Language config: `english`** for the vectors and for every query. Buyers search in English, so plural and inflection matching (bag/bags, towel/towels, printed/print) matters most. Romanised Bangla words are stemmed the same way on both sides, so they still match. Transliteration variants (jamdani/jamdanee) are handled by trigram matching and by synonym rows. `simple` was rejected because it loses plural matching. Two vectors were rejected because they double the index and write cost for little gain. Bangla script is not supported in V1 (BR-GEN-16).
  3. **Query parsing.** The server lower-cases and trims `q` and limits it to 100 characters and 8 tokens. User text never reaches `to_tsquery` syntax. Each token, or each multi-word synonym phrase, becomes `phraseto_tsquery('english', $alt)`. The alternatives within a group are OR-ed with `||`, and the groups are AND-ed with `&&`. Suggest adds a prefix match on the last token (`to_tsquery('english', $token || ':*')`), where the token is restricted to `[a-z0-9]`.
  4. **Synonyms (S5 `search_synonyms`: `term`, `synonyms[]`, `enabled`).** Expansion happens at query time, so no reindex is needed when a list changes.
     - Expansion is symmetric and one hop: a token or n-gram (up to 3 words, longest match first) `t` expands to `{t} ∪ row(t).synonyms ∪ {r.term | t ∈ r.synonyms}`.
     - Each group is capped at 6 alternatives.
     - Enabled rows are cached in process for 60 s. The cache affects matching only, never visibility.
     - Seed carries the two spec pairs plus launch-category terms for founder review (scope §6.8).
  5. **Typo tolerance.**
     - **Matching (amended 30 Nov 2026, M2 search bug fixes).** A product matches when **every** query group (a word, or a synonym n-gram) matches on its own, as in the `&&` of §3. A group matches when:
       - `search_vector @@ <group tsquery>` (the word, its synonyms, and the suggest prefix), or
       - the user's own word for that group (3 or more characters) is word-similar to the name: `$w <% name AND word_similarity($w, name) >= $threshold($w)` (pg_trgm; the GIN index supports `<%`), or
       - its tsquery is empty (an English stop word such as "of") while the whole query's is not.
     - A query with 2 or more groups **also** matches when the whole query is word-similar to the name at 0.6 (`$q <% name AND word_similarity($q, name) >= 0.6`, the original rule). This keeps a transposed word that sits next to an exact one ("bravo brnad" → "Bravo Brand"), which per-word trigrams cannot catch (0.2).
       - **Every word still counts in that arm (clarified 1 Dec 2026, QA M2 B2 re-opened).** The whole-query arm also requires each query group to be loosely present in the same name: its tsquery matches, or `word_similarity(word, name) >= 0.3`. Without it, one long exact word carries an unrelated one: "<16-letter token> hessian" scores 0.680 as a whole against "<token> Cotton Polo" while "hessian" scores 0.000 there. "bravo brnad" → "Bravo Brand" still matches (whole 0.600, "brnad" 0.333). This enforces the "every group matches" rule above; it adds no new rule.
     - **Thresholds.** Per word: 0.5 for words of 4 or more characters, 0.6 (pg_trgm's default) for 3-character words. Whole query (multi-word only): 0.6.
       - Why 0.5: the original 0.6 missed the commonest one-letter typos of short seeded words. A doubled or dropped letter scores 4/7 ≈ 0.571 (`jutte` vs "Jute") or 0.5 (`lether` vs "Leather").
       - Why 3-character words keep 0.6: they have only 4 trigrams, so 0.5 would accept any word that shares their first two letters (`cat` vs "Carton", `bag` vs "Basket").
       - Why per word and not the whole query at 0.5: one exact word in a multi-word query would carry an unrelated one. "<token> hessian" scores ≈ 0.58 against "<token> Cotton Polo" (WF-003 e2e). At 0.6 for the whole query it no longer matches, as before.
       - Accepted limit: the whole-query arm can still let a long exact word carry a typo'd neighbour once the pair scores 0.6 or more ("<token> cottn" also returns the token's other rows). The original rule had the same limit.
     - **Session state.** Every search statement runs in a short transaction that first sets `pg_trgm.word_similarity_threshold` to 0.5 with `set_config(..., true)`. The setting is transaction-local, so pooled connections never keep it. The explicit `word_similarity >= $threshold` re-checks make the thresholds independent of session state. `help.ts` (HELP search) already uses 0.5.
     - Suppliers use the same pattern on `legal_name` and `brand_name`.
     - Words (and whole queries) shorter than 3 characters skip the trigram arm.
  6. **Ranking ("Relevance" / "Best match").**
     - `score = ts_rank_cd('{0.1,0.2,0.4,1.0}', search_vector, tsq, 32) + 0.3 * word_similarity($q, name)`
     - Normalisation 32 bounds the FTS part to 0–1, so a full-text hit outranks a trigram-only hit.
     - Ties are broken by `published_at DESC, id ASC`. This is a stable order, not a boost.
     - Without `q`, "Relevance" equals "Newest" for products and "Best match" is name A→Z for suppliers.
     - **No approved rule boosts by verification level, freshness, featured flag or activity.** The proposed formula is score × (1 + 0.05 Verified / 0.07 Verified Exporter / 0.10 Audited) × (1 + 0.1·e^(−age_days/90)). It runs only behind **`FF_SEARCH_RANKING_BOOSTS` (off)**, and its proposed rule and blocker must be logged before it is built (see below).
     - Other sorts follow 04 §2/§4. Price sorts and price filters convert prices with FX-01 rates (BR-DISC-01). Filter bounds are converted into each stored currency, so the stored values stay sargable. Rows without a price sort last.
     - "Supplier response rate" (sort and filter) is hidden while `FF_SUPPLIER_METRICS` is off.
  7. **Facets (option b).** One SQL statement per request computes the counts:
     - A CTE selects the visible, text-matched rows and, for each filter group, a boolean column "row passes this group".
     - Each facet value is counted with `count(*) FILTER (WHERE <all other groups pass>)`. This is disjunctive faceting: picking "GOTS" does not zero the other certification counts.
     - Array facets (certifications, export markets, incoterms) are counted with `unnest`. The results run as a separate statement in parallel, with `count(*) OVER ()` for the exact total.
     - Category facet counts are per leaf. The service rolls them up the tree, which also gives the CAT-02 child counts.
     - Option (a) costs more round trips. Option (c) can go stale and needs a job.
  8. **Pagination: offset (option a) for public result lists** (CATL-02/05, catalogue tabs, collections):
     - Parameters: `page` ≥ 1 (max 100) and `pageSize` (default 24, max 48). The response includes `total`.
     - Reason: the 04 §2 UI shows page numbers and a result count, `?page=N` URLs are crawlable (ADR-007), and relevance scores cannot serve as a stable keyset.
     - A page past the end returns an empty `items` with the real `total`.
     - **Keyset cursors stay for per-user and console lists** (SAVE/RECV, saved searches, and M1 console lists, existing `cursor`/`limit` schema), where items are inserted at the head. Keyset is also used to chunk the sitemap by `id`.
  9. **One public-visibility predicate (BR-DISC-05).** A single module, `apps/web/src/server/catalog/visibility.ts` (backend T2-09), exports three forms of the same rule:
     - Prisma `where` fragments: `publicProductWhere`, `listableSupplierWhere`, `publicCategoryWhere`
     - `Prisma.sql` fragments for the raw FTS and facet queries
     - pure row checks (`isProductPublic`, `isSupplierListable`, `isSupplierProfileReachable`) for single-entity reads, PDP states and UPL-09
     
     The rules:
     - A product is public when `status = approved`, `archived_at IS NULL`, `deleted_at IS NULL`, its supplier is listable, its category is `active` + `public`, and its parent category (if any) is `active` + `public` (BR-PRD-02, BR-SUP-01, BR-VER-15, BR-CAT-06 off-behaviour).
     - A supplier is listable when `status = active`, `deleted_at IS NULL` and `verification_level <> unverified`.
     - A supplier profile is reachable when it is not deleted and not suspended. Profiles that are reachable but not listable get the grey notice (BR-VER-15), and suspended profiles return 404 (BR-SUP-02).
     - Public reads always take the live `products` row, never a `ProductRevision` (BR-PRD-03).
     - Every public surface must import this module: homepage, category pages, search, suggest, collections, featured hub, related lists, supplier catalogue, saved and recent lists, sitemap, JSON-LD and UPL-09 (whose `isPubliclyVisible` delegates to it).
     - A unit test checks that the three forms agree over a fixture matrix (suspended, unverified, pending, archived, revision-pending, hidden parent, hidden child). Reviewers treat an inline copy of the predicate as blocking.
  10. **Performance budget.** Server time, warm database, staging seed data (≥ 36 products, D8), reported in a `Server-Timing` header:
      - SRCH-01 suggest p95 ≤ **150 ms**
      - CATL-02 / CATL-05 results + facets p95 ≤ **300 ms** (spec 10 §4)
      - CATL-03 / CATL-06 p95 ≤ **200 ms**
      - one sitemap segment ≤ **2 s**
      
      Search statements run with `SET LOCAL statement_timeout = '2s'`. The performance lane also measures 5,000 synthetic test-fixture products locally. The Neon Free compute suspends after 5 idle minutes and that cannot be disabled on Free, so first-request cold starts are excluded from the budget and recorded in KNOWN_ISSUES.
- **Consequences:**
  - No new service or spend. The search code lives in `apps/web/src/server/services/search/` (parse, synonyms, SQL builder) and uses `$queryRaw` with `Prisma.sql` only, never string concatenation.
  - Synonym changes take effect within 60 s without a reindex.
  - Facet SQL grows with each filter group, so it is unit-tested per group.
  - Lane requests:
    - product-analyst: log proposed **BR-DISC-20** "verification-level and freshness ranking boosts" (flag `FF_SEARCH_RANKING_BOOSTS`, off).
    - project-manager: open a matching blocker; until then relevance is text-only.
    - backend: register the flag in T2-09.
    - api-architect: CATL-02/05 `page`/`pageSize`/`total` limits as above.
    - database-engineer: confirm the trigram index on `categories.name` (or accept the scan).
- **Sources (consulted 30 Nov 2026):**
  - https://www.postgresql.org/docs/16/textsearch-controls.html (`phraseto_tsquery`, `ts_rank_cd` weights and normalisation)
  - https://www.postgresql.org/docs/16/pgtrgm.html (`<%`, `word_similarity_threshold` default 0.6, GIN `gin_trgm_ops`)
  - https://neon.com/docs/introduction/scale-to-zero (5-minute suspend, fixed on Free)

## ADR-007 — SEO and public rendering
- **Status:** Accepted (solution-architect, 30 Nov 2026; M2 T2-06). Implements BR-MKT-04, BR-MKT-06, F-SEO-01 and CTO decision D2. Constraints: D-11, D-12, D-18, BR-MKT-01/02.
- **Context:** The marketplace pages (WF-001…011, WF-030, WF-129/130) need titles, canonical URLs, structured data and a sitemap. Staging must stay noindex (BR-MKT-04), and production is out of V1 scope. Visibility changes (suspension, hiding) must take effect immediately (BR-SUP-01). Hosting is Vercel Hobby (D-26), and the staging deployment sits behind Vercel Authentication.
- **Options:**
  - Rendering: (a) dynamic server rendering per request; (b) ISR or `use cache` (Cache Components) with tag revalidation; (c) static generation.
  - Sitemap: (a) a single `app/sitemap.ts`; (b) an index plus segments.
- **Decision:**
  1. **Server rendering (a).** Public pages are Server Components that call the **same service functions** as the CATL/SRCH handlers, in-process and not over HTTP, so ADR-006's predicate applies. Client components are only the interactive islands (filters, sort, save heart, inquiry modal, overlay).
     - Pages render dynamically per request. No ISR, no `cacheComponents` / `use cache`, no full-route cache in V1. Reasons:
       - visibility must be correct on the next request
       - the header and contact block vary by session
       - enabling Cache Components changes behaviour app-wide (M0/M1 pages included)
       - staging traffic is tiny
     - Caching is limited to:
       - static assets (Next default)
       - UPL-09 public files (ADR-004)
       - sitemap responses, `public, s-maxage=3600` (a stale entry only leads to a 404 or a notice page)
       - in-process TTL caches for flags (10 s), synonyms (60 s) and FX rates (60 s)
     - CATL/SRCH JSON stays `no-store` (the `route()` default). M6 performance may revisit anonymous `s-maxage` if the LCP budget is missed.
  2. **Site URL.** Canonical URLs, `metadataBase`, sitemap and JSON-LD URLs all come from `primaryBaseUrl()` (`apps/web/src/server/base-url.ts`: `APP_BASE_URL`, else the Vercel branch URL, else localhost). They are **never built from the request `Host` header and never hard-code tenzen.shop.**
  3. **Metadata.**
     - Page titles use the format `<page> | Tenzen.shop` (as built; existing tests assert it). The root layout sets no `metadataBase`: with it, Next rewrote the homepage canonical `https://host/` to `https://host`, so canonicals are built explicitly from `primaryBaseUrl()` (amended at T2-26, 56279d2).
     - Every public route exports `generateMetadata` with `title`, `description` (plain text, ≤ 160 characters), `alternates.canonical` and Open Graph title, description, URL and image.
     - No `hreflang` (English only).
  4. **Canonicalisation.**
     - Product and supplier URLs: the id in `/p/:slug-:id` and `/s/:slug-:id` is authoritative. A wrong or old slug gets a 308 to the current slug.
     - Indexable listings (`/c/:category/:sub?`, `/suppliers`): the canonical is the bare path, plus `?page=N` for N > 1 (each page is self-canonical).
     - Any other query parameter (filters, sort, `view`, `pageSize`, `currency`) makes the page `noindex, follow`, with the canonical set to the unfiltered path.
     - `/search` is always `noindex, follow` (internal search results). Its canonical is `/search?q=<normalised q>&type=<type>`, with the parameters in a fixed order and empty or unknown ones dropped.
     - A product that is unavailable (BR-DISC-04: draft, pending, rejected, archived, deleted, hidden category, unknown id) returns HTTP 404 with `noindex` and no JSON-LD. The 404 page shows the "Product unavailable" state with search and CATL-01 featured products as public alternatives. The body is the same for every case, so it never reveals whether the product exists (amended at the M2 fix loop T2-32 to match SEO-02 and `e2e/marketplace/seo-review-fixes.spec.ts`).
     - A product whose supplier is suspended (BR-SUP-01) renders its notice with HTTP 200, `noindex`, no JSON-LD and same-category alternatives.
     - An unverified supplier profile (BR-VER-15) gets the same treatment. An approved product of an active but unverified supplier returns 404 while `FF_UNVERIFIED_PRODUCT_PAGE` is off (BR-DISC-13).
     - A suspended supplier profile returns `notFound()`, a 404 with search (BR-SUP-02).
     - Buyer, supplier, admin, support and auth routes are always `noindex`.
  5. **Noindex on non-production (BR-MKT-04).** `isNoindex()` (`apps/web/src/robots-noindex.ts`, true whenever `APP_ENV ≠ production`, so `ROBOTS_NOINDEX=false` is ignored) drives three outputs:
     - `robots.txt`, which disallows everything and has no `Sitemap:` line
     - the `X-Robots-Tag: noindex, nofollow` header that `proxy.ts` adds to every response, the sitemap included
     - `metadata.robots = { index: false, follow: false }` in the root layout, which overrides any per-page value
     
     The sitemap is still generated on staging so it can be tested.
  6. **Structured data.** A `JsonLd` server component serialises with `<` escaped as `<`. The objects are built from the public DTOs, never raw rows, and use only data shown on the page.
     - **Product** (PDP):
       - fields: `name`, `description`, `image`, `sku` (PRD- id), `category`, `url`
       - `offers`: `AggregateOffer` with `lowPrice`/`highPrice` as decimal strings from minor units, `priceCurrency`, and `availability` `InStock` or `MadeToOrder`
       - `offers` is omitted when the product has no public price
     - **Organization (Tenzen)** on the homepage: name, URL, logo. No `contactPoint`, address or `sameAs` until D-18 is confirmed.
     - **Organization** on listable supplier profiles: name, URL, logo, and an `address` with locality and country only. Never a phone or email (BR-ACC-10).
     - **BreadcrumbList** on category, product, supplier and help-article pages.
     - No `aggregateRating` or `review` while `FF_SUPPLIER_REVIEWS` is off. JSON-LD does not depend on `MARKETING_MODE` and is not a feed.
  7. **Sitemap (option b).**
     - `app/sitemap.xml/route.ts` returns a `<sitemapindex>`. The segments are route handlers under `app/sitemaps/` rather than Next metadata `sitemap.ts` files, so the code controls `Cache-Control` (amended at T2-26, f6310e1):
       - `static` (home, about, contact, how-it-works, trade-assurance, sell, help, legal)
       - `categories`
       - `products` (via `generateSitemaps`, chunks of 10,000 by `id` keyset)
       - `suppliers` (same)
       - `help` (published articles)
       - `collections` (only while `FF_COLLECTIONS` is on, active window)
     - Every row passes ADR-006's predicate. `lastModified` is the entity's `updated_at`.
     - Next 16 passes `id` to segment sitemaps as a Promise. The limit is 50,000 URLs per file.
  8. **Release switches (D2).** `FF_RELEASE_M3_QUOTING` (Post RFQ, Request quote, Request custom RFQ) and `FF_RELEASE_M4_ORDERS` (Request order) are a third registry kind, `release`, in `packages/shared/src/feature-flags.ts`:
     - The default is **off in every environment**.
     - `feature_flags` overrides are **ignored** for this kind, so no database toggle can expose a CTA whose target does not exist.
     - They reach the UI through CFG-01.
     - The milestone that ships the target flips the code default in its own PR and re-runs the M2 e2e suite with the switch on.
     - They are release toggles, not business rules. The target routes are protected by their own permissions, not by the switch.
     - They are removed after M4.
  9. **Marketing.**
     - M2 loads no GA4, Meta Pixel/CAPI or Merchant/Commerce feeds, and exposes no `/feeds/*`, whatever `MARKETING_MODE` says (D-11, BR-MKT-01).
     - `MARKETING_MODE=live` stays impossible unless `APP_ENV=production` (`env.ts`, BR-MKT-02).
     - PostHog (D-12) is a no-op without its key and sends no PII or free text.
- **Consequences:**
  - Every public request queries the database. The ADR-006 budgets and the LCP budget (spec 10 §4) are checked in the M2 performance review.
  - Neon Free cold starts can slow the first page after idle (known issue).
  - SEO helpers live in `apps/web/src/server/seo/` (canonical builder, robots decision, JSON-LD builders, sitemap queries) with unit tests.
  - qa asserts no JSON-LD and no sitemap entry for suspended, unverified, pending-revision and hidden-category subjects.
  - Lane requests:
    - backend T2-09 adds the `release` kind.
    - frontend T2-26 implements items 3–7.
- **Sources (consulted 30 Nov 2026):**
  - https://nextjs.org/docs/app/api-reference/functions/generate-metadata
  - https://nextjs.org/docs/app/api-reference/file-conventions/metadata/sitemap
  - https://nextjs.org/docs/app/api-reference/functions/generate-sitemaps (v16: `id` is a Promise; 50,000 URLs per sitemap)
  - https://developers.google.com/search/docs/appearance/structured-data/product-snippet (`offers` satisfies the requirement without rating or review)
  - https://schema.org/AggregateOffer
  - https://schema.org/MadeToOrder
