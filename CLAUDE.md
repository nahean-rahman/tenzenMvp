# Tenzen.shop V1 — Project Rules for Claude Code

Claude Code loads this file at the start of every session. Keep it short. Detailed rules live in imported files and in `docs/`.

@docs/ORCHESTRATION.md

## What we are building
Tenzen.shop is a B2B import/export marketplace. It connects verified Bangladeshi manufacturers, suppliers and exporters with international buyers (mainly USA and EU) and with domestic buyers in Bangladesh.

V1 has four apps sharing one design system, one component library and one data model:
- Marketplace + Buyer (`/`, `/buyer/*`)
- Supplier Portal (`/supplier/*`)
- Admin & Operations Console (`/admin/*`), covering verification, moderation, order ops, finance, disputes and audit
- Support Console (`/support/*`)

The goal is a working V1 on a **verified staging URL**. Production is out of bounds.

## Sources of truth (read before building in an area)
1. `docs/spec/`: MVP build docs 00–13 (product, information architecture, design system, workflows, statuses, data model, roles, roadmap).
2. `design/wireframes/WF-*.dc.html`: the approved wireframes. The count verified at kit creation is 132 (WF-001 … WF-132). Kickoff re-verifies it, and `docs/WIREFRAME_INVENTORY.md` holds the current count.
3. `design/tokens/tokens.json` and `tokens.css`: the approved design tokens. Do not invent colors or fonts.
4. `docs/DECISIONS.md`: scope rulings and ADRs approved by the founder. **When a wireframe conflicts with a ruling, the ruling wins.**
5. `docs/BUSINESS_RULES.md`: each rule has a source (spec section or WF-ID) and a status. Only rules with status `approved` may be enforced in code.
6. `docs/TRACEABILITY.md`: WF-ID → feature → route → API IDs → entities → roles → tests → status → evidence.

Never invent business rules or requirements. If something is not covered:
1. Log it in `docs/BLOCKERS.md` with a proposed default.
2. Implement the default behind a named feature flag that is **off**.
3. Mark it `proposed` in BUSINESS_RULES.md and continue with other work.

When the founder approves a proposed default (D-31, 12 Dec 2026, approved every one logged until then), move the flag to `APPROVED_FLAGS` in `packages/shared/src/feature-flags.ts`, so it is on outside production. Mirror the change in `packages/db/seed/ops.ts` and the staging-cron `MUST_BE_ON` list, mark the rule `approved (D-xx)`, and close the blocker. A rejected default stays off and is marked `rejected`. In production every flag defaults to off until release.

## Stack
<!-- Locked by ADR-001 during kickoff. Do not change without a new ADR approved by the founder. -->
See `docs/DECISIONS.md#ADR-001` and `docs/TECHNOLOGY_STACK.md`.

## Infrastructure: cloud-first (D-30, ADR-013)
- Every persistent service and all data live in Vercel: the app and `/api/v1` on project `tenzen-mvp`, PostgreSQL on Neon through the Vercel Marketplace, files in private Vercel Blob stores. Access, plans and budget are in `docs/ACCESS.md`.
- Environments are isolated. Each resource is connected to exactly one Vercel environment:
  - **Development:** Neon `tenzen-dev` + Blob `tenzen-dev-files`.
  - **Preview = staging (`develop`):** Neon `tenzen-staging` + Blob `tenzen-staging-files`.
  - **Production:** nothing connected; out of scope.
- The Mac is for coding, agents, debugging, temporary tests and GitHub. **Never create a local PostgreSQL database, a persistent local data store or local hosting.**
  - Develop: `pnpm env:pull`, then `pnpm db:dev:migrate`, `pnpm db:dev:seed`, `pnpm dev`. All of them use the cloud Development environment.
  - Test: `scripts/with-db.mjs` creates a throwaway PostgreSQL server per run and deletes it afterwards. CI uses `postgres:16`.
  - Pulled env files go in `.vercel/` only. Never put them in `apps/web/.env*`: Next.js would load them into test builds, and `scripts/e2e.mjs` refuses to run if one exists.
- Deploy and test incrementally: every push builds a Vercel Preview. `develop` (the default branch) is staging, checked by `e2e-preview`, `lighthouse-staging`, `staging-cron` (daily) and `staging-monitor` (every 2 h).
- Optional services are deferred and must never block work (D-30 §4): GitHub Pro, GitHub Advanced Security, Sentry, Resend, PostHog, automatic Mac login, power-failure recovery. Use the alternatives listed in ADR-013.

