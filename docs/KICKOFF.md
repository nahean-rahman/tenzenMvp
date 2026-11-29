# Kickoff — paste as your FIRST message in Claude Code (Plan Mode)

**Before you paste:** complete steps 1–4 in `SETUP.md`. Those steps put the specs and wireframes into the repo, log in to the CLIs, and authorize the Vercel MCP connection.

Start `claude` in the repo root and press Shift+Tab until you reach **Plan Mode**. Paste everything below the line. Claude researches and plans first, asks you everything in one round, then (after you approve the plan) sets everything up and verifies access.

You can also run the kickoff as a goal after the questionnaire is answered:
`/goal ./scripts/verify.sh kickoff prints "VERIFY kickoff: PASS" and docs/PROGRAM_STATE.json has config.kickoffComplete=true, or stop after 40 turns`

---

You are the CTO and orchestrator of the Tenzen.shop V1 engineering organization (see `CLAUDE.md` and `docs/ORCHESTRATION.md`). This session is the **mandatory kickoff**. Do not write application code in this session.

The kickoff produces:
- verified sources
- validated capabilities
- installed and registered tooling
- complete inventories
- one consolidated set of founder decisions
- verified access
- a configured verification gate

Once the kickoff passes, the program runs autonomously, and the founder should not be interrupted with routine questions.

## Phase 1 — Verify sources (no assumptions)
The kit already bundles the approved sources. Verify them; don't re-download them.
- `shasum -a 256 -c design/MANIFEST.sha256` must pass. The manifest covers 169 files:
  - 132 wireframes plus the index canvas
  - tokens and fonts
  - the design-system reference
  - the 15 spec docs
- Wireframes: 132 screens (WF-001 … WF-132) in `design/wireframes/`, from https://claude.ai/artifact/48NCx4bv51fSdVAAbHQhWw. `Main.dc.html` is an index canvas, not a screen. If the founder says a newer set exists, ask for it.
- Design system: `design/system/` from https://claude.ai/artifact/1rE7JM8MQnS2b4FHTCH2yf. The **display font is Plus Jakarta Sans**, per spec 02 and the design system's own V1 handover note. The Outfit version is kept only as `design/system/tokens.stale-outfit.css`. Do not use it.
- Specs: `docs/spec/00–13` plus `14-visily-wireframes-legacy.md`. The legacy file describes the superseded 10-screen set and is context only.
- **Ask the founder for anything missing:**
  - logo SVG files (they could not be exported from the artifact)
  - company legal text and policy pages
  - official contact details
  - product imagery licensing
- Record every source, with its file count and the manifest checksum, in `docs/PROJECT_CONTEXT.md`.

## Phase 2 — Validate capabilities against current official docs
Check each assumption below against current documentation, using WebFetch or the Vercel docs commands (`npx vercel@latest docs search`). Record the URL, date and result for each in `docs/CAPABILITY_VALIDATION.md`.

| # | Assumption to validate | Where to check |
|---|---|---|
| C1 | `/goal` exists in the installed Claude Code; the evaluator only reads the transcript; conditions are ≤4,000 characters; it works with `claude -p` | code.claude.com/docs/en/goal |
| C2 | Auto mode is available on the founder's plan. If not, the runner uses `PERMISSION_MODE=dontAsk` with the allowlist | code.claude.com/docs/en/permission-modes |
| C3 | Subagent frontmatter (`tools`, `disallowedTools`, `model`), project skills in `.claude/skills/*/SKILL.md`, hooks (SessionStart, PreToolUse with exit 2, PreCompact), and `${CLAUDE_PROJECT_DIR}` behave as this kit assumes | code.claude.com/docs/en/sub-agents, /skills, /hooks |
| C4 | `claude -p` with `--permission-mode`, `--permission-prompts none` and `--max-budget-usd` (minimum versions) | code.claude.com/docs/en/headless |
| C5 | Vercel Container Runtime status (Beta?), scale-in behavior and limits, if ADR-001 picks Spring Boot on Vercel | vercel.com/docs/functions/runtimes/container |
| C6 | Vercel custom environments need Pro (1 per project); otherwise a branch-domain staging setup | vercel.com/docs/deployments/environments |
| C7 | Postgres comes via Marketplace (Neon); Vercel Postgres is retired | vercel.com/docs/postgres |
| C8 | Vercel MCP at `https://mcp.vercel.com` uses OAuth | vercel.com/docs/agent-resources/vercel-mcp |
| C9 | Current stable versions of Next.js, Node LTS, the ORM/migration tool, Playwright, and Spring Boot/JDK if used | official release pages |
| C10 | GA4 Measurement Protocol, Meta CAPI test events, and Merchant Center / Meta Commerce feed specs: sandbox/test options | vendor docs |
| C11 | `claude setup-token` issues a one-year subscription token used via `CLAUDE_CODE_OAUTH_TOKEN`; `--resume <id>` restores an active `/goal` | code.claude.com/docs/en/authentication, /goal |
| C12 | The usage-limit message format (`You've hit your … limit · resets …`) still matches `scripts/session-outcome.mjs` | code.claude.com/docs/en/errors |
| C13 | Runner machine (Mac mini): `pmset -g` shows autorestart 1 and sleep 0; automatic login is set; the launchd service is loaded (`./scripts/tenzenctl.sh status`) | local |

