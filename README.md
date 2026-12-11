# tenzenMvp
a Complete Website for the tenzen.shop 

---

# Tenzen.shop V1

Tenzen.shop is a B2B import/export marketplace. It connects verified Bangladeshi manufacturers, suppliers and exporters with international buyers (mainly the USA and EU) and with domestic buyers in Bangladesh.

V1 targets a verified **staging** deployment. Production is out of scope. Status: **M0–M5** (foundations, supply side, discovery, quoting, orders and fulfilment, money, trust and support) are merged into `develop` (staging). **M6 Hardening and staging release** is in progress on branch `m6-hardening-staging`. Its gate (T6-25) has not passed yet, and the founder security action B-109 is open. Handover status: `docs/FINAL_HANDOVER.md`. See `docs/PROJECT_STATUS.md` for the current milestone.

## Apps and routes
V1 has four apps in one Next.js application. They share one design system, one component library and one data model.

| App | Routes | Built so far (M0, M1) |
|---|---|---|
| Marketplace + Buyer | `/`, `/auth/*`, `/onboarding/*`, `/legal/*`, `/buyer/*` | header, mega menu, search overlay, footer, sign-in/up, email verification, buyer onboarding, buyer portal shell; M1: supplier registration (`/onboarding/supplier`), invitation acceptance (`/auth/invite/[token]`), verification criteria page |
| Supplier Portal | `/supplier/*` | portal shell; M1: dashboard, company profile, team and invitations, verification center and resubmission, products (list, detail, add/edit, CSV import, appeals) |
| Admin & Operations Console | `/admin/*` | staff sign-in with mandatory TOTP, console shell; M1: users and staff (with read-only impersonation), suppliers, verification console, product moderation, categories and HS codes, flagging rules |
| Support Console | `/support/*` | staff sign-in with mandatory TOTP, console shell |

API: `/api/v1/*` (OpenAPI 3.1 contract in `docs/api/openapi.yaml`, 146 operations built through M1), `/api/auth/*` (Better Auth), `/api/health`, `/api/cron/*` (secret-protected jobs) and the non-production `/api/test-support/*` harness. The full list of routes is in `docs/WEB_ROUTE_INVENTORY.md`.

## Stack
- Next.js 16 (App Router), React 19 and TypeScript, in a pnpm workspace
- Tailwind CSS v4 generated from `design/tokens`, with Radix primitives
- Zod schemas shared by the API and the UI
- PostgreSQL 16 with Prisma 7: Neon `tenzen-dev` for development and `tenzen-staging` for staging (cloud-first, ADR-013); a throwaway PostgreSQL per test run locally, `postgres:16` in CI
- Better Auth: email and password, email OTP, TOTP for staff
- Vercel Blob (private stores `tenzen-dev-files` and `tenzen-staging-files`) for files
- Vitest, Playwright and axe-core for tests

Decisions and versions: `docs/DECISIONS.md` (ADR-001 to ADR-013, D-01 to D-30) and `docs/TECHNOLOGY_STACK.md`.

## Quick start
Requirements: Node.js 22 or newer (CI uses 24), pnpm 12 and the Vercel CLI (`vercel login` once). Docker is not needed. Development is cloud-first (D-30, ADR-013): the machine keeps no database, and `pnpm dev` runs against the cloud development database (Neon `tenzen-dev`) and Blob store (`tenzen-dev-files`). Details: `docs/ENVIRONMENT_SETUP.md`.

```bash
vercel login                          # once
./scripts/setup.sh                    # install, prisma generate, playwright chromium, vercel link, env pull, dev migrate
pnpm env:pull                         # Vercel Development env -> .vercel/.env.development.local (git-ignored)
pnpm db:dev:migrate                   # apply migrations to the cloud dev database
pnpm db:dev:seed                      # fictional seed data into tenzen-dev (accounts on @example.test; idempotent)
pnpm dev                              # http://localhost:3000 against the cloud dev database
```

Development reads its variables from the Vercel Development environment (`pnpm env:pull`); never put them in `apps/web/.env*` (`pnpm e2e` refuses to run if such a file exists). Seed accounts (`@example.test`) and their roles are listed in `docs/DATABASE_SCHEMA.md` ("Seed accounts"); in development the seed uses a documented dev-only password, and staff accounts enrol TOTP at their first sign-in. `.env.example` lists the variable names used on staging; values are never committed. Automated tests need no cloud access: they start a throwaway PostgreSQL per run (`scripts/with-db.mjs`).

## Tests and verification
| Command | What it runs |
|---|---|
| `pnpm lint` / `pnpm typecheck` | ESLint (0 warnings) and strict TypeScript |
| `pnpm test:unit` | Vitest unit tests (`packages/*/src`, `apps/web/src`) |
| `pnpm test:api` | Vitest API tests against a fresh, real, throwaway PostgreSQL database |
| `pnpm db:migrate:check` | migrations apply cleanly to an empty database, with no drift |
| `pnpm e2e` | Playwright against a production build at 5 widths (375, 390, 768, 1280, 1440), with axe checks |
| `./scripts/verify.sh M<N>` (or `all`) | the milestone gate: everything above plus the e2e tests for this milestone and all earlier ones, traceability and docs checks |

Test strategy: `docs/TEST_PLAN.md`. Recorded runs: `docs/TEST_RESULTS.md`.

## Repository layout
```
apps/web/                 Next.js app
  src/app/                routes: (marketplace), auth, buyer, supplier, admin, support, api
  src/server/             route() wrapper, session and guards, auth, services, storage, email, flags, clock
  src/components/         screens (auth, supplier, admin, verification) and app shells
packages/shared/          Zod schemas, permissions, status machines, flags, ID/money/date helpers
packages/db/              Prisma schema, migrations, audit helper, fictional seed
packages/ui/              design-system components and generated token theme
design/                   approved wireframes (WF-001…WF-132) and design tokens
docs/                     specs, decisions, inventories, traceability, test and deploy docs
e2e/                      Playwright specs tagged @WF-xxx
tests/api/                API and database tests (real PostgreSQL)
scripts/                  verify gate, DB helpers, e2e runner, Vercel build, ops scripts
.claude/                  development kit: agents, skills and hooks (see SETUP.md)
```

## Documentation
Everything is in `docs/`. Start here:
- `docs/PROJECT_STATUS.md`: where the project is now
- `docs/SYSTEM_ARCHITECTURE.md`: components, request flow, auth, storage, environments
- `docs/TRACEABILITY.md`: WF-ID → route → API → tests → evidence
- `docs/WEB_ROUTE_INVENTORY.md`, `docs/API_INVENTORY.md`, `docs/API_REFERENCE.md`, `docs/DATABASE_SCHEMA.md`
- `docs/DESIGN_SYSTEM.md`, `docs/BUSINESS_RULES.md`, `docs/ROLES_AND_PERMISSIONS.md`
- `docs/DEPLOYMENT_GUIDE.md` (staging on Vercel), `docs/ENVIRONMENT_SETUP.md`
- `CHANGELOG.md`

The autonomous development kit (orchestration, agents, hooks, program runner) is described in `SETUP.md` and `docs/ORCHESTRATION.md`.
