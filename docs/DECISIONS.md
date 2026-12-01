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
     - **Amendment (solution-architect, 1 Dec 2026; M3 T3-07; CTO D4 in `docs/reviews/M3/scope.md` §9, carry-over C8, exit criterion §3).**
       - **M3 flip.** The M3 PR sets `SHIPPED_RELEASES = ["FF_RELEASE_M3_QUOTING"]` (`packages/shared/src/feature-flags.ts`), so the switch is on in every environment. `./scripts/verify.sh M3` re-runs the M2 e2e suite with it on (regression). An M2 spec that asserted an M3 entry point hidden is rewritten to assert it visible and that its target renders. This is not a loosened assertion: the expected behaviour changed by this decision, and the commit message says so.
       - **Third switch.** `FF_RELEASE_M5_MONEY_SUPPORT` (kind `release`, code default **off**, source "M3 scope D4 (M5 finance, disputes, audit, admin settings and support console pages)") is registered by T3-08 next to the other two. The same rules apply: `feature_flags` rows are ignored, the value reaches the UI through CFG-01, and the target routes keep their own permission checks.
       - **Nav gates.** `ReleaseGate` in `apps/web/src/components/shell/nav-config.ts` becomes `"rfq" | "orders" | "money"`. An item whose switch is off is hidden, and a group left empty disappears (`gatedNav`). The admin and support sidebars apply `gatedNav` as well as `navFor`. Entry points per switch:

         | Switch | Code default after M3 | Entry points (hidden while off) | Removed |
         |---|---|---|---|
         | `FF_RELEASE_M3_QUOTING` (`rfq`) | **on** | Marketplace header "Post RFQ"; WF-001 RFQ band; WF-002/003/004/012 "Post RFQ"; WF-006/007 "Request quote" (inquiry modal, M2 D3); WF-009 "Request Custom RFQ" → `/buyer/rfqs/new?supplier=…`; footer RFQ link; buyer sidebar Inquiries, RFQs and Quotations, bottom-nav RFQs, avatar menu; **supplier sidebar Inquiries, RFQ Marketplace and Quotations, and the admin Trade group (Inquiries, RFQs, Quotations)**, which are M3 pages and get the gate so that the switch hides every M3 entry point at once | after M4 |
         | `FF_RELEASE_M4_ORDERS` (`orders`) | off | WF-007/WF-019 "Request order" (was "Buy Now", D-01); RFQ detail and compare "Order ORD-… created" (plain text while off, D2); WF-048 "View Order"; WF-045 "Convert to order" (SINQ-08); order links in notifications (they point to the quotation while off, ADR-008 item 4.7); buyer sidebar Orders and Shipments, bottom-nav Orders; **supplier sidebar Orders (WF-049) and Shipping (WF-051); admin sidebar Orders (WF-068) and Shipments (WF-070)** | after M4 |
         | `FF_RELEASE_M5_MONEY_SUPPORT` (`money`) | off | **Supplier sidebar Finance** (`/supplier/finance`, WF-053) and any supplier-dashboard tile link to it; **admin sidebar Disputes** (WF-072), **Finance** (WF-071/099), **Audit logs** (`/admin/audit`, WF-074) and **Settings** (`/admin/settings/roles`, the M5 settings area; "Flagging rules" `/admin/settings/verification` is built in M1 and stays ungated); **support sidebar Tickets** (WF-078), **Customer lookup** (`/support/search`) and **Knowledge base** (WF-082) | after M5 |

         The admin (`/admin`) and support (`/support`) dashboards stay ungated: the M0 shells render them with HTTP 200. The `[...rest]` catch-alls still answer 404 for a typed URL. The gate only removes links, and it is not access control.
       - **E2E "no visible nav link returns 404"** (qa, `e2e/shell/nav-no-404.spec.ts`, runs in `verify.sh` M3 and every later milestone). With the code defaults, the spec signs in as one seeded user per workspace role: anonymous and buyer owner on the marketplace; buyer owner and viewer; supplier owner, logistics and finance; staff super_admin, verification, moderator, operations, finance, disputes and support. For each user it collects every visible same-origin `href` from the sidebar (1280 px), the bottom nav (375 px), the account menu and workspace switcher, and the marketplace header and footer. It then loads each unique href with that session and asserts that the final response is not 404 and that the page does not render the in-shell 404 state. A unit test in `packages/shared` asserts `defaultFlagValue` for the three switches in all four `AppEnv` values (M3 on, M4 off, M5 off) and that overrides are ignored.
       - **Lane requests:**
         - backend T3-08: registry entry and unit test.
         - frontend T3-30: gates in `nav-config.ts` and the entry points listed above, plus updates to the `shell.test.ts` expectations.
         - qa: the nav spec and the M2 spec rewrites.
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