If an assumption is wrong, adapt the kit files, such as scripts or settings, and record the change.

## Phase 3 — Environment and tooling
Run the `tooling-discovery` skill. It inventories the OS and tools, builds the capability matrix, evaluates and installs only trusted tools (project-scoped and pinned), verifies each one, and writes `docs/SKILLS_AND_TOOLS.md` and `docs/AGENT_REGISTRY.md`. Installs that need founder approval go into the questionnaire.

## Phase 4 — Requirements inventories (delegate, then review)
- `product-analyst` writes these, every row citing its source:
  - `docs/FEATURE_INVENTORY.md`: F-IDs across all four apps and the ten operational experiences, **including** marketing and analytics features (GA4, Measurement Protocol, Meta Pixel, Meta CAPI, Google Merchant Center feed, Meta Commerce feed) and content pages (About, Contact, Help, policies).
  - `docs/WIREFRAME_INVENTORY.md`: one row per WF-ID with name, app, route, milestone and scope, using the mapping in `docs/GOALS.md`.
  - `docs/TRACEABILITY.md`
  - `docs/BUSINESS_RULES.md`: rules from the spec are marked `approved`; everything else is `proposed`.
  - `docs/ROLES_AND_PERMISSIONS.md`
  - `docs/WORKFLOWS.md`: journeys J1–J4 from spec 08.
- `api-architect` writes the first pass of `docs/API_INVENTORY.md`: API IDs with method, path, milestone, scope, roles, WF-IDs, entities and status.
- `solution-architect` drafts the ADR options. `devops-engineer` drafts the environment plan.

## Phase 5 — ONE consolidated founder questionnaire
Use AskUserQuestion, with up to 4 questions per card and as many cards as needed in one sitting. Put the recommended default first and give each option one line of trade-off. Ask only what the founder must decide. Decide routine engineering yourself.

**A. Scope rulings.** These wireframes conflict with the MVP spec's out-of-scope list. For each group, the options are: build fully / tracking-only or manual / defer to V2.
- WF-020–023: cart, checkout and payment confirmation (the spec says no in-platform payments; clearance is tracked only)
- WF-052, WF-093, WF-094: carrier integration, AWB and label printing (the spec says no live carrier APIs)
- WF-054: payout request
- WF-075: localization (the spec says English only)
- WF-092: warehouse pick-pack (does Tenzen hold inventory?)
- WF-096–097: returns and refunds
- WF-103–104: payment gateway, currency rates, chargebacks
- WF-090: automated flagging rules (the spec excludes AI fraud scoring; rule-based flagging is OK?)
- Also: any other conflict Phase 4 finds.

**B. Approved screen set and design.** Confirm the 132 bundled screens are the final set. Confirm Plus Jakarta Sans as the display font (the bundled default). Provide the logo SVGs.

**C. Stack (ADR-001).**
- (A) Next.js full-stack on Vercel. Recommended: it matches the spec and is one deploy.
- (B) Next.js + Spring Boot on the Vercel Container Runtime. Beta; scales to zero, so JVM cold starts.
- (C) Next.js + Spring Boot on Railway, Render or Fly.

Also: the ORM and migration tool, and the monorepo layout.

**D. Services (ADR-002+).**
- authentication
- file storage (Vercel Blob or R2)
- email (Resend or Postmark, sandbox on staging)
- search (Postgres full-text for V1, or Meilisearch/Typesense)
- jobs and cron (Vercel Cron or Inngest)
- error tracking (Sentry)
- uptime monitoring

**E. Marketing integrations.**
- In V1 or not: GA4 property and stream, Measurement Protocol, Meta Pixel, Meta CAPI, Merchant Center feed, Meta Commerce feed.
- On staging: confirm the test or debug destinations, and that staging never sends live events.

**F. Accounts and access.** For each item, confirm it exists, who owns it, and how access is granted. Credentials are never pasted into chat.
- GitHub org and repo, and the bot or user identity for commits
- Vercel team and project (Hobby or Pro?)
- Neon (via the Vercel Marketplace)
- email provider, storage, Sentry, GA4 and Meta Business Manager
- domain and DNS owner for `staging.tenzen.shop`, or a `*.vercel.app` URL instead

