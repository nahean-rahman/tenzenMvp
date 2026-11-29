# Founder questionnaire: Tenzen.shop V1 kickoff

Every item has a **recommended answer (★)**.

- Writing **"approved"** accepts every ★ answer.
- To change an item, write its ID and your choice, e.g. `approved except A2=build, B1=hobby`.
- Never paste secrets anywhere. §K lists where *you* put them.

Full reasoning for each item is in `docs/KICKOFF_REPORT.md`. The C-/G- IDs refer to that report.

## A. Scope rulings (C-02 … C-15, G-04)
| ID | Item | Options | ★ Recommended |
|---|---|---|---|
| A1 | Cart, checkout, payment and confirmation (WF-020–023, WF-007 buttons) | build fully · **tracking-only** · defer | **Tracking-only**: an order request with recorded payment terms, no payment capture |
| A2 | Carrier integration, AWB and labels (WF-052, 093, 094) | build · **manual** · defer | **WF-052 manual tracking + carrier links; defer 093/094** |
| A3 | Payout request (WF-054) | build · **history only** · defer | **Settlement history only** |
| A4 | Localization settings (WF-075) | build · **build, English only** · defer | **Build; language locked to English** |
| A5 | Warehouse pick-pack (WF-092) | build · defer | **Defer to V2** |
| A6 | Returns and refunds (WF-096–097) | build · defer | **Defer**; refunds are recorded as dispute outcomes |
| A7 | Payment gateway and FX (WF-103) | build · **FX display rates only** · defer | **FX display rates only (USD/BDT)** |
| A8 | Chargebacks ledger (WF-104) | build · defer | **Defer** |
| A9 | Automated flagging (WF-090) | **rule-based flags** · defer | **Rule-based flags, no scoring** |
| A10 | Unspecified screens (WF-010, 011, 013, 042, 043, 066, 081, 083, 084) | **build per wireframe as proposed features** · defer each | **Build per wireframe**, logged as `proposed` and flagged |
| A11 | Marketing integrations: GA4, Meta Pixel/CAPI, product feeds (C-15) | in V1 (test mode) · **defer** | **Defer**. V1 analytics events go to PostHog in test mode, or none (A12). |
| A12 | Product analytics | **PostHog free, test mode** · none | **PostHog free tier, test project, staging only** |
| A13 | Duplicate dispute screens (C-11) and the role-aware workspace switcher (C-14) | as recommended | **One shared implementation; role-aware switcher** |

## B. Design and content
| ID | Item | ★ Recommended |
|---|---|---|
| B1 | 132 bundled screens are the approved set | **Yes** |
| B2 | Display font **Plus Jakarta Sans** (Outfit dropped) | **Yes** |
| B3 | Token conflicts (C-01) | **Tokens win where defined; add the missing spec-02 tokens (error/danger, teal-700, motion, mobile type)** |
| B4 | Logo SVGs (G-01) | **You supply the mark, lockup, inverse and favicon. Until then, the stand-in from the design system.** |
| B5 | Official contact details (C-05) | **Tell us which set is official.** Until then, a labelled placeholder. |
| B6 | Legal and policy pages, About text (G-02, G-03) | **Placeholders marked "DRAFT – not legal advice" on staging** |
| B7 | Seed data (G-08) | **Spec 11 fictional data only, labelled; sample images labelled; no real companies** |

## C. Stack (ADR-001, ADR-002)
| ID | Item | ★ Recommended |
|---|---|---|
| C1 | Stack | **Next.js + TypeScript full-stack on Vercel** (pnpm monorepo, Tailwind + Radix, Prisma, Postgres) |
| C2 | Database | **Neon Postgres via Vercel Marketplace**; branch `staging` for `develop`; short-lived branches for PR previews |
| C3 | Auth | **Better Auth** (email + password, email verification, mandatory TOTP for staff); Google sign-in **off** in V1 |
| C4 | Files | **Vercel Blob** |
| C5 | Email | **Resend**, sandbox redirect on staging |
| C6 | Search | **Postgres FTS + pg_trgm** |
| C7 | Jobs | **Vercel Cron** (Pro allows frequent runs; Hobby only daily) |
| C8 | Errors | **Sentry free tier** |
| C9 | Support SSO (G-05) | **No external SSO; staff email + password + TOTP** |