## ADR-008 — Trade state machines, cross-entity transitions and order creation on accept
- **Status:** Accepted (solution-architect, 1 Dec 2026; M3 T3-06). Implements BR-GEN-01, BR-GEN-06, BR-GEN-12, BR-INQ-01…08, BR-RFQ-01…10, BR-QT-01…09, BR-ORD-01/03/04, BR-SUP-03, BR-NOT-02…06/15 and CTO decisions D2 and D3 (`docs/reviews/M3/scope.md`). Covers INQ-05…09, SINQ-04/05/07, RFQ-02/03/08/09, BQT-03…06, SQT-04…07, ATRD-11, ASUP-03 (BR-SUP-03 side effect), CRON-02, CRON-03, FLAG-02/03 (hold refusal).
- **Context:**
  - CLAUDE.md fixes the Inquiry, RFQ and Quotation machines, and `docs/WORKFLOWS.md` lists every transition (BR-GEN-01: anything else is 409). `packages/shared/src/status-machines.ts` already has `inquiryMachine`, `rfqMachine` and `quotationMachine`, but nothing enforces them yet, and three rows disagree with WORKFLOWS (item 2).
  - M1/M2 change status only through `transition()` (`apps/web/src/server/audit.ts`): it checks the move against the machine and writes the audit row in the caller's transaction. Tickets and invitations use it the same way.
  - In M3 one user action changes several aggregates. Accepting a quotation changes the quotation, the RFQ, every sibling quotation and creates an order (BR-RFQ-08, D2). Submitting a quotation moves the RFQ or the inquiry. Two buyer members can press Accept on two quotations of one RFQ at the same moment.
  - Several approved rules depend on time (BR-QT-03 validity, BR-RFQ-05 deadline). On Vercel Hobby the jobs run once a day through `staging-cron.yml` (D-26).
  - Quotation revisions are rows with `version` and `parent_quotation_id` (DATABASE_SCHEMA). `quotations.version` is the revision number, not an ADR-005 token.
- **Options:**
  - Concurrency: (a) optimistic only (client `version` on every action); (b) pessimistic row locks (`SELECT … FOR UPDATE`) in a fixed order plus status-guarded updates; (c) SERIALIZABLE isolation with retry.
  - Cross-entity changes: (a) each endpoint writes its own side effects; (b) one shared trade-state module that every endpoint and job calls.
  - Expiry: (a) the job alone decides; (b) the status is a function of time, the job only writes it down, and writes treat an overdue row as already expired.
  - Revision storage: (a) the head row keeps the public ID and is updated to version n+1, the superseded version is copied to a snapshot row; (b) each version is a new row with a new public ID, the newest being live.
