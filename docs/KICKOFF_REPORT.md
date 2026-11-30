# Kickoff report: Tenzen.shop V1 (Phase 1, no application code)

- **Prepared by:** CTO session, 29 Nov 2026.
- **Branch:** `m0-kickoff`.
- **Status:** awaiting founder approval. The founder questionnaire is in `docs/KICKOFF_QUESTIONNAIRE.md`.

Nothing in this report is a decision until the founder writes "approved". Approved items are then recorded in `docs/DECISIONS.md`.

---

## 1. Sources: located, verified, imported

Sources were searched for in `~/Downloads` only. The `<PATH>` in the goal was left blank, and every Tenzen material is there.

| Source | Found as | Count | Verification | Imported to |
|---|---|---|---|---|
| Dev kit | `tenzen-claude-kit-v3.zip` (= folder `tenzen-claude-kit 2/`) | v3 "Mac mini edition", 285 files | Folder identical to zip (`diff -r`) | Repo root (README merged, not overwritten) |
| Spec docs | `docs/spec/00–13` + `14-visily-wireframes-legacy.md` | **14 approved + 1 legacy** | Byte-identical to `tenzen-mvp-docs.zip` | `docs/spec/` |
| Wireframes | `design/wireframes/WF-001…WF-132.dc.html` + `Main.dc.html`, `canvas.json` | **132**, no gaps | `design/MANIFEST.sha256` 169/169 OK; all 132 byte-identical to the live artifact `48NCx4bv51fSdVAAbHQhWw` | `design/wireframes/` |
| Tokens and fonts | `design/tokens/tokens.json`, `tokens.css`, `fonts/` (10 woff2) | 1 + 1 + 10 | Manifest OK; `tokens.json` identical to the Design System artifact `1rE7JM8MQnS2b4FHTCH2yf` | `design/tokens/` |
| Design system reference | `design/system/` (README brand book, 25-component React bundle, `index.d.ts`) | 8 files | Manifest OK | `design/system/` |
| Logo / icon SVGs | Not exportable (artifact blobs) | 0 | **Missing** | See G-01 |

**Versions found:**
- v2 copies: `tenzen-claude-kit-v2.zip`, `tenzen-claude-kit 3/`, `tenzen-claude-kit/`, and the root `*.md` files without "(1)".
- v3 duplicates: the files with "(1)" and "(2)".

**Mismatches against the goal:** none. There are 14 specs and 132 wireframes; the one extra spec file is the legacy note, marked superseded.

**Git:**
- The `main` history (GitHub "Initial commit" with `README.md`) is preserved, and the README text was kept with the kit README appended.
- The earlier local v2 repo is kept untouched at `~/tenzenMvp-old-v2`.

---

## 2. Proposed source-of-truth hierarchy

When sources disagree, the higher one wins:

1. **Founder-approved decisions:** `docs/DECISIONS.md` (D-IDs and ADRs).
2. **`CLAUDE.md` fixed domain rules and hard limits.** These were transcribed from the spec, so they normally agree with it.
3. **`docs/GOALS.md`:** milestone acceptance criteria. Its process steps yield to items 1–2; see C-08.
4. **Specs `docs/spec/00–13`:**
   - 08 (workflows and status) and 12 (roles) win over the screen specs 04–07 on behaviour and permissions.
   - 01 wins on scope.
5. **Wireframes `design/wireframes/`:** layout, content and interaction. They never add scope that 01 excludes.
6. **Design tokens `design/tokens/`:** exact visual values (subject to C-01).
7. **Design system reference `design/system/`:** component behaviour and the brand book.
8. **Kit defaults:** templates, scripts and agent prompts.
9. **Legacy spec 14:** context only, never binding.

Rule: when a lower source adds something a higher source does not cover, it is a GAP. It is logged as `proposed` and kept behind an off feature flag until approved; it is never built silently.

---

## 3. Wireframe → spec → route map

All 132 screens are mapped in **`docs/WIREFRAME_SPEC_MAP.md`**:

| Category | Screens |
|---|---|
| Map directly to a spec section and route | 80 |
| Shared shell, components or overlays (no route of their own) | 17 |
| Spec GAPs (no or partial spec) | 15 |
| CONFLICT with spec 01 scope or another source | 16 |

"Proposed" routes cover screens that spec 03 does not route.

---

