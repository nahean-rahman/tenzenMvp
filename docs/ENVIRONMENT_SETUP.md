# Environment setup
Owner: devops-engineer. Stack and versions: `docs/TECHNOLOGY_STACK.md`. Decisions: ADR-001, ADR-003.

## Prerequisites (versions)
- macOS or Linux. On Windows use WSL2.
- Node.js 22 or newer (`engines.node` is `>=22`; CI uses Node 24; Prisma officially supports 20.19+, 22.12+ and 24+).
- pnpm 12 (the repo pins `packageManager: pnpm@12.23.0`). Install with `brew install pnpm`.
- Git and the GitHub CLI (`gh`) for PRs. No Docker is needed (ADR-003).

## One-command setup (`./scripts/setup.sh`)
The script checks the tools, runs `pnpm install --frozen-lockfile`, installs the Playwright chromium browser and starts the local database. It is safe to re-run. Manual equivalent:

```bash
pnpm install                          # installs all workspaces, runs allowed build scripts
node scripts/db-local.mjs start       # starts local PostgreSQL on localhost:54329
pnpm db:generate                      # generates the Prisma client
pnpm exec playwright install chromium # test browser
pnpm dev                              # http://localhost:3000
```

## Local database (embedded PostgreSQL, no Docker)
`scripts/db-local.mjs` runs a persistent PostgreSQL 16 cluster from the `embedded-postgres` package.
- `node scripts/db-local.mjs start | stop | status | url [database]`
- Data lives in `.local/pg` (git-ignored); log in `.local/pg.log`; port 54329; databases `tenzen_dev` and `tenzen_test`.
- The cluster listens on 127.0.0.1 only. Its credentials (`postgres` / `postgres`) are fixed, non-secret development values.
- To reset: `node scripts/db-local.mjs stop && rm -rf .local/pg`, then start again.
- Apply migrations to the dev database: `pnpm db:migrate:deploy`. Seed (fictional data only): `pnpm db:seed`.
- Seed accounts: the seed (`packages/db/seed`) creates fictional users on `@example.test`. Their password comes from `SEED_USER_PASSWORD` (at least 10 characters). Only when `APP_ENV` is `development`, `test` or `local` and the variable is unset, it uses a documented dev-only constant. On staging the variable is mandatory and the seed fails without it. The seed refuses to run with `APP_ENV=production`. Accounts and details: `docs/DATABASE_SCHEMA.md`.
- With no `DATABASE_URL`, development and test fall back to this cluster. Staging and production require real values and fail fast otherwise (`apps/web/src/env.ts`).

`scripts/with-db.mjs [--empty] [--keep] <command>` runs a command against a fresh, uniquely named throwaway database with all migrations applied, then drops it. If `DATABASE_URL` is already set (CI) it uses that server, but only when the host is local, so it can never create databases on Neon.

## Running tests
| Command | What it does |
|---|---|
| `pnpm lint` | ESLint (flat config), zero warnings allowed |
| `pnpm typecheck` | Prisma generate, `tsc` per workspace, and the root tests/e2e/config project |
| `pnpm test:unit` | Vitest project `unit` (`packages/*/src` and `apps/web/src`) |
| `pnpm test:api` | Vitest project `api` (`tests/api`) against a real PostgreSQL via `with-db` |
| `pnpm db:migrate:check` | Applies all migrations to an empty database, then fails on drift between migrations and `schema.prisma` |
| `E2E_GREP=@smoke pnpm e2e` | Builds and starts the app on port 3100 (`E2E_PORT=3101` picks another port, e.g. for a second worktree running at the same time), runs Playwright at widths 375, 390, 768, 1280 and 1440. Fails if no test matches `E2E_GREP` |
| `PLAYWRIGHT_BASE_URL=<url> pnpm e2e` | Runs against a deployed URL; no database or server is started. Set `VERCEL_AUTOMATION_BYPASS_SECRET` (CI secret) when the deployment is protected; Playwright then sends the `x-vercel-protection-bypass` header |
| `./scripts/verify.sh ci` | The CI gate: lint, typecheck, unit, migrations, API, docs, traceability structure |
| `pnpm build && node scripts/bundle-budget.mjs` | First-load JS budget for key public routes (CI job `bundle-budget`; budgets in `scripts/bundle-budget.json`) |
| `./scripts/verify.sh M<N> [--base-url URL]` | Milestone gate, including cumulative e2e |
| `node scripts/wf-coverage.mjs [playwright-report/results.json] [--strict]` | Per WF-001…WF-132 and `@J1`…`@J4`: tests ran / passed / skipped / failed in a Playwright JSON report (written by every `pnpm e2e` run). `--strict` fails when an in-scope WF-ID has no passing test (the staging D1 gate) |
| `BASE_URL=<url> SEED_USER_PASSWORD=… TEST_SUPPORT_SECRET=… node scripts/lighthouse-staging.mjs` | Lighthouse gate on the six staging pages (mobile perf ≥ 85, a11y ≥ 95); `LH_RUNS` sets the runs per page (default 3). Values come from your shell environment |