- **Decision:**
  1. **One shared module.** Backend adds `apps/web/src/server/services/trade-state.ts`. It is the only code that changes `inquiries.status`, `rfqs.status` or `quotations.status`, and the only code that creates an order from a quotation. Endpoints (INQ/SINQ/RFQ/BQT/SQT/ATRD) and jobs (CRON-02/03, ASUP-03) call it inside their own `db.$transaction`. It exposes at least: `submitQuotation`, `reviseQuotation`, `requestRevision`, `rejectQuotation`, `withdrawQuotation`, `shortlistQuotation`, `acceptQuotation`, `endRfq` (cancel, remove, expire, close), `expireQuotation`, `withdrawForSuspension`, and the inquiry moves (reply, close, convert to RFQ). Every status change inside it goes through `transition()`, so the machine check and the audit row (BR-GEN-06) happen in the same transaction. Reviewers treat a direct `status:` write to these three tables outside this module as blocking (same rule as ADR-006 §9).
  2. **Machine amendments** (backend, `packages/shared/src/status-machines.ts`, with unit tests). WORKFLOWS is the source; the table must match it:
     - Rows carry an optional `flag`. A flagged row counts as absent while its flag is off: `assertTransition`/`transition()` take the resolved flags, and a move that only matches an off row is 409 `invalid_state_transition`. Proposed rows:
       - Inquiry `sent → awaiting_supplier` (`supplier_opened`, system) and `replied → awaiting_supplier` (`buyer_message`): **FF_INQUIRY_STATUS_AUTOMATION** (BR-INQ-13, B-05). The supplier-open trigger is SINQ-05 (read receipt POST), never a GET.
       - Inquiry `quoted → converted_order` on accept (`quotation_accepted`, system): **FF_INQUIRY_STATUS_AUTOMATION** (B-05). Today one unflagged row gives `system` this move from every open status; split it. Supplier Convert to order (`convert_to_order`, `supplier.inquiries.write`, BR-INQ-07) stays approved and unflagged, and its endpoint SINQ-08 is M4.
       - Inquiry `INQUIRY_OPEN → closed` by staff (`close_held`, `admin.trade.manage`): **FF_TRADE_HOLD** (BR-ADM-16, B-70).
       - RFQ `awarded → closed` by the system when the order is Accepted (`order_accepted`): **FF_RFQ_CLOSE_RULES** (BR-RFQ-12, B-07). The trigger is M4. Buyer Close (`close`, `buyer.rfqs.write`) stays approved.
       - RFQ `shortlisted → quotes_received` when the last shortlist is removed (`unshortlist`): **FF_QUOTATION_REASON_CODES** (BR-QT-12, B-74).
       - Quotation `submitted | revision_requested | revised → not_selected` when the RFQ is Cancelled, Expired or Removed (`rfq_ended`, system): **FF_RFQ_CLOSE_RULES** (BR-RFQ-12, B-07).
     - **Fix (approved BR-SUP-03):** `supplier_suspended → withdrawn` must start from all three open statuses (`submitted`, `revision_requested`, `revised`), as WORKFLOWS says. Today it starts only from `revision_requested`.
     - Register `inquiry`, `rfq` and `quotation` in `TRANSITION_AUDIT_EVENTS`. Audit actions are `<entity>.<past tense>`: `inquiry.replied|quoted|awaiting_supplier|closed|converted_to_rfq|converted_to_order`, `rfq.published|quotes_received|shortlisted|unshortlisted|awarded|closed|cancelled|expired|removed`, `quotation.submitted|revision_requested|revised|accepted|rejected|not_selected|withdrawn|expired`. The api-architect uses the same names as `x-audit-event`.
     - Messages, internal notes, assignment, Request quotation (BR-INQ-05) and RFQ edits or deadline extension change no status. The module never calls `transition()` for them. They are audited as plain writes (BR-GEN-07).
  3. **Cross-entity side effects.** Each side effect is part of the same transaction and follows one rule. If the target status equals the current one, or the current status is one in which the WORKFLOWS row says the status stays unchanged, nothing changes. If the move is legal, it is applied with its own audit row. Otherwise the **whole operation** fails with 409 `invalid_state_transition` and `details.entity`.

     | Trigger (endpoint) | Primary change | Side effects |
     |---|---|---|
     | Submit quotation (SQT-05), RFQ quote | quotation `draft → submitted` (`valid_until` set to +14 d if empty, BR-QT-02) | RFQ `published → quotes_received` (BR-RFQ-06). It stays unchanged if already `quotes_received` or `shortlisted`. `quote_count` +1. Any other RFQ status → 409 (RFQ_QUOTABLE also refuses it) |
     | Submit quotation (SQT-05), inquiry quote | as above | inquiry `sent`/`awaiting_supplier`/`replied` → `quoted` (BR-INQ-04). It stays unchanged if already `quoted`. `closed`/converted → 409 |
     | Revise (SQT-07) | `revision_requested → revised` (version n+1, item 7) | none |
     | Shortlist (BQT-03) | `quotations.shortlisted = true` (not a status) | RFQ `quotes_received → shortlisted` (BR-RFQ-07), or no change if already `shortlisted`; any other RFQ status → 409 |
     | Accept (BQT-06) | quotation `submitted`/`revised` → `accepted` (BR-QT-07), `decided_at`, `decided_by_id` | see item 4 |
     | Cancel (RFQ-09), Remove (ATRD-11), Expire (CRON-03) | RFQ live → `cancelled`/`removed`/`expired` (`cancel_reason`/`removed_reason`) | FF_RFQ_CLOSE_RULES on: open quotations → `not_selected` (`rfq_ended`). Off: they stay open, cannot be accepted (the RFQ is no longer live) and expire on validity (CRON-02) |
     | Close (RFQ-08) | RFQ `awarded → closed`, `closed_at` | none. **Close before award is not a transition while FF_RFQ_CLOSE_RULES is off**: RFQ-08 on a live RFQ is 409, and the buyer uses Cancel (BR-RFQ-09). This follows WORKFLOWS and corrects the B-07 workaround text, which said Close moves a live RFQ to `Closed` |
     | Supplier reply (SINQ-04, not internal) | inquiry `sent`/`awaiting_supplier` → `replied`, `first_replied_at` set once (BR-INQ-03) | none; on `replied`/`quoted` no change |
     | Convert to RFQ (INQ-08) | inquiry open → `converted_rfq` | Draft RFQ created with `source_inquiry_id` (BR-INQ-06) |
     | Suspend supplier (ASUP-03) | supplier `suspended` (M1) | each open **RFQ** quotation (`rfq_id` not null, BR-SUP-03) → `withdrawn` (`supplier_suspended`, `withdraw_reason` "Supplier suspended") |

  4. **Accept = one transaction (BR-RFQ-08, BR-ORD-03/04, D2).** `acceptQuotation` runs in this order, and any failure rolls back everything:
     1. Idempotency: BQT-06 is `key-required`. The existing `idempotency_keys` handling replays the stored response for the same key and body.
     2. Lock (item 5), then re-read the rows under the lock: the quotation must be the head row (item 7) in `submitted` or `revised` and not past validity (item 6). If it belongs to an RFQ, the RFQ must be `quotes_received` or `shortlisted` and not past its deadline.
     3. Quotation → `accepted` (actor: the buyer).
     4. RFQ quotation: RFQ → `awarded`, `awarded_quotation_id` = the quotation (actor: the buyer). Every other open head quotation of that RFQ (`submitted`, `revision_requested`, `revised`) → `not_selected` (`other_accepted`). Each of those audit rows has actor `system` with `metadata.triggeredBy` = the buyer user and `metadata.acceptedQuotationId`. Draft quotations of other suppliers are not touched: they can no longer be submitted because the RFQ is not live, and they stay deletable.
     5. Inquiry quotation: no sibling is changed. BR-RFQ-08's Not Selected applies to RFQ siblings only, and no rule limits a buyer to one order per inquiry. The inquiry stays `quoted`. With FF_INQUIRY_STATUS_AUTOMATION on it moves to `converted_order` (`quotation_accepted`, system).
     6. **Order insert** (status `pending_supplier_acceptance`, the order machine's entry state, BR-ORD-03), with audit row `order.created` (actor: the buyer; `after` holds status, quotation public ID and version, total and currency):
        - `buyer_company_id`, `supplier_id` (one supplier, BR-ORD-04), `quotation_id` (the head row), `created_by_id` = caller.
        - `currency` = the quotation's currency. `subtotal_minor` = `quantity × unit_price_minor` (BR-QT-08). `shipping_cost_minor` = `freight_minor`, which is 0 unless FF_QUOTATION_TEMPLATES / BR-QT-11. `total_minor` = subtotal + shipping, and it must equal the quotation's `total_minor`, otherwise 500 and rollback. All values are BigInt minor units with no conversion (BR-GEN-03).
        - `fx_rate_to_usd` = 1 for USD, else the current FX-01 rate for the currency at accept time (BR-GEN-04). A missing rate fails the accept with 409 `fx_rate_unavailable` and writes nothing.
        - `incoterm` and `payment_terms` copied from the quotation (payment terms recorded, no capture, D-01/D-24). No payment row is created; payment tracking starts in M4.
        - `acceptance_deadline` = accept time + 5 days (CLAUDE.md automatic rule, BR-ORD-05). The value is a constant while FF_EDITABLE_ORDER_RULES is off (BR-ORD-31, B-16).
        - `submitted_at` = `status_changed_at` = accept time.
        - `ship_to` = null while **FF_ACCEPT_SHIP_TO** is off (BR-ORD-32, B-69), shown as "To be agreed with the supplier". With the flag on, it holds B-69's snapshot.
        - One `order_items` row: name = the product name, else the RFQ title, else the inquiry's product name, else `Quotation QT-…`. `specs` = `{ quotationId, quotationVersion, description }`. Quantity, unit, unit price and line total come from the accepted version.
     7. Notifications (BR-NOT-05 accept → supplier, BR-NOT-06 order created → buyer and supplier). The in-app rows are written in the transaction, as in M1/M2, so a rolled-back accept never notifies. E-mails go out after commit (`flushNotificationEmails`, sandboxed on staging, BR-NOT-18), and a failed send never undoes the accept. Under D2, order links point to the quotation until M4: buyer `/buyer/rfqs/:rfqId` or `/buyer/inquiries/:inquiryId`, supplier `/supplier/quotations/:quotationId`. Not Selected notices are BR-NOT-20 (B-68) and are sent only with **FF_NOTIFY_TRADE_EVENTS** on.
     8. Response: quotation, RFQ (or null), and the order `{ id: "ORD-…", status: "pending_supplier_acceptance", totalMinor, currency, acceptanceDeadline }`. No order screen, route or link exists until M4 (FF_RELEASE_M4_ORDERS off). J2 asserts the order through the API or the database (D2).
  5. **Concurrency (option b).**
     - Every trade state change runs in one interactive transaction (READ COMMITTED) that begins with `SET LOCAL lock_timeout = '5s'` and `SET LOCAL statement_timeout = '10s'` (carry-over C3). It then locks with `SELECT id, status FROM … WHERE id = $1 FOR UPDATE` (`tx.$queryRaw` with `Prisma.sql`) in one global order: **RFQ → quotations (ascending `id`) → inquiry**. A path that needs the RFQ but knows only the quotation reads `rfq_id` without a lock first (it never changes), then locks in that order.
     - After locking, the module re-reads the status and asserts the transition. The update itself is guarded as well (`updateMany({ where: { id, status: from } })`, which must return `count === 1`), so a missed lock shows up as a 409 and never as a double write.
     - **Double accept:** both requests lock the RFQ first. The second waits, then sees `awarded` and gets 409 `invalid_state_transition` (`details.currentStatus = "awarded"`), so exactly one order exists. The same quotation accepted twice with different keys is serialised on the quotation lock, and the loser sees `accepted`. A lock wait past `lock_timeout` (SQLSTATE 55P03) maps to 409 `concurrent_update` ("Someone else is changing this. Try again."), never 500. Because every path uses the same lock order, deadlocks cannot occur. The API test runs two parallel accepts on one RFQ and asserts one 200, one 409, one order and one `awarded` audit row.
     - **ADR-005 versions are for edits, not actions.** PATCH endpoints send the version they read: RFQ-02 uses `rfqs.version` (S3), and SQT-04 draft edits use a new **`quotations.edit_version int NOT NULL DEFAULT 1`** (S4, CHECK ≥ 1). This is separate from `quotations.version`, the revision number. Action endpoints (submit, shortlist, request revision, reject, accept, withdraw, cancel, close, remove) send no version, because the status guard under the lock protects them. Every status change bumps the entity's `version`/`edit_version`, so an edit started before the action gets 409 `stale_version`.
     - **Jobs** (CRON-02/03) select their rows with `FOR UPDATE SKIP LOCKED` in batches of at most 100 per transaction, looping until a batch comes back empty or 20 batches have run. Rows that a user request is holding are taken on the next run, and item 6 covers the gap. CRON-03 locks each RFQ before its quotations.
     - **BR-SUP-03 (ASUP-03)** locks the open RFQ quotations of the supplier with a waiting `FOR UPDATE` (ascending `id`, batches of 100 in the suspension transaction), so none is skipped. Trade paths never lock the supplier company row, so the M1 suspension order (company first) cannot form a cycle with them.
  6. **Expiry (option b).**
     - BR-QT-03 and BR-RFQ-05 tie status to time. A write therefore treats an open quotation whose validity has passed, or a live RFQ whose `deadline` ≤ now, as **already expired**. It refuses accept, shortlist, revision, submit and deadline extension with 409 `invalid_state_transition` and `details.effectiveStatus = "expired"`, and it writes nothing. M1 `effectiveInvitationStatus` is the precedent. Reads show the effective status, so the badge matches what the server allows.
     - **CRON-02 `quotations-expire`:** open head quotations whose validity has passed → `expired` (`expire`, audit actor `system`). The RFQ and the inquiry do not change. "Quotation expired" notices are BR-NOT-20 (B-68) and are sent only with FF_NOTIFY_TRADE_EVENTS on.
     - **Validity boundary:** `valid_until` is a date. A quotation is valid through the end of that UTC day and expired from 00:00 UTC the next day (`valid_until < UTC date(at)`), matching CRON-01's day logic. The spec does not say whether the date is inclusive, so this is a **proposed default (B-77, BR-QT-13)**.
     - **CRON-03 `rfqs-expire`:** RFQs in `published`, `quotes_received` or `shortlisted`, not deleted, with `deadline ≤ at` → `expired` (`expire`, system), plus the FF_RFQ_CLOSE_RULES side effect from item 3. BR-NOT-15 notices go to the buyer and to every supplier with a non-draft quotation on the RFQ, using the event keys in scope §7.
     - Both jobs are pure functions of the `at` clock (`CronNow`, development and test only) and are idempotent: a re-run finds nothing because of the status guards. They return `CronResult`. They join the existing daily `staging-cron.yml` run (D-26). A daily run is enough because writes already apply item 6.
  7. **Revision storage (option a).** The public ID that buyers, suppliers, notifications and `orders.quotation_id` refer to (`QT-1040`) is the **head row**, and it always holds the current version and the **only live status**.
     - SQT-07, under the lock, copies the head's current commercial fields into a snapshot row (`parent_quotation_id` = head, `version` = n, status frozen as it was). It then updates the head to `version` n+1 with the new fields and moves it `revision_requested → revised`.
     - Snapshot rows are immutable history. They never go through `transition()`, and every list, count, job, predicate and accept filters them out with `parent_quotation_id IS NULL`.
     - The diff (BR-QT-05) is computed from the snapshot and the head.
     - Option (b) was rejected because it would change the public ID on every revision and break notification links and the J2 "QT-A v2" step.
     - The database-engineer picks the snapshot's `public_id` value (it must not use up a `QT` counter value; for example `QT-1040-v1`) and records it in DATABASE_SCHEMA.
  8. **Hold refusal (D3).** While **FF_TRADE_HOLD** is off, FLAG-02/03 refuse `action = hold` for targets `inquiry`, `rfq`, `quotation` and `message` with 422 `not_available`. The `FLAG_RULE_HOLD_UNAVAILABLE_TARGETS` list grows from `["inquiry"]` to those four. A `hold` rule stored before this change keeps being evaluated as `flag`, as in M2.
     - With the flag on, B-70's default applies to inquiry, RFQ and message only. Quotation hold stays refused, because B-70 does not cover it.
     - **Hold is not a status:** the item keeps its status, and nullable `held_at` / `hold_flag_hit_id` columns on `inquiries`, `rfqs` and `messages` (S5, kept by this ADR) mark it. Held items fail RFQ_VISIBLE and the other party's read predicates, and their notifications are suppressed. ATRD-13 Release clears the mark and sends the suppressed notifications. ATRD-14 Close uses `close_held` (inquiry → `closed`), `remove` (RFQ → `removed`) or hides the message.
     - Expiry jobs ignore the hold.
  9. **Errors.** 409 `invalid_state_transition` (with `details.entity`, `details.currentStatus`, `details.attemptedAction` and `details.effectiveStatus` when it applies), `stale_version` (ADR-005), `concurrent_update`, `fx_rate_unavailable`, plus the existing `idempotency_key_reused` and `idempotency_in_progress`. Failed ownership is 404. Impersonation is 403 `impersonation_read_only` before any lock is taken.
- **Consequences:**
  - The status-changing logic for inquiries, RFQs and quotations lives in one tested module. Each endpoint is a thin permission, ownership and schema shell around it. Unit tests cover every machine row (flag on and off). API tests cover every 409 path, the double-accept race, effective expiry and atomic rollback: when the order insert fails, the quotation, RFQ, siblings and audit rows are unchanged.
  - Pessimistic locks serialise writes to one RFQ. That is acceptable at V1 volume, because a lock is held only for one short transaction.
  - Orders created in M3 sit in Pending Supplier Acceptance until M4 ships SORD and CRON-04 (D2; staging data only).
  - Lane requests:
    - **backend:** T3-08/T3-09 implement items 1–2, 5 and 8. The same row change that flags `rfq_ended`/`order_accepted` lands in the shared machine.
    - **database-engineer (T3-04):** S3 `rfqs.version`; S4 `quotations.edit_version` (name fixed here) and `decided_by_id`; S5 `held_at`/`hold_flag_hit_id` on `inquiries`, **`rfqs` and `messages`**; snapshot `public_id` scheme (item 7); a partial index `quotations (rfq_id, status) WHERE parent_quotation_id IS NULL` if the planner needs it.
    - **api-architect (T3-03):** BQT-06 response and the 409 reasons in item 9; `x-audit-event` names from item 2; RFQ-08 refuses a live RFQ while FF_RFQ_CLOSE_RULES is off.
    - **devops:** add CRON-02 and CRON-03 to `staging-cron.yml`.
    - **qa:** J2 asserts the order row (D2).
  - Proposed default logged: **B-77 / BR-QT-13** (validity date inclusive, UTC).
- **References:**
  - https://www.postgresql.org/docs/16/explicit-locking.html (row-level locks, deadlocks)
  - https://www.postgresql.org/docs/16/sql-select.html#SQL-FOR-UPDATE-SHARE (`FOR UPDATE`, `SKIP LOCKED`)
  - https://www.postgresql.org/docs/16/runtime-config-client.html (`lock_timeout`, `statement_timeout`)
  - https://www.prisma.io/docs/orm/prisma-client/queries/transactions (interactive transactions)

## ADR-009 — Cross-company reads of private trade files (UPL-05)
- **Status:** Accepted (solution-architect, 1 Dec 2026; M3 T3-07). Implements scope §3 "UPL-05 change" and carry-over C10, and closes security M1 L-3 / M2 L-3 for the three M3 trade purposes. It applies BR-FILE-06, BR-INQ-09, ADR-004, ADR-008 §8 (hold) and RFQ_VISIBLE (ROLES_AND_PERMISSIONS "Ownership rules"). Contract: UPL-05 in `docs/api/openapi.yaml` (T3-02, 34fc087 / b01f6f0).
- **Context:**
  - UPL-05 (`GET /api/v1/uploads/{id}/content`, `uploadContentLocation` in `apps/web/src/server/services/uploads.ts`) grants a read in two ways. **Ownership:** the caller is the uploader, or the upload's company is the caller's active company for any purpose except owner-only ones. **Attached entity:** `canReadAttachedEntity`. On success it writes `upload.accessed` for every private file and returns a 302 to a 5-minute signed URL (ADR-004).
  - In M3 three private purposes cross company lines. A buyer's `rfq_attachment` must reach suppliers, a supplier's `quotation_attachment` must reach the addressed buyer, and `inquiry_attachment` files on Messages must reach both parties (M2 already allows this). Staff monitoring (ATRD-02/04/06, `admin.trade.view`) reads all three.
  - **Gap found in the current code:** the `Message` case of `canReadAttachedEntity` does not check `messages.is_internal`. A buyer who learns the ID of a file on a supplier internal note can therefore download it, which breaks BR-INQ-09. File IDs are UUIDv7, so they are time-ordered and not unguessable by construction. The case also does not check that the file appears in the message's `attachment_file_ids`.
  - Company membership alone still grants every private purpose (M1 L-3, M2 L-3). For example, a supplier Logistics member, who lacks `supplier.quotations.view`, can read a teammate's quotation files.
- **Options:**
  - (a) Add per-purpose checks inside `uploads.ts` (a second copy of RFQ_VISIBLE and the inquiry/quotation party rules).
  - (b) One trade read-access module that both the trade endpoints and UPL-05 call, with the purpose bound to the attached entity type.
  - (c) Copy files per recipient, or issue long-lived per-party share tokens.
- **Decision: (b).**
  1. **One predicate module.** Backend adds `apps/web/src/server/services/trade-access.ts`, the read-side counterpart of ADR-008's `trade-state.ts`. It exports the single-row checks `canReadRfq`, `canReadQuotation` (head or snapshot), `canReadInquiry` and `canReadInquiryMessage`, each taking `(ctx, row)`, plus the SQL `where` builders used by the lists. These functions are the **only** implementation of "may this caller see this RFQ / quotation / inquiry / message". RFQ-04/05, SRFQ-01/02, INQ-02/03/04, SINQ-01/02/03, BQT-01/02, SQT-01/03 and ATRD-01…06 use them for their 404 checks and list filters, and UPL-05 calls them through `canReadAttachedEntity`. Supplier visibility calls `isRfqVisible` (`packages/shared/src/permissions.ts`) with `quotedSupplierIds`, `invitedSupplierIds` and the supplier's status and level, and adds `held_at IS NULL` (ADR-008 §8). Reviewers treat a second copy of RFQ_VISIBLE or of the party rules (in `uploads.ts`, a page or a DTO builder) as blocking, the same rule as ADR-006 §9 and ADR-008 item 1.
  2. **Purpose ↔ entity binding.** A trade file passes the attached-entity path only when its purpose, its `attached_type` and the entity row all match. The file's ID must also appear in the entity's `attachment_file_ids`. Anything else is `false`, which returns 404.

     | Purpose | `attached_type` | Entity row must be | Readers (any one) |
     |---|---|---|---|
     | `rfq_attachment` | `Rfq` | `rfqs.deleted_at IS NULL`; file ID in `rfqs.attachment_file_ids` | **Buyer:** `buyer.rfqs.view` for `rfq.buyer_company_id`, any status including draft. **Supplier:** `supplier.rfqs.view` for company S **and** RFQ_VISIBLE(rfq, S) **and** not held. A draft RFQ is never open and never quoted, so it is never visible. **Staff:** `admin.trade.view` |
     | `quotation_attachment` | `Quotation` (the head row) | File ID in `attachment_file_ids` of the head **or of one of its snapshots** (ADR-008 item 7, so the buyer keeps the files of earlier versions for the BR-QT-05 diff) | **Supplier:** `supplier.quotations.view` for `quotation.supplier_id`. **Buyer:** `buyer.quotations.view` for `quotation.buyer_company_id`, and only when the head status ≠ `draft` (ROLES: "never Draft quotations"). This includes `withdrawn`, `rejected`, `not_selected`, `expired` and `accepted`, which the buyer still sees in history. **Staff:** `admin.trade.view`. Other suppliers on the same RFQ: never |
     | `inquiry_attachment` | `Message` | `thread_type = inquiry`; message and inquiry not deleted; file ID in `messages.attachment_file_ids` | **Not internal:** `buyer.inquiries.view` for `inquiry.buyer_company_id`; `supplier.inquiries.view` for `inquiry.supplier_id`; staff `admin.trade.view`. **Internal note** (`is_internal`): only `supplier.inquiries.view` for `inquiry.supplier_id`. No buyer and no staff, because BR-INQ-09 says "visible only to the supplier team". **Held** (FF_TRADE_HOLD on, `held_at` set): the sender's company and staff `admin.trade.view`; the other party only after ATRD-13 release (ADR-008 §8) |

     Messages of other thread types (RFQ or quotation threads, BR-RFQ-18, FF_RFQ_MESSAGES off) return `false` until an amendment covers them. The existing M1/M2 cases (Document, Product, ProductRevision, ModerationAppeal, SupplierCompany) are unchanged, except that they also move behind the purpose check.
  3. **Ownership path narrowed for these purposes (M1/M2 L-3 recommendation).** The uploader always keeps the read. A teammate reaches the file through `upload.company_id` only while they hold the purpose's **view** key for that company:
     - `rfq_attachment`: `buyer.rfqs.view`
     - `quotation_attachment`: `supplier.quotations.view`
     - `inquiry_attachment`: `buyer.inquiries.view` or `supplier.inquiries.view`, by company kind

     The keys go in a `view` entry next to `permissions` in `PURPOSE_RULES` (`packages/shared/src/uploads.ts`), exposed as `uploadViewPermissionFor`. `ownershipWhere` keeps its SQL shape for purposes without a view key. M4/M5 purposes (order, shipment, dispute, finance) must declare a view key when they ship. Until then L-3 stays open for them in `docs/SECURITY_AUDIT.md`.
  4. **Attach-time rules (where IDOR starts).** RFQ-01/02, INQ-05, SINQ-04, SQT-02/04 and SQT-07 accept only upload IDs that meet all of these:
     - the caller uploaded them (`owner_id` = caller)
     - the purpose matches the endpoint's purpose
     - the status is `ready`, and the file is not attached and not deleted

     The attach happens inside the write transaction as a conditional `updateMany` (`status: ready, attachedId: null` → `attached_type`, `attached_id`, `status: attached`), and the returned count must equal the number of IDs. This follows the M2 INQ-01 precedent in `services/inquiries.ts`. Errors are 422 `invalid_upload` and 409 `upload_in_use`.
     - RFQ-02 can drop a file. The file row stays attached to the RFQ, so it cannot be re-attached elsewhere, and it is no longer in `attachment_file_ids`, so suppliers lose access while the buyer company keeps it through item 3.
     - SQT-07 copies `attachment_file_ids` into the snapshot (ADR-008 item 7), and new files attach to the head.
  5. **Caching and URLs.**
     - The UPL-05 302 carries `Cache-Control: private, no-store` (today only `no-store`), `Referrer-Policy: no-referrer`, and no `ETag`.
     - Error responses (401/404/429) are `no-store`, which is the `route()` default.
     - The route stays `force-dynamic`, and no CDN or shared cache ever stores a response.
     - The signed URL is minted per request **after** the check, with a lifetime of `DOWNLOAD_URL_TTL_MS` (5 minutes). It is never stored, logged, put in a DTO, rendered into SSR HTML, or included in a notification or e-mail. DTOs and pages carry only `uploadContentPath(id)`.
     - These purposes are `private`, so UPL-09 and `servingUrls` never return a public URL for them (`publicFileIds` already excludes them; a test pins it).
     - `Content-Disposition` follows `dispositionFor`: attachment for non-images and inline for images on the separate storage origin (security M1 L-2).
     - Residual risk (accepted): a reader who loses access keeps an already issued signed URL for at most 5 minutes. We control no headers on the storage host beyond what the signature bounds.
     - The UI links to UPL-05 with plain anchors and no prefetch, the same lesson as D-28.
  6. **Audit (no new rule).** ADR-004 already audits every UPL-05 read of a private file (`upload.accessed`; the code checks `visibility === "private"`), so all three purposes are audited, and impersonation adds `impersonatorId` and `metadata.impersonationId` (BR-IMP-04, M1 S5). Two engineering metadata fields are added so that the security review can tell the cross-company reads apart:
     - `metadata.via`: `owner`, `company`, `entity` or `staff`
     - `metadata.attachedType`

     A 404 writes no row (unchanged). The UPL-05 description in openapi lists only five audited purposes, while the code (and ADR-004) audits every private one. The api-architect aligns the text with the code; the behaviour does not change.
  7. **Rate class.** UPL-05 keeps `read` (300 per 60 s per user). It gets no new class: a file read is one request per click, not one per rendered image, and `public-file` (D-28) is per IP for public bytes only.
  8. **Errors.** Every failed check is **404** `NOT_FOUND` ("Upload"), whatever the reason, so the response never reveals whether the file exists:
     - unknown ID, `pending`, deleted, or detached
     - purpose or type mismatch, or the ID missing from the entity's list
     - the predicate returns false
     - a buyer asking for a draft quotation's file, a buyer or staff asking for an internal-note file, or the other party asking for a held message's file

     An unauthenticated request is 401, and staff without TOTP meet the existing guard. During a "view as" overlay no staff key holds, so the viewed user's rights apply, and the audit row names the staff member.
- **Consequences:**
  - The cross-company rules live in one module that the endpoints and the file route share. A change to RFQ_VISIBLE or to hold behaviour therefore reaches the attachments automatically.
  - `canReadAttachedEntity` grows `Rfq` and `Quotation` cases and a stricter `Message` case. The internal-note gap above is a **must-fix in T3-18**, not a later improvement.
  - **Tests the backend must ship (T3-18; API tests against the real database).** Each 404 case asserts no `Location` header and no audit row. Each 302 case asserts `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and one `upload.accessed` row with `via`.

    | # | Case | Expect |
    |---|---|---|
    | R1 | Buyer A viewer reads A's RFQ file. Buyer B reads it | 302. 404 |
    | R2 | Active supplier, `all_verified` RFQ, published. The same file while the RFQ is draft | 302. 404 |
    | R3 | `exporters_only`: Verified supplier. Verified Exporter | 404. 302 |
    | R4 | `invited`: supplier not invited. Supplier invited | 404. 302 |
    | R5 | RFQ awarded, closed, expired or cancelled: supplier that quoted. Supplier that never quoted | 302. 404 |
    | R6 | Supplier `finance` member (no `supplier.rfqs.view`) of an eligible supplier | 404 |
    | R7 | File dropped by RFQ-02: eligible supplier. Buyer teammate | 404. 302 |
    | R8 | FF_TRADE_HOLD on, RFQ held: eligible supplier (flag off: no hold exists) | 404 |
    | Q1 | Quoting supplier's `sales` member. Another supplier that quoted the same RFQ. Same-company `logistics` member (no `supplier.quotations.view`, item 3) | 302. 404. 404 |
    | Q2 | Addressed buyer viewer on a submitted quotation. The same buyer on a draft. Another buyer | 302. 404. 404 |
    | Q3 | File present only in snapshot v1 after SQT-07: addressed buyer | 302 |
    | Q4 | Withdrawn, rejected, not_selected or expired quotation: addressed buyer | 302 |
    | I1 | Inquiry parties (buyer, supplier). A third buyer. Another supplier | 302. 404. 404 |
    | I2 | Internal-note file: supplier teammate. Buyer of the thread. Staff with `admin.trade.view` | 302. 404. 404 |
    | I3 | FF_TRADE_HOLD on, held supplier message: buyer before release, then after ATRD-13 | 404, then 302 |
    | X1 | Purpose/type mismatch (for example a `verification_document` ID reached through a trade entity, or a row crafted with the wrong `attached_type`) | 404 |
    | X2 | Attach-time: another user's upload, wrong purpose, not `ready`, or already attached, on RFQ-01, SINQ-04 and SQT-02 | 422 / 409, nothing attached |
    | S1 | Staff with `admin.trade.view` (support) on RFQ, quotation and non-internal inquiry files. Staff without it (finance) | 302. 404 |
    | S2 | Super Admin "view as" a buyer: reads exactly what the buyer reads; the audit row names the staff member | as buyer |
    | H1 | DTOs of RFQ-05, SRFQ-02, INQ-04, SINQ-03, BQT-02 and SQT-03 carry only `/api/v1/uploads/{id}/content`, never a storage URL. INQ-04 never lists internal-note file IDs. `servingUrls` never returns a UPL-09 URL for the three purposes | — |

    qa adds one e2e download per party in the journeys: J2, the quoting supplier opens the RFQ file; the buyer opens the quotation file.
  - BR-RFQ-13 (no buyer contact before a quote) covers RFQ fields, not file contents. The platform does not inspect attachments. This matches BR-FILE-05 (no scanning in V1), and no new rule is proposed.
  - **Lane requests:**
    - **backend T3-18** (with T3-10…T3-15 for attach-time):
      - items 1–6 and the test table above
      - the `view` key in `PURPOSE_RULES`
      - the `Cache-Control` change
    - **api-architect (T3-03):**
      - replace "`quotation_attachment`: T3-03" in UPL-05 with item 2's row
      - state that internal-note files are not readable by staff (BR-INQ-09)
      - state that every private purpose is audited, and add `via` to the audit description
      - state the `private, no-store` header
    - **security (M3 review):** close L-3 for the three trade purposes in `docs/SECURITY_AUDIT.md` once R/Q/I/X pass, and keep it open for the M4/M5 purposes.
  - No new blocker: every reader rule above comes from an approved rule, the ROLES ownership table or an accepted ADR.
- **References:** `docs/ROLES_AND_PERMISSIONS.md` (RFQ_VISIBLE, `buyer.quotations.view` "never Draft", view-key grants); `docs/reviews/M1/security.md` L-3; `docs/reviews/M2/security.md` L-3; ADR-004; ADR-008 items 7 and 8; https://www.rfc-editor.org/rfc/rfc9111#section-5.2.2.7 (`private`) and #section-5.2.2.5 (`no-store`).