## 4. Contradictions, each with a recommended resolution

| ID | Contradiction | Sources | Recommendation |
|---|---|---|---|
| C-01 | Visual values differ: card fill (spec white vs tokens `#f6f7f9`), radius md/lg 8/12 vs 6/8, h3 20/28 vs 18/24, display weight 800 vs 700, focus ring (3px orange at 35% vs 2px `#c34d00` ring with a gap), success `#1F9D55` vs `#059669`. The tokens lack error/danger, `blue-700` text and motion. | 02 vs `tokens.json` | **Use the tokens for every value they define**, because the wireframes were built on them. **Add the missing tokens from spec 02**: `error #D93A3A` / `#FCEBEB` / text `#A12424`, `slate-teal-700 #4A6F7A` for small teal text (fixes the AA failure), motion durations and easing, and spec-10 mobile type sizes. Record the result in ADR-DS-001. |
| C-02 | Cart, checkout, payment and order confirmation (WF-020–023), plus "Add to Cart / Buy Now" on WF-007 | 01 out-of-scope ("no in-platform payments") vs wireframes | **Tracking-only:** "Place order" from an accepted quotation or a direct order request creates an order in `Pending Supplier Acceptance` with payment terms recorded. There is no payment capture. WF-022 shows payment instructions and terms only. |
| C-03 | Carrier integration, AWB and label printing (WF-052, 093, 094) | 01 "no live carrier APIs" | WF-052 becomes **manual tracking entry plus carrier links**. **Defer** WF-093 and 094 to V2. |
| C-04 | Payout request (WF-054), payment gateway and FX (WF-103), chargebacks (WF-104) | 01, 08 | WF-054: **settlement history only**, with no payout request. WF-103: **FX display rates only** (USD/BDT); no gateway. WF-104: **defer**; refunds are recorded on the dispute outcome. |
| C-05 | Contact details: wireframe footer (Dhaka address, +880 1601-622105, tenzenbd@gmail.com, DBID number) vs spec 13 ("placeholders") vs legacy 14 (support@tenzen.shop, "Registered in US & BD") | WF-116/130, 13, 14 | **Founder to confirm.** Until then, show a labelled placeholder on staging. |
| C-06 | Localization settings (WF-075) | 01 "English only" | **Build** the system settings; the language selector is **disabled with "English only at launch"**. |
| C-07 | Automated flagging rules (WF-090) | 01 "no automated fraud scoring" | **Rule-based flags only** (for example a missing document or expired licence), admin-editable, no scoring. Alternative: defer. |
| C-08 | M6 goal says "main is deployed to the staging domain", but the branch model says `develop` = staging and `main` is founder-only | GOALS M6 vs CLAUDE.md | **Staging deploys from `develop`.** Amend the M6 goal text after approval (governance file change). |
| C-09 | Warehouse pick-pack (WF-092): Tenzen holds no inventory in the spec | 01, 08 | **Defer** to V2. |
| C-10 | Returns and refunds (WF-096, 097): not in spec | 01, 08 | **Defer.** Disputes (WF-105–109) cover refunds as an outcome. |
| C-11 | Duplicate dispute screens: WF-072/073 (admin) vs WF-105–109 (disputes module) | wireframes | **One implementation:** WF-106/107 are the dispute list and detail routes; WF-072/073 are the same routes in the admin context, sharing components and tests. |
| C-12 | App ownership mislabelled in the inventory: WF-087 (resubmission) and WF-105 (dispute intake) are supplier or buyer facing; WF-095 (delivery confirmation) is a buyer action in 08 | inventory vs 08 | Re-assign app and route as in `WIREFRAME_SPEC_MAP.md`. |
| C-13 | Order payment status in 08 (`Awaiting Payment → Payment Received → … → Refunded`) implies payment collection | 08 vs 01 | Keep the statuses as **tracking records** set by Finance staff, with no funds movement in the platform. |
| C-14 | Portal switcher: wireframes show "Buyer Portal" on every app; 13 says to show only the user's roles | WF-115 vs 13 | Follow 13: a role-aware workspace switcher. |
| C-15 | Marketing integrations (GA4, Measurement Protocol, Meta Pixel and CAPI, Merchant Center and Meta Commerce feeds) appear in the kit but not in specs 00–13; spec 13 names PostHog | kit vs 13 | **V1: PostHog (or none) in test mode**, analytics events per 13 DoD. **Defer** GA4 and Meta to post-V1. |
| C-16 | Breakpoints: spec 10 uses 375/768/1280/1440; the goal asks for 390/768/1440 | 10 vs goal | Test **375, 390, 768, 1280 and 1440**. |
| C-17 | Search: 13 recommends Meilisearch/Typesense; the kit suggests Postgres full-text for V1 | 13 vs kit | **Postgres FTS + `pg_trgm`** for V1 (no extra service). Revisit if p95 > 300 ms. |
| C-18 | Copyright "© 2025" in the wireframes | WF footers | Use the current year dynamically. |

