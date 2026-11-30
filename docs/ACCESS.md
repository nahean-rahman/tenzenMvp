# Access and credential inventory

**This file never contains secret values.** It lists names, locations, permissions and verification status only.

- Secret values are set by the founder (`scripts/ops/staging-secrets.sh`, `scripts/ops/staging-email.sh`, provider dashboards); the scripts generate values locally and never print them.
- Claude checks **names and types only** (Vercel REST `GET /v10/projects/tenzen-mvp/env` → key/type/target, `gh secret list`).

Status key: ✅ verified · ⚠️ partial · ❌ missing · ⏳ after an approval or earlier step · n/a not used

Last verified: **29 Nov 2026, 12:10 PST** (names only), after preview `d00285d` READY with `/api/health` `db: ok`.

## Services

| Service | Purpose | Account / scope | Permissions needed | Status | Expiry / rotation |
|---|---|---|---|---|---|
| GitHub | Repo, PRs, Actions, issues | `nahean-rahman/tenzenMvp` (private, Free plan) | `gh` scopes `repo`, `workflow`, `read:org`; repo admin | ✅ auth, admin, push. Branch protection unavailable on Free (accepted, D-26; B-02) | `gh` OAuth token in macOS Keychain |
| Vercel CLI | link, deploy previews, REST API | `nahean-rahman-s-projects` | project member | ✅ logged in (founder); project `tenzen-mvp` linked | CLI token never read |
| Vercel project | hosting | `tenzen-mvp` (`prj_jAjKavgatOUytJ6bRtqKst8Qj31D`), Git-connected to `nahean-rahman/tenzenMvp`, root `apps/web`, Node 24 | — | ✅ Hobby (D-26). Vercel Authentication on all deployments; `main`/production builds disabled | — |
| Vercel connector (claude.ai MCP) | read-only inspection | same scope | scope consent | n/a — not needed (CLI covers it) | — |
| Neon Postgres | staging database | Vercel Marketplace, resource `tenzen-staging` (free_v3, iad1), Preview only | integration on project | ✅ connected; migrations + seed applied by preview builds | Rotate in the Neon console |
| Vercel Blob | file uploads | store `tenzen-staging-files` (**private**, iad1), Preview only | read-write token | ✅ connected (ADR-004) | Rotate in the Vercel dashboard |
| Resend | transactional email | founder account; **test mode** (no verified domain) | API key (sending access) | ⚠️ key set on Preview; sender/redirect pending `staging-email.sh` (B-45) | Rotate yearly or on exposure |
| Sentry | error tracking | — | DSN | n/a for now (non-blocking, D-26) | — |
| PostHog | product analytics (test) | — | project key | n/a for now (non-blocking, D-26) | — |
| Claude Code (runner) | headless sessions | founder subscription (Max) | `claude setup-token` | ❌ not used (interactive sessions) | — |
| Playwright | E2E | local + CI | — | ✅ chromium installed locally; CI installs per run | — |

## Environment variables

`.env.example` holds the names only. "Where set": `V:preview` = Vercel Preview (staging = `develop` branch URL), `GH` = GitHub Actions secret. Development/test need none (embedded PostgreSQL, ADR-003).

| Variable | Purpose | Where set | Type | Set by | Status |
|---|---|---|---|---|---|
| `APP_ENV` | `staging` on Preview | V:preview | encrypted | founder script | ✅ |
| `ROBOTS_NOINDEX` | `true` on Preview | V:preview | encrypted | founder script | ✅ |
| `MARKETING_MODE` | `off` | V:preview | encrypted | founder script | ✅ |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` (+ `PG*`, `POSTGRES_*`, `NEON_PROJECT_ID`) | Neon pooled / direct | V:preview | encrypted | Neon integration | ✅ |
| `BLOB_READ_WRITE_TOKEN` | private Blob store | V:preview | encrypted | Blob store connection | ✅ |
| `AUTH_SECRET` | Better Auth signing | V:preview | sensitive | founder script | ✅ |
| `CRON_SECRET` | protects `/api/cron/*` | V:preview | sensitive | founder script | ✅ |
| `BANK_DETAILS_ENCRYPTION_KEY` | supplier bank details (D-25 J4) | V:preview | sensitive | founder script | ✅ |
| `SEED_USER_PASSWORD` | fictional `@example.test` accounts (rotated 29 Nov 2026; 37 accounts re-hashed) | V:preview | sensitive | founder script | ✅ |
| `EMAIL_PROVIDER_API_KEY` | Resend | V:preview | sensitive | founder (dashboard/CLI) | ✅ |
| `EMAIL_FROM` | sender; test mode = `Tenzen Staging <onboarding@resend.dev>` | V:preview | encrypted | founder script | ⚠️ currently `@example.test` (Resend rejects it) → run `staging-email.sh` |
| `EMAIL_SANDBOX_REDIRECT` | every staging email goes here; test mode = `delivered@resend.dev` | V:preview | encrypted | founder script | ❌ → run `staging-email.sh`; until set, staging uses the outbox (no email sent) |
| `APP_BASE_URL` | canonical base URL | — | — | not needed on Preview (derived from `VERCEL_BRANCH_URL`) | n/a |
| `SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST` | errors / analytics | — | — | founder, optional | n/a (D-26) |
| GA4 / Meta / feed variables | **deferred (D-11)** | — | — | — | n/a |
| `GOOGLE_CLIENT_ID/SECRET` | Google sign-in (off in V1) | — | — | — | n/a |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | CI past Vercel Authentication | GH (+ registered on the Vercel project) | secret | founder script | ✅ |
| `STAGING_SEED_USER_PASSWORD` | CI sign-in as seed accounts on staging | GH | secret | founder script | ✅ |
| `TEST_SUPPORT_SECRET` | M1: enables the non-production test-support API `/api/test-support/*` (TSUP-01..05) for remote e2e. Must never be set for production; startup refuses it there | V:preview | sensitive | founder script (M1 version) | ❌ pending (B-54, as logged 30 Nov 2026) |
| `STAGING_TEST_SUPPORT_SECRET` | M1: the same value for `e2e-preview.yml` | GH | secret | founder script (M1 version) | ❌ pending (B-54) |
| `STAGING_CRON_SECRET` | M1: copy of `CRON_SECRET` for `staging-cron.yml`. The script rotates `CRON_SECRET` on Vercel Preview when it creates this | GH | secret | founder script (M1 version) | ❌ pending (B-54); `staging-cron` skips until set |

## Verification log
See `docs/CAPABILITY_VALIDATION.md` § Access checks and `docs/BLOCKERS.md` B-01 (closed 29 Nov 2026).
