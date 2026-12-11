# Technology stack
Owner: solution-architect (versions maintained by devops-engineer). Decisions: ADR-001 (stack), ADR-002 (environments), ADR-013 (cloud-first environments, supersedes ADR-003) and D-30 (cloud-first development) in `docs/DECISIONS.md`.

Dependency policy (decision F2): npm only; exact pinned versions (no `^` or `~`); every pinned version was published at least 14 days before 29 Nov 2026 (checked with `npm view <pkg> time --json`, cutoff 15 Nov 2026); official vendor or at least 100k weekly downloads; no open critical advisory. Exact versions are recorded in `pnpm-lock.yaml`.

## Stack by layer

| Layer | Choice | Version (pinned) | ADR | Official docs |
|---|---|---|---|---|
| Language | TypeScript (strict) | 6.0.3 | ADR-001 | typescriptlang.org/docs |
| Runtime | Node.js (`engines.node >=22`; CI uses Node 24) | 24 in CI | ADR-001 | nodejs.org/docs |
| Package manager | pnpm workspace (`packageManager` in root `package.json`) | 12.23.0 | ADR-001 | pnpm.io |
| Web framework | Next.js App Router, one app with route groups | 16.4.6 | ADR-001 | nextjs.org/docs |
| UI | React | 19.3.1 | ADR-001 | react.dev |
| Styling | Tailwind CSS v4 (CSS-first) | 4.3.5 | ADR-001 | tailwindcss.com/docs |
| Validation | Zod (shared schemas) | 4.6.7 | ADR-001 | zod.dev |
| Database | PostgreSQL on Neon via the Vercel Marketplace (Launch plan): `tenzen-dev` for development, `tenzen-staging` for staging; tests use a throwaway server (below) or `postgres:16` in CI | 16 | ADR-001/002/013 | neon.com/docs |
| ORM and migrations | Prisma with the `pg` driver adapter | 7.10.1 | ADR-001 | prisma.io/docs |
| Unit and API tests | Vitest (projects `unit` and `api`) | 5.1.0 | ADR-001 | vitest.dev |
| E2E tests | Playwright (chromium, viewports 375, 390, 768, 1280, 1440) | 1.65.1 | ADR-001 | playwright.dev |
| Lint and format | ESLint flat config, typescript-eslint, eslint-config-next, Prettier | 9.39.5, 8.72.2, 16.4.6, 3.10.1 | ADR-001 | eslint.org, typescript-eslint.io |
| Test database (throwaway) | `embedded-postgres` (PostgreSQL 16 binaries, no Docker): a private server per test run in an OS temp directory, deleted afterwards (`scripts/with-db.mjs`) | 16.15.0-beta.19 | ADR-013 | github.com/leinelissen/embedded-postgres |
| Authentication | Better Auth (email + password, emailOTP, twoFactor plugins; Prisma adapter; database rate limiting) | 1.7.25 | ADR-001 | better-auth.com/docs |
| File storage | Vercel Blob (private stores `tenzen-dev-files` and `tenzen-staging-files`, client tokens, presigned GET) | 2.9.0 | ADR-001, ADR-004, ADR-013 | vercel.com/docs/storage/vercel-blob |
| Email | Resend (HTTP API via `fetch`, no SDK); deferred by D-30, staging uses the email outbox driver | no package | ADR-001, D-30 | resend.com/docs |
| Scheduled jobs | GitHub Actions `staging-cron.yml` (Vercel Cron invokes production deployments only) | — | D-26, ADR-008 | docs.github.com/actions |
| Monitoring and logs | Vercel runtime logs and Observability (Pro, Observability Plus), request ids, `/api/health`, `staging-monitor.yml`; Sentry deferred (D-30) | — | D-30 | vercel.com/docs/observability |

## Direct dependencies and why

Root `package.json` (all dev dependencies)

| Package | Version | Why |
|---|---|---|
| `typescript` | 6.0.3 | Strict typing. 6.0.x is the newest line within `typescript-eslint`'s supported range (<6.1); TypeScript 7 is not yet supported by it. |
| `eslint`, `@eslint/js` | 9.39.5 | Lint. ESLint 10 is not yet supported by the plugins bundled in `eslint-config-next` (peer check fails), so 9.x is pinned. |
| `typescript-eslint` | 8.72.2 | TypeScript lint rules. |
| `eslint-config-next` | 16.4.6 | Next.js and React rules, applied to `apps/web` only. |
| `prettier` | 3.10.1 | Formatting. |
| `vitest` | 5.1.0 | Unit and API test runner. |
| `@playwright/test` | 1.65.1 | End-to-end tests. |
| `embedded-postgres` | 16.15.0-beta.19 | Real, throwaway PostgreSQL for API tests, migration checks and e2e on the coding machine, without Docker (ADR-013; development uses the cloud `tenzen-dev` database). Upstream publishes only `-beta.N` tags; the number before `-beta` is the PostgreSQL version. Pulls the platform binary package `@embedded-postgres/<os>-<arch>`. |
| `pg` | 8.23.1 | Node driver used by the DB helper scripts in `scripts/`. |
| `tsx` | 4.23.15 | Runs TypeScript entry files (seed). |
| `@types/node` | 24.19.2 | Node typings (24.19.3 and later are under 14 days old). |