## 5. Gaps: missing requirements, assets and decisions

| ID | Gap | Needed by | Recommendation |
|---|---|---|---|
| G-01 | **Logo SVGs** (mark, lockup, inverse) and the favicon | M0 | Founder supplies them. Interim: the stand-in rebuilt in the design-system bundle. |
| G-02 | Legal and policy text (Terms, Privacy, Refund/Dispute, Shipping, Verification criteria WF-089) | M2 | Approve placeholders marked "DRAFT – not legal advice" on staging. |
| G-03 | About Us content (WF-129) | M2 | Labelled placeholder until supplied. |
| G-04 | Screens with no spec: WF-010 collections, WF-011 featured suppliers, WF-013 saved searches, WF-042 CSV import, WF-043 moderation appeal, WF-066 HS codes, WF-081 SLA rules editor, WF-083 KB editor and suggested replies, WF-084 support settings | M1–M5 | **Build** per the wireframe as `proposed` features behind flags (default **on** for staging review). Alternative: defer each. |
| G-05 | Support SSO (WF-076): no provider given | M0 | V1: same staff login with **email + password + mandatory TOTP** (as admin); no external SSO. |
| G-06 | Supplier bank details (WF-032): storage and masking rules | M1 | Encrypt at the application level; mask in the UI (last 4); Finance and Owner only. |
| G-07 | Product imagery licensing for seed data | M0 | Neutral placeholders labelled "sample image"; no third-party photos. |
| G-08 | Seed: spec 11 supplies fictional companies; the goal says no invented sellers or products | M0 | Use **only** the spec 11 data, labelled fictional, plus clearly labelled placeholders. |
| G-09 | Upload virus scanning (13) | M1 | MIME and size limits, an image re-encode, and PDF only for documents; real AV scanning deferred (logged as a known issue). |
| G-10 | Notification email templates and copy | M3 | Generate from spec 08 §L wording; staging redirects all mail to a sandbox address. |
| G-11 | HS-code reference data source | M1 | Founder-supplied list or a public WCO chapter-level list (chapters only). |

---

## 6. Proposed stack and architecture (ADR-001 draft)

| Layer | Proposal | Reason |
|---|---|---|
| App | **Next.js (App Router) + TypeScript**, a single app with route groups `(marketplace)`, `buyer`, `supplier`, `admin`, `support` | Spec 13, one deploy, SEO for the marketplace |
| Repo | **pnpm workspace**: `apps/web`, `packages/ui` (token-driven components), `packages/db` (Prisma schema, migrations, seed), `packages/shared` (Zod schemas, status machines, permissions) | Shared validation between the API and the UI (CLAUDE.md) |
| UI | Tailwind CSS mapped to `design/tokens` + Radix primitives (shadcn pattern), re-implementing the 25 reference components | Spec 02/13; accessible primitives |
| API | Next.js Route Handlers under `/api/v1/*`, **OpenAPI 3.1 written first** (`docs/api/openapi.yaml`), Zod-validated, with a role + ownership guard middleware | CLAUDE.md "contract first" |
| Data | **PostgreSQL on Neon** via the Vercel Marketplace; **Prisma** ORM and migrations; money as integer minor units + ISO currency; an audit log table written in the same transaction as every state change | Spec 09, CLAUDE.md |
| Auth | **Better Auth** (open source, self-hosted in our Postgres): email/password, email verification, **TOTP 2FA mandatory for staff**, 30-min staff session timeout, roles per spec 12. Google sign-in optional. To confirm at M0 (C9). | Auth.js joined Better Auth in 2025; avoids a paid hosted provider |
| Files | **Vercel Blob** (private uploads for documents, public for product images), MIME and size validation | One vendor; no extra account |
| Email | **Resend**, sandboxed: every staging email goes to `EMAIL_SANDBOX_REDIRECT` | Spec 13 |
| Jobs | **Vercel Cron** hitting `/api/cron/*`, protected by `CRON_SECRET`; auto-cancel, auto-confirm, clearance eligibility and SLA timers with an injectable clock | GOALS M4 |
| Search | Postgres FTS + `pg_trgm` | C-17 |
| Observability | Sentry (free tier) for errors; analytics per C-15 | Spec 13 |
| Tests | Vitest (unit), Vitest + a real Postgres (API and integration), Playwright (E2E tagged `@WF-xxx` / `@J1–4`, 5 viewports), axe-core (accessibility), Lighthouse CI | GOALS |
| CI/CD | GitHub Actions (`ci.yml` with a Postgres service, `e2e-preview.yml` against Vercel deployments, `security.yml`); Vercel Git integration for previews | Kit |