## Environment variables (names only)
Values are never committed and never printed. Local development needs none of them. Set real values in Vercel (staging) or GitHub secrets (CI). See `.env.example` and `apps/web/src/env.ts`.

`APP_ENV`, `APP_BASE_URL`, `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `AUTH_SECRET`, `CRON_SECRET`, `BANK_DETAILS_ENCRYPTION_KEY` (M1), `ROBOTS_NOINDEX`, `MARKETING_MODE`, `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM`, `EMAIL_SANDBOX_REDIRECT`, `BLOB_READ_WRITE_TOKEN`, `SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`, `SEED_USER_PASSWORD` (seed only).

Test and CI only: `E2E_GREP`, `PLAYWRIGHT_BASE_URL`, `VERCEL_AUTOMATION_BYPASS_SECRET`, `TEST_SUPPORT_SECRET` (M1; also set on staging for remote e2e, never in production).

GitHub Actions secret names: `VERCEL_AUTOMATION_BYPASS_SECRET`, `STAGING_SEED_USER_PASSWORD`, and from M1 `STAGING_TEST_SUPPORT_SECRET` and `STAGING_CRON_SECRET` (created by `scripts/ops/staging-secrets.sh`; all four exist since 5 Dec 2026, `gh secret list`, T6-11). `.env.example` lists `BANK_DETAILS_ENCRYPTION_KEY` but still not `TEST_SUPPORT_SECRET` (B-54, agents may not edit `.env*`). The staging secrets are due for rotation by the founder (B-109, security S6-1).

Rules enforced in code:
- `APP_ENV` is one of `development`, `test`, `staging`, `production`.
- `MARKETING_MODE` is `off`, `test` or `live`; `live` throws unless `APP_ENV=production`.
- `APP_ENV=production` requires an `https:` `APP_BASE_URL` (the canonical origin; SEO-M6-01, `31648b4`).
- `ROBOTS_NOINDEX` defaults to true unless `APP_ENV=production`. When true, every response carries `X-Robots-Tag: noindex, nofollow` and `/robots.txt` disallows everything.
- In development and test only, `DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET` and `BANK_DETAILS_ENCRYPTION_KEY` fall back to fixed dev-only values. Staging and production reject missing or dev-only secrets, and an `AUTH_SECRET` or `BANK_DETAILS_ENCRYPTION_KEY` under 32 characters.
- `BANK_DETAILS_ENCRYPTION_KEY` must differ from `AUTH_SECRET` (supplier bank details are encrypted with their own key, D-25 J4).
- `TEST_SUPPORT_SECRET` must not be set when `APP_ENV=production`; startup fails if it is. The test-support API (`/api/test-support/*`, TSUP-01..05) is served only when `APP_ENV` is `test` or `staging` and the request header `X-Test-Support-Secret` matches it (at least 32 characters). Otherwise it answers 404.

## Health check
`GET /api/health` (HLTH-01) checks the environment and runs a real `SELECT 1`. On success it returns HTTP 200 with `{"status":"ok","db":"ok","version":"<short commit sha or local>","time":"<ISO timestamp>"}`. On failure it returns HTTP 503 with `"status":"degraded","db":"error"`. It never includes secrets or connection details.

## Windows notes (use WSL2)
Install Node and pnpm inside WSL2 and keep the repository on the Linux filesystem (not under `/mnt/c`). Everything above works unchanged.
