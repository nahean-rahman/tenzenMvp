# Environment setup
Owner: devops-engineer. Stack and versions: `docs/TECHNOLOGY_STACK.md`. Decisions: ADR-001, ADR-013 (cloud-first environments, supersedes ADR-003), D-30.

## Prerequisites (versions)
- macOS or Linux. On Windows use WSL2.
- Node.js 22 or newer (`engines.node` is `>=22`; CI uses Node 24; Prisma officially supports 20.19+, 22.12+ and 24+).
- pnpm 12 (the repo pins `packageManager: pnpm@12.23.0`). Install with `brew install pnpm`.
- Git and the GitHub CLI (`gh`) for PRs.
- The Vercel CLI (`vercel`), logged in once with `vercel login` (founder account). No Docker is needed.

## One-command setup (`./scripts/setup.sh`)
The script checks the tools (`git`, `node`, `pnpm`, `vercel`), runs `pnpm install --frozen-lockfile` and `pnpm db:generate`, and installs the Playwright chromium browser. If you are logged in to Vercel it also links the project (`vercel link --project tenzen-mvp`), pulls the Development environment and applies migrations to the cloud dev database. It is safe to re-run. Manual equivalent:

```bash
vercel login                          # once
pnpm install                          # installs all workspaces, runs allowed build scripts
pnpm db:generate                      # generates the Prisma client
pnpm exec playwright install chromium # test browser
vercel link --yes --project tenzen-mvp
pnpm env:pull                         # writes .vercel/.env.development.local (git-ignored)
pnpm db:dev:migrate                   # migrations on the cloud dev database
pnpm db:dev:seed                      # fictional seed data (first run is slow, about 20-30 min; idempotent)
pnpm dev                              # http://localhost:3000
```

## Cloud development environment
Development is cloud-first (D-30, ADR-013). The coding machine keeps no database and hosts nothing permanently; every persistent service and all data live in Vercel.
- The Vercel **Development** environment (`APP_ENV=development`) holds the dev resources, connected to Development only: the Neon database `tenzen-dev` (Vercel Marketplace, region sin1) and the private Blob store `tenzen-dev-files` (sin1). It never holds staging or production credentials (the staging resources are connected to Preview only).
- `pnpm env:pull` (`vercel env pull … --environment development`) writes `.vercel/.env.development.local`. The file deliberately lives in `.vercel/`, not `apps/web/.env.local`: Next.js auto-loads `apps/web/.env*` into `next build` / `next start`, which would leak the cloud credentials into local test builds.
- `scripts/with-dev-env.mjs` loads that file for `pnpm dev`, `pnpm db:dev:migrate` and `pnpm db:dev:seed` only. It refuses to run unless `APP_ENV=development` and `DATABASE_URL` are set, and never prints values. A variable already exported in your shell wins over the file.
- Seed (fictional data only): `pnpm db:dev:seed` writes to `tenzen-dev` and `tenzen-dev-files`. It is idempotent; from Dhaka the first run takes about 20-30 minutes. Re-run it (and `pnpm db:dev:migrate`) after pulling `develop` when flags were approved or migrations added: the seed switches newly approved flags on (rows an admin changed keep their value). Until then the dev app runs with the old flag set; on 18 Dec 2026 `tenzen-dev` still had 9 of 99 flags on from its 11 Dec seed, so D-31 behaviour (e.g. B-05 inquiry statuses) was missing locally.
- Seed accounts: the seed (`packages/db/seed`) creates fictional users on `@example.test`. Their password comes from `SEED_USER_PASSWORD` (at least 10 characters). Only when `APP_ENV` is `development`, `test` or `local` and the variable is unset, it uses a documented dev-only constant. On staging the variable is mandatory and the seed fails without it. The seed refuses to run with `APP_ENV=production`. Accounts and details: `docs/DATABASE_SCHEMA.md`.
- A full reset of the dev database means recreating the Neon dev database; ask the CTO.
- The Neon resource also adds some Neon platform variables to the Development environment (`NEON_AI_GATEWAY_*`, `AWS_*` for Neon storage, `NEON_DATA_API_URL`). The app does not use them.

## Test databases (throwaway)
Automated tests (`APP_ENV=test`) never touch the cloud. `scripts/with-db.mjs [--empty] <command>` runs a command against a fresh, uniquely named throwaway database with all migrations applied (`--empty` skips them, for the drift check), then removes it.
- On the Mac it starts a private PostgreSQL 16 server from the `embedded-postgres` devDependency in an OS temp directory on a free `127.0.0.1` port, and deletes the whole server after the run. Nothing persists and no service runs between runs.
- In CI, `DATABASE_URL` names the `postgres:16` service container; `with-db` creates and drops a database there, and only when the host is local, so it can never create databases on Neon.
- Files in tests use the local test driver (`.local/uploads`), which is allowed only when `APP_ENV=test`.
- `scripts/e2e.mjs` refuses to run locally if any `apps/web/.env*` file other than `.env.example` exists, so a local Playwright build can only see the throwaway database and the local test file driver.