Alternatives considered:
- **Spring Boot backend:** rejected. It means two deploys, and the Vercel Container Runtime is in beta and scales to zero.
- **Clerk:** rejected. It is paid beyond its free tier and stores users outside our database.

---

## 7. Agents, skills, MCP servers and tools

| Kind | Item | Source | Status |
|---|---|---|---|
| Agents | The kit's 18 specialists (`.claude/agents/`) | Kit (local files) | Present. **Load only when Claude runs inside `~/tenzenMvp`.** This session started in `~`, so they are not loaded (see §10). |
| Skills | `milestone-cycle`, `checkpoint`, `docs-sync`, `tooling-discovery` | Kit | Present |
| MCP | Vercel `https://mcp.vercel.com` (official, OAuth, read-only via the hook) | Vercel | Project server pending approval; the account connector is connected but **needs team-scope approval** |
| MCP | Playwright `@playwright/mcp` | Microsoft (official) | Pending approval. **Pin the version** instead of `@latest`. |
| CLI | pnpm | Homebrew `pnpm` (or npm) | **Missing** (Node 26 has no corepack) |
| CLI | PostgreSQL client (`psql`) | Homebrew `libpq` | **Missing** |
| CLI | Playwright browsers | `pnpm exec playwright install chromium webkit` | **Missing** (installed at M0) |
| CLI | shellcheck | Homebrew `shellcheck` | **Missing** (used by the kit's script checks) |
| CLI | Docker | Docker Desktop | Missing. **Not needed:** tests use Neon branches, and CI uses a Postgres service. |
| CLI | Neon CLI | npm `neonctl` | Optional; not needed if Neon is managed through Vercel |
| CLI | JDK | — | Not needed (no Spring Boot) |
| Plugins | none | — | No Claude Code plugins required |

---

## 8. Access preflight by milestone (run 29 Nov 2026)

| Capability | Needed by | Result | Fix |
|---|---|---|---|
| GitHub auth (`gh`) | M0–M6 | ✅ `nahean-rahman`, scopes repo, workflow, read:org, gist | — |
| Repo admin and push | M0–M6 | ✅ admin=true, push=true, private | — |
| Push branch and open PR | M0–M6 | See `docs/CAPABILITY_VALIDATION.md` § Access checks (throwaway branch + draft PR) | — |
| **Branch protection / rulesets on a private repo** | M0 | ❌ HTTP 403 "Upgrade to GitHub Pro" | Q-B3: GitHub Pro ($4/mo), or rely on the kit hooks + `merge-milestone.sh` gates |
| GitHub Actions | M0–M6 | ✅ Triggered on draft PR #1. `ci`: docs PASS (44), traceability PASS (132); stack steps "not configured" (expected until M0). `secrets` (TruffleHog) ✅ | — |
| **Dependency review / CodeQL (security.yml)** | M0–M6 | ❌ "Dependency review is not supported … needs Dependency graph + GitHub Advanced Security" (paid for private repos) | Q-F5: replace with free `osv-scanner` + `pnpm audit` + Dependabot alerts; keep TruffleHog (pinned). Also bump actions off the deprecated Node 20 runtime (`actions/checkout@v5`) |
| Vercel CLI login | M0–M6 | ❌ Logged out | Founder: `vercel login` |
| Vercel connector (claude.ai) | M0–M6 | ⚠️ Connected; 403 on scope `nahean-rahman-s-projects` | Founder opens the consent link (given in chat) |
| Vercel plan | M0–M6 | ⚠️ Hobby (personal scope, no team). **Hobby is limited to personal, non-commercial use**, and Tenzen.shop is commercial. Custom environments and multiple daily cron runs also need Pro. | Q-B1: Vercel Pro |
| Vercel project | M0 | ❌ None linked | `vercel link` after login (M0, devops) |
| Neon Postgres | M0 | ❌ Not provisioned | Founder: Vercel dashboard → Marketplace → Neon → install for the project |
| Prisma migrations | M0 | ⏳ After Neon | — |
| Auth, storage, email, Sentry | M0–M5 | ❌ Not provisioned | Blob: created in Vercel (no new account). Resend and Sentry: founder creates accounts (Q-D) |
| Playwright / browser automation | M0–M6 | ❌ Browsers not installed; MCP pending approval | Installed at M0 under the install policy |
| Dependency installs | M0 | ⚠️ pnpm missing; npm 11.20 OK | `brew install pnpm libpq shellcheck` (within policy) |
| Claude Code | all | ✅ 2.1.332 (≥ 2.1.259 required for `--permission-prompts`); auto mode in use in this session | — |
| Session recovery: autonomy runner | all | ❌ Not installed. `pmset autorestart 0`, sleep 1, automatic login **off**, FileVault off, no launchd job, no `setup-token` | §10 and founder steps |
| Machine | all | ✅ macOS 15.8, arm64, 16 GB RAM, 398 GB free | — |

---

## 9. Staging URL and preview protection

- **Fixed staging URL:** Vercel's stable branch alias for `develop`: `https://<project>-git-develop-<scope>.vercel.app`, with project `tenzen-mvp` and scope `nahean-rahman-s-projects`. The exact host is recorded in DECISIONS after `vercel link`.
  - On **Pro**, use a **custom environment `staging`** tracking `develop`, with its own environment variables and Neon branch.
  - On Hobby, use branch-scoped Preview variables.
- **Protection:** Vercel Authentication (Standard Protection) stays **on**, so staging is never public.
- **Automated tests** send `x-vercel-protection-bypass: $VERCEL_AUTOMATION_BYPASS_SECRET`. "Protection Bypass for Automation" is available on all plans. The secret is generated in the Vercel dashboard and stored by the founder as a GitHub Actions secret. It is never printed.
- **`ROBOTS_NOINDEX=true`, `APP_ENV=staging`, `MARKETING_MODE=off|test`** on staging.
- **Database:** a dedicated Neon branch `staging` for `develop`. PR previews use short-lived Neon branches if branch quota allows (Free plan: 10 per project); otherwise they share a `preview` branch.

---

## 10. Context, session recovery and checkpoints

- **This session started in `~`, not the repo.** As a result:
  - project `CLAUDE.md` is not auto-loaded
  - the 18 kit agents are not loaded
  - the hooks (`guard-bash`, SessionStart re-injection, PreCompact checkpoint) are not loaded
  - `.claude/settings.json` permissions are not loaded
  
  **Recommendation:** run Phase 2 from a session started inside `~/tenzenMvp`, either the autonomy runner or `cd ~/tenzenMvp && claude`, so the guard rails apply.
- **Persistent state:**
  - `docs/PROGRESS.md` (new; per the goal)
  - `docs/PROJECT_STATUS.md` and `docs/PROGRAM_STATE.json` (kit)
  - `docs/checkpoints/`
  - Git is the source of truth, and every task group ends in a commit and push.
- **Autonomy runner (v3):**
  - `ops/macos/install-autonomy.sh` + `scripts/supervisor.sh`, which launches `run-program.sh`
  - fresh session per milestone, resume after power cut or usage limit, network wait
  - Prerequisites the founder must do by hand: automatic login, `claude setup-token` via `./scripts/tenzenctl.sh token`, and `sudo` for `pmset`.
- **Context windows:** each milestone runs in a fresh session with clean context. Within a session, compaction plus the SessionStart hook re-injects status.
- **Parallel agents:** limited to builders working on non-overlapping files (CLAUDE.md, ORCHESTRATION).

## 11. Policies proposed for approval

See `docs/KICKOFF_QUESTIONNAIRE.md` §B–§J (budget, installs, branches and merges, parallelism, autonomy).