## D. Accounts and services (you create; Claude never sees values)
| ID | Service | ★ Recommended | Cost |
|---|---|---|---|
| D1 | Vercel plan | **Pro** (Hobby is non-commercial only; Pro adds a custom `staging` environment and frequent cron) | $20/mo |
| D2 | GitHub plan | **GitHub Pro** (branch protection and rulesets on private repos) | $4/mo |
| D3 | Neon | **Free** via Vercel Marketplace; upgrade only with approval | $0 |
| D4 | Resend | **Free** account | $0 |
| D5 | Sentry | **Free** Developer plan | $0 |
| D6 | PostHog | **Free** (if A12) | $0 |

## E. Budget and limits
| ID | Item | ★ Recommended |
|---|---|---|
| E1 | Monthly infrastructure cap | **USD 50/month.** Expected: Vercel Pro 20 + GitHub Pro 4 = 24. Anything above the cap is escalated as a blocker. |
| E2 | Pre-approved upgrades | **Vercel Pro, GitHub Pro.** Neon Launch (≈ $19/mo, usage-based) only if free limits block M4+, and only after a blocker issue. |
| E3 | Claude usage | **Your existing Claude subscription**; no API-key billing. `MILESTONE_BUDGET_USD` stays unset (subscription). |

## F. Install policy
| ID | Item | ★ Recommended |
|---|---|---|
| F1 | Machine tools | **Approve now:** `brew install pnpm libpq shellcheck`. Install the Playwright browsers through the project. **No** Docker or JDK. |
| F2 | Project dependencies | Allowed **without asking** if every condition holds: from the npm registry; exact pinned version published at least 14 days ago; well-maintained (an official vendor package, or ≥100k weekly downloads, with no open critical advisory); recorded in `pnpm-lock.yaml` and in `docs/TECHNOLOGY_STACK.md`. Anything else becomes a request in `docs/PROGRESS.md`. |
| F3 | MCP servers | **Vercel (official) and Playwright (`@playwright/mcp`, pinned version) only**; GitHub through the `gh` CLI. Nothing else without approval. |
| F4 | Claude Code plugins and skills | **None beyond the kit's 4 skills** without approval |
| F5 | Security scanning in CI. CodeQL and dependency review need paid GitHub Advanced Security on private repos. | **Replace with free tools:** `osv-scanner` (Google, official) + `pnpm audit --audit-level high` + Dependabot alerts; TruffleHog pinned to a release tag. **No** Advanced Security purchase. |

## G. Git, branches and merges
| ID | Item | ★ Recommended |
|---|---|---|
| G1 | Branches | `main` (yours, untouched) · `develop` (staging; created from `main` after approval) · `m<N>-<name>` per milestone, with short feature branches off it |
| G2 | PRs | Every change through a PR; independent `reviewer` agent; CI green before merge |
| G3 | **Auto-merge milestone PRs into `develop`** after all gates pass | **Yes.** This is what lets the program run without you. |
| G4 | Branch protection (needs D2) | `main`: no pushes except yours, no force-push. `develop`: PR + CI required, no force-push. |
| G5 | `CODEOWNERS` placeholder | Replace `@FOUNDER_HANDLE` with `@nahean-rahman` |
| G6 | GOALS M6 wording (C-08) | **Staging deploys from `develop`**; fix the M6 goal text |

## H. Autonomy, parallelism, recovery
| ID | Item | ★ Recommended |
|---|---|---|
| H1 | Max parallel agents | **3** (non-overlapping builders + read-only reviewers; 16 GB Mac) |
| H2 | Permission mode | **Auto mode** with the kit's allow and deny lists and guard hooks |
| H3 | How Phase 2 runs | **The v3 autonomy runner** (launchd → fresh session per milestone, auto-resume). It starts after you do the §K steps. |
| H4 | Mac mini always-on | **Yes**: `pmset` autorestart + no sleep, automatic login for this user, `setup-token` in Keychain |
| H5 | Notifications | **macOS notifications + GitHub `blocker:founder` issues**; ntfy phone push optional (off) |
| H6 | Progress reporting | **GitHub issues and PRs + `docs/PROGRESS.md`**; a daily summary comment on a pinned issue |