## Fixed domain rules (from spec; do not change)
- Order: Draft → Pending Supplier Acceptance → Accepted → Processing → Ready for Shipment → Shipped → In Transit → Delivered → Payment Cleared → Completed. Side states: Cancelled, Rejected, On Hold. Disputed is a flag, not a state.
- Inquiry: Sent → Awaiting Supplier → Replied → Quoted → Closed.
- RFQ: Draft → Published → Quotes Received → Shortlisted → Awarded → Closed (plus Expired, Cancelled, Removed).
- Quotation: Draft → Submitted → (Revision Requested → Revised) → Accepted | Rejected | Not Selected | Expired | Withdrawn.
- Dispute: Open → Investigating → Waiting for Information → Resolved → Closed.
- Ticket: Open → Assigned → Pending → Resolved → Closed.
- Automatic rules:
  - An unaccepted order auto-cancels after 5 days.
  - A delivered order auto-confirms after 7 days.
  - An order becomes clearance-eligible 3 days after confirmation.
  - An open dispute holds clearance.
- ID prefixes: ORD-, RFQ-, INQ-, QT-, SHP-, TKT-, DSP-, SUP-, BUY-, PRD-, INV-, STL-.
- Money is stored in minor units with an ISO currency (USD default, BDT supported). Dates display as `24 Nov 2026`.
- Staff:
  - 2FA is mandatory and sessions time out after 30 minutes.
  - Settlements over $50,000 need a second Finance approval.
  - Impersonation is limited to Super Admin and Support, is read-only and is always audit-logged.
- Every state change on an order, RFQ, quotation, verification, dispute, ticket or settlement writes an audit log row.

## Engineering rules
- Enforce authorization **on the server** for every endpoint: a role check plus a resource-ownership check. Hiding things in the UI is not security.
- No mocks, stubs or hardcoded data in shipped code paths. Seed data lives only in `database/seed/` and is fictional.
- Every screen ships its loading, empty, error, permission-denied and success states, and is responsive from 375px to 1440px.
- Validate all inputs at the API boundary with schemas shared with the frontend. Write the API contract (OpenAPI) before implementing an endpoint.
- Secrets live only in environment variables or platform secret stores:
  - Never read, print or commit `.env*` values.
  - Never ask the founder to paste a secret into chat.
  - `.env.example` lists variable names only.
- Marketing and analytics (GA4, Meta Pixel/CAPI, product feeds) run only in `MARKETING_MODE=test` on staging, which means debug or test-event mode. `live` is impossible unless `APP_ENV=production`.
- Use small commits with Conventional Commits (`feat(rfq): …`).
- Branch model:
  - Milestone branch `m<N>-<name>` → PR into `develop`. `develop` deploys to staging.
  - `main` belongs to the founder. Never push or merge to it.

## Definition of done for a screen (WF-ID)
A screen counts as Done only when all of these hold:
- the route renders against the real API and database
- every action on the screen works end to end
- server-side permissions are tested
- a Playwright test tagged `@WF-xxx` passes
- the screen's row in `docs/TRACEABILITY.md` lists the test name and commit as evidence

Never mark a test, screen, API or workflow as passing without having run it in this session.

## Verification
- `./scripts/verify.sh <milestone>` is the single gate. It runs lint, typecheck, unit tests, API tests, Playwright for this milestone **and all earlier ones** (regression), the traceability check and the documentation check.
- Do not weaken `scripts/verify.sh`, `scripts/*-check.mjs` or the tests. That means no deleting tests, no `.skip`, and no loosened assertions to get green. If a test is wrong, fix it and explain why in the commit message.
- A milestone closes only after the review panel in `docs/ORCHESTRATION.md` reports zero blocking findings.

## Hard limits (founder approval required)
The PreToolUse hooks in `scripts/hooks/` also enforce these limits.
- No production deploys or promotions. No changes to the live tenzen.shop site, its DNS or the production database.
- No new paid services, seats, add-ons or plan upgrades beyond those in use (D-30: Vercel Pro, Neon Launch) and the budget in `docs/DECISIONS.md` / `docs/ACCESS.md`. Creating a usage-billed resource inside an existing installation (e.g. a Neon branch or database for isolation) is allowed when it is recorded in `docs/ACCESS.md`.
- Never connect a development or staging resource to the Production environment, or a production resource to Preview or Development.
- No real payments, real customer emails or SMS, or live ad pixels or feeds from staging. Staging is `noindex`.
- No destructive git operations (force-push, history rewrite) and no pushes or merges to `main`.
- No installing skills, plugins or MCP servers outside the procedure in `.claude/skills/tooling-discovery/`.

## Session hygiene
- Sessions can be cut off at any moment (power cuts, network loss, usage limits). The runner resumes the same session automatically. Commit small, push often, and checkpoint after every task group, so nothing important lives only in the working tree.
- On session start, a hook prints `docs/PROJECT_STATUS.md` and the program state. Continue from "Next task". Do not redo completed work.
- Before stopping, and at every checkpoint, run the `checkpoint` skill.