`apps/web`

| Package | Version | Why |
|---|---|---|
| `next` | 16.4.6 | Web framework (App Router, route handlers, proxy). |
| `react`, `react-dom` | 19.3.1 | UI. |
| `zod` | 4.6.7 | Environment validation and shared schemas. |
| `better-auth` | 1.7.25 | Auth server (M0). Published 14 Nov 2026 (15 days before the cutoff date); 1.7.26+ are under 14 days old. Same pin as `packages/db` (seed hashing). Telemetry disabled in config. |
| `@vercel/blob` | 2.9.0 | File storage driver (M0, ADR-004). Official Vercel package, published 9 Nov 2026. |
| `sharp` | 0.35.5 | Image re-encoding on upload completion (M1, security L-2): strips metadata and polyglot payloads, and reads the decoded size for the product-image rules (BR-PRD-04). Native binaries ship as platform packages. |
| `tailwindcss`, `@tailwindcss/postcss` | 4.3.5 | Tailwind v4 CSS-first styling. |
| `postcss` | 8.5.33 | Required by Tailwind's PostCSS plugin. |
| `@types/react`, `@types/react-dom` | 19.3.0 | React typings. |

`packages/db`

| Package | Version | Why |
|---|---|---|
| `prisma`, `@prisma/client` | 7.10.1 | ORM, migrations (`prisma migrate`), generated client in `src/generated` (git-ignored). |
| `@prisma/adapter-pg`, `pg` | 7.10.1, 8.23.1 | Prisma 7 connects through a driver adapter. |
| `@types/pg` | 8.23.1 | Typings. |
| `tsx` | 4.23.15 | Seed runner. |
| `@vercel/blob` | 2.9.0 | Seed stores the fictional product images and verification documents in the staging Blob store (M1; same pin as `apps/web`). |

`packages/shared`: `zod` 4.6.7; `fflate` 0.8.3 (MIT, no dependencies, published 16 May 2026, millions of weekly downloads; inflates only the `[Content_Types].xml` and `*.rels` parts of an XLSX upload, under a byte budget, so UPL-02 can refuse macro, ActiveX and OLE content by content type and relationship (security review M2 M-1); pure JavaScript, so the shared package stays browser-safe); dev `@types/node` 24.19.2 (same pin as the root; the package's unit tests read `docs/` with `node:fs`).

`packages/ui` (design system, ADR-DS-001). All published before 15 Nov 2026 (checked with `npm view <pkg> time --json`); Radix is the official vendor library, `lucide-react` is the official Lucide package.

| Package | Version | Why |
|---|---|---|
| `clsx`, `tailwind-merge` | 2.1.1, 3.7.0 | the `cn` helper |
| `@radix-ui/react-dialog` | 1.3.1 | Dialog, ConfirmDialog, Drawer (focus trap, Esc) |
| `@radix-ui/react-tooltip` | 1.4.1 | Tooltip, disabled-with-reason, icon buttons |
| `@radix-ui/react-dropdown-menu` | 2.2.1 | DropdownMenu, column toggle, row actions |
| `@radix-ui/react-tabs` | 1.2.1 | Tabs |
| `@radix-ui/react-checkbox`, `-radio-group`, `-switch`, `-select` | 1.4.1, 1.5.1, 1.4.1, 2.4.1 | form controls |
| `@radix-ui/react-slot` | 1.5.0 | `asChild` buttons (links) |
| `lucide-react` | 1.73.0 (also in `apps/web`) | icons (1.84.0 is under 14 days old) |
| `react-dom` (dev/peer), `@types/react-dom` | 19.3.1, 19.3.0 | peer of Radix |

Root dev dependency: `@axe-core/playwright` 4.14.0 (Deque, official; accessibility scans in the design-system e2e specs; 4.14.1 is under 14 days old). Not added: `jsdom` and Testing Library (component logic is tested as pure functions; behaviour is tested in Playwright).

## Overrides and exceptions
- `effect` is overridden to 3.22.4 in `pnpm-workspace.yaml`. Prisma's CLI config package pins `effect` 3.20.0, which has a high advisory (GHSA-7589-6fvf-x4pw, fixed in 3.22.1); 3.22.4 was published on 22 Oct 2026. Remove the override once Prisma ships a fixed pin.
- `pnpm audit --audit-level high` currently reports one moderate advisory (minimatch, transitive) and no high or critical ones.
- Prisma 7.10.1 supports Node 20.19+, 22.12+ and 24+. Local Node 26 only prints a warning at install; CI and Vercel use Node 24.
- Build scripts allowed to run are listed in `pnpm-workspace.yaml` (`allowBuilds`): the platform PostgreSQL package, Prisma engines, esbuild.