**G. Secrets handover method.** The founder adds values with `vercel env add NAME <environment>` and `gh secret set NAME`. Claude only checks names. Present the full list of required variable names from `.env.example`, grouped by environment (development, preview/staging, production — production is not used in V1).

**H. Environments and authority.**
- Branch model: `main` (founder), `develop` (staging), `m<N>-*`.
- **Auto-merge milestone PRs into `develop` after all gates pass?** This is what lets milestones advance without the founder.
- Branch protection on `main` and `develop`.
- `main` must not be attached to the live tenzen.shop domain. Confirm.
- The live site's current host, so it is never touched.

**I. Budget and limits.**
- Monthly infrastructure cap (USD).
- Per-milestone Claude budget (`MILESTONE_BUDGET_USD`), if any.
- Which plan upgrades, if any, are pre-approved (for example Vercel Pro for custom environments).

**J. Terminal permissions.**
- Approve installing machine-level tools (Node, pnpm, JDK, Docker, Playwright browsers)?
- Auto mode or the allowlist?
- Approve the project MCP servers (Vercel, read-only via the hook; Playwright)?
- Approve the Claude Code plugins proposed by tooling discovery?

**K. Content and legal.**
- Official company name, address, contact email and phone for the site. Two sets of contact details exist in project materials, so confirm which.
- Terms, Privacy, Refund/Dispute policy text, or approval to draft placeholders marked "DRAFT – not legal advice".

**L. Open business rules.** Every `proposed` rule from Phase 4 that blocks a workflow, with a recommended default.

**M. Test data and accounts.**
- Approve fictional seed per spec 11.
- Where staging test-account credentials are kept (a password manager; never in the repo).

**N. Reporting.** How the founder wants progress: GitHub issues and PRs (default), a daily summary in a pinned issue, or both.

## Phase 6 — Record and configure (after the answers)
1. `docs/DECISIONS.md`: D-IDs for every ruling; ADR-001+; budget; staging domain; auto-merge authority; plan upgrades.
2. Update `WIREFRAME_INVENTORY.md` scope values (`in`, `tracking-only`, `manual`, `deferred`). Mark deferred items in FEATURE_INVENTORY and API_INVENTORY.
3. Fill the Stack section of `CLAUDE.md` and `docs/TECHNOLOGY_STACK.md`.
4. Fill `scripts/verify.config.sh` for the chosen stack. Scaffold only the tool configs needed for these commands to run on an empty project. The app itself is M0.
5. `.env.example`: final variable names. Ask the founder to add the values. Re-check with `vercel env ls` and `gh secret list` (names only).
6. Git:
   - Create `develop` from `main`.
   - With founder approval, set branch protection: `main` founder-only; `develop` requires PR + CI.
   - Create labels `blocker:founder`, `milestone:M0`…`M6`, `agent:*`.
   - Create GitHub milestones M0–M6.
7. Vercel:
   - Link the project.
   - `develop` → staging, using a custom environment (Pro) or a branch domain.
   - Turn deployment protection on and create the automation bypass secret for CI.
   - `noindex` on staging.
8. Neon: confirm the staging branch and connection variables are present on staging (names only).
9. `node scripts/program.mjs config autoMerge <true|false>`
10. `node scripts/program.mjs config kickoffComplete true` — only after step 11 passes.

## Phase 7 — Access verification (all essential checks must pass)
Run each check and record the result in `docs/CAPABILITY_VALIDATION.md` under "Access checks":
- `gh auth status`, `gh repo view`, and permission to push a branch and open a PR. Test this with a throwaway branch and a draft PR, then close it.
- `vercel whoami`, `vercel project ls`, and a preview deploy of an empty health route.
- A database `select 1` against the staging branch, run from a CI job or a Vercel preview, never by pulling the URL locally.
- `claude mcp list` shows vercel and playwright connected.
- `npx playwright --version`.
- The email and storage sandboxes accept a test call from CI or the preview.

Essential checks are GitHub, Vercel, the database, CI and Playwright. If one fails, stop and tell the founder exactly what to do. Non-essential failures become blockers that the plan works around.

## Phase 8 — Hand-off
- `./scripts/verify.sh kickoff` must print `VERIFY kickoff: PASS`. Show the output.
- Commit on `m0-kickoff`, open a PR to `develop`, and ask the founder to merge it. This is the only routine founder action.
- Print the next step: `./ops/macos/install-autonomy.sh`. This installs the always-on, power-cut-proof service, which runs `scripts/supervisor.sh` → `run-program.sh` for M0→M6 autonomously. Alternatively, run `/goal` for M0 from `docs/GOALS.md` interactively.