## Running tests
| Command | What it does |
|---|---|
| `pnpm lint` | ESLint (flat config), zero warnings allowed |
| `pnpm typecheck` | Prisma generate, `tsc` per workspace, and the root tests/e2e/config project |
| `pnpm test:unit` | Vitest project `unit` (`packages/*/src` and `apps/web/src`) |
| `pnpm test:api` | Vitest project `api` (`tests/api`) against a real, throwaway PostgreSQL via `with-db` |
| `pnpm db:migrate:check` | Applies all migrations to an empty database, then fails on drift between migrations and `schema.prisma` |
| `E2E_GREP=@smoke pnpm e2e` | Builds and starts the app on port 3100 (`E2E_PORT=3101` picks another port, e.g. for a second worktree running at the same time), runs Playwright at widths 375, 390, 768, 1280 and 1440. Fails if no test matches `E2E_GREP` |
| `PLAYWRIGHT_BASE_URL=<url> pnpm e2e` | Runs against a deployed URL; no database or server is started. Set `VERCEL_AUTOMATION_BYPASS_SECRET` (CI secret) when the deployment is protected; Playwright then sends the `x-vercel-protection-bypass` header |
| `./scripts/verify.sh ci` | The CI gate: lint, typecheck, unit, migrations, API, docs, traceability structure |
| `pnpm build && node scripts/bundle-budget.mjs` | First-load JS budget for key public routes (CI job `bundle-budget`; budgets in `scripts/bundle-budget.json`) |
| `./scripts/verify.sh M<N> [--base-url URL]` | Milestone gate, including cumulative e2e |
| `node scripts/wf-coverage.mjs [playwright-report/results.json] [--strict]` | Per WF-001…WF-132 and `@J1`…`@J4`: tests ran / passed / skipped / failed in a Playwright JSON report (written by every `pnpm e2e` run). `--strict` fails when an in-scope WF-ID has no passing test (the staging D1 gate) |
| `BASE_URL=<url> SEED_USER_PASSWORD=… TEST_SUPPORT_SECRET=… node scripts/lighthouse-staging.mjs` | Lighthouse gate on the six staging pages (mobile perf ≥ 85, a11y ≥ 95); `LH_RUNS` sets the runs per page (default 3). Values come from your shell environment |

## Environment variables (names only)
Values are never committed and never printed. Real values live in Vercel (the Development environment for `pnpm dev`, pulled with `pnpm env:pull`; Preview for staging) or GitHub secrets (CI). Automated tests need none of them: `with-db` sets the database variables. See `.env.example` and `apps/web/src/env.ts`.

`APP_ENV`, `APP_BASE_URL`, `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `AUTH_SECRET`, `CRON_SECRET`, `BANK_DETAILS_ENCRYPTION_KEY` (M1), `ROBOTS_NOINDEX`, `LEGAL_TEXT_APPROVED`, `MARKETING_MODE`, `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM`, `EMAIL_SANDBOX_REDIRECT`, `BLOB_READ_WRITE_TOKEN`, `SENTRY_DSN` (optional, unused while Sentry is deferred by D-30), `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`, `SEED_USER_PASSWORD` (seed only).

Test and CI only: `E2E_GREP`, `PLAYWRIGHT_BASE_URL`, `VERCEL_AUTOMATION_BYPASS_SECRET`, `TEST_SUPPORT_SECRET` (M1; also set on staging for remote e2e, never in production).

GitHub Actions secret names: `VERCEL_AUTOMATION_BYPASS_SECRET`, `STAGING_SEED_USER_PASSWORD`, and from M1 `STAGING_TEST_SUPPORT_SECRET` and `STAGING_CRON_SECRET` (created by `scripts/ops/staging-secrets.sh`; all four exist since 5 Dec 2026, `gh secret list`, T6-11). `.env.example` lists `BANK_DETAILS_ENCRYPTION_KEY` but still not `TEST_SUPPORT_SECRET` (B-54, agents may not edit `.env*`). The staging secrets are due for rotation by the founder (B-109, security S6-1).

Rules enforced in code:
- `APP_ENV` is one of `development`, `test`, `staging`, `production`.
- `MARKETING_MODE` is `off`, `test` or `live`; `live` throws unless `APP_ENV=production`.
- `APP_ENV=production` requires an `https:` `APP_BASE_URL` (the canonical origin; SEO-M6-01, `31648b4`).
- `ROBOTS_NOINDEX` defaults to true unless `APP_ENV=production`. When true, every response carries `X-Robots-Tag: noindex, nofollow` and `/robots.txt` disallows everything.
- `LEGAL_TEXT_APPROVED` defaults to false in every environment, production included (SEO-17, D-19). While false, every `/legal/*` page shows the "DRAFT – not approved" banner, is `noindex, follow` and is left out of the sitemap. Set it to `true` only after the founder approves the legal texts.
- `DATABASE_URL` is required in every environment; there is no built-in database URL (in development the error suggests `pnpm env:pull`). In development and test only, `AUTH_SECRET`, `CRON_SECRET` and `BANK_DETAILS_ENCRYPTION_KEY` fall back to fixed dev-only values. Staging and production reject missing or dev-only secrets, and an `AUTH_SECRET` or `BANK_DETAILS_ENCRYPTION_KEY` under 32 characters.
- `BANK_DETAILS_ENCRYPTION_KEY` must differ from `AUTH_SECRET` (supplier bank details are encrypted with their own key, D-25 J4).
- `TEST_SUPPORT_SECRET` must not be set when `APP_ENV=production`; startup fails if it is. The test-support API (`/api/test-support/*`, TSUP-01..05) is served only when `APP_ENV` is `test` or `staging` and the request header `X-Test-Support-Secret` matches it (at least 32 characters). Otherwise it answers 404.

## Health check
`GET /api/health` (HLTH-01) checks the environment and runs a real `SELECT 1`. On success it returns HTTP 200 with `{"status":"ok","db":"ok","version":"<short commit sha or local>","time":"<ISO timestamp>"}`. On failure it returns HTTP 503 with `"status":"degraded","db":"error"`. It never includes secrets or connection details.

## Windows notes (use WSL2)
Install Node and pnpm inside WSL2 and keep the repository on the Linux filesystem (not under `/mnt/c`). Everything above works unchanged.