## I. Staging
| ID | Item | ★ Recommended |
|---|---|---|
| I1 | Staging URL | **Vercel `staging` custom environment tracking `develop`** (Pro) at its stable `*.vercel.app` URL; no custom domain |
| I2 | Protection | **Vercel Authentication on; tests use the Protection Bypass for Automation header** (secret in GitHub Actions) |
| I3 | Live site | **The live tenzen.shop is never touched**; `main` is not attached to any domain. *Please tell us where it is hosted, so we can avoid it.* |
| I4 | Test accounts | Seeded fictional users; passwords generated in CI and stored only in Vercel/GitHub secrets; **you keep a copy in your password manager** |

## J. Open business rules needing a default (all marked `proposed` until approved)
| ID | Rule | ★ Proposed default |
|---|---|---|
| J1 | Quotation validity default | 14 days, supplier-editable |
| J2 | RFQ expiry default | 30 days after publish |
| J3 | Ticket SLA targets | Use spec 07 values as written; where blank, P1 4h / P2 24h / P3 72h first response |
| J4 | Bank details masking (G-06) | Encrypted; last 4 digits shown; Owner + Finance only |
| J5 | Upload limits (G-09) | Images ≤ 10 MB (jpg, png, webp); documents ≤ 20 MB (pdf); no AV scanning in V1 (known issue) |

## K. Things only you can do (exact steps; no secret ever goes in chat)

Run these in Terminal on the Mac mini:

1. **Vercel CLI login:** `vercel login`
2. **Vercel connector:** open the consent link given in chat. It expires 10 minutes after it was created; ask for a new one if needed.
3. **Upgrades** (if D1/D2 approved):
   - Vercel dashboard → Settings → Billing → **Pro**.
   - github.com/settings/billing → **GitHub Pro**.
4. **After Claude has run `vercel link`:**
   - Vercel dashboard → project `tenzen-mvp` → Storage / Marketplace → **Neon** → Install → connect to the project. This injects `DATABASE_URL` and `DATABASE_URL_UNPOOLED`.
   - Storage → **Blob** → Create → connect. This injects `BLOB_READ_WRITE_TOKEN`.
5. **Accounts:**
   - Resend → create an API key (sending access only).
   - Sentry → create a project and copy its DSN.
   - PostHog → create a test project.
6. **Set values yourself**, pasting them only into these prompts:
   ```
   vercel env add EMAIL_PROVIDER_API_KEY preview      # Resend key
   vercel env add SENTRY_DSN preview
   vercel env add AUTH_SECRET preview                 # generate: openssl rand -base64 32 | vercel env add AUTH_SECRET preview
   vercel env add CRON_SECRET preview                 # same: openssl rand -base64 32 | ...
   vercel env add EMAIL_SANDBOX_REDIRECT preview      # your own inbox for all staging mail
   gh secret set VERCEL_AUTOMATION_BYPASS_SECRET      # from Vercel → Settings → Deployment Protection → Protection Bypass for Automation
   ```
   Repeat for `development` where noted in `docs/ACCESS.md`.
7. **Mac mini always-on:**
   - `sudo pmset -a sleep 0 disksleep 0 autorestart 1`
   - System Settings → Users & Groups → Automatically log in as **shishirmacmini**. FileVault is already off.
8. **Claude long-lived token:** `cd ~/tenzenMvp && ./scripts/tenzenctl.sh token`. It runs `claude setup-token` and stores the token in Keychain; the token is never shown to Claude.
9. **Approve the project MCP servers:** `cd ~/tenzenMvp && claude`, then approve **vercel** and **playwright** when prompted. Then `/exit`.
10. **Start autonomy (after approval):** `cd ~/tenzenMvp && ./ops/macos/install-autonomy.sh`
