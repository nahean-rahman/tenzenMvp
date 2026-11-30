# Change report — Tenzen Claude Code kit v1 → v2 (29 Nov 2026)

## Summary
v1 had 7 files: CLAUDE.md, KICKOFF, GOALS, 3 agents and settings. v2 has 91 files and turns the kit into an autonomous engineering system:
- a CTO/orchestrator plus 18 specialist agents, with independent review gates
- a tooling-discovery phase and a registry
- a single kickoff that collects every decision and verifies access
- gates and a runner that advance milestones by themselves, with checkpoints and context recovery
- a full GitHub documentation set

Everything valid in v1 is kept: domain rules, milestone goals, verification rules, the wireframe mapping and the security limits.

## Preserved from v1 (unchanged in substance)
- All fixed domain rules in CLAUDE.md:
  - the order, inquiry, RFQ, quotation, dispute and ticket state machines
  - the auto-rules (5-day auto-cancel, 7-day auto-confirm, 3-day clearance, dispute hold)
  - ID prefixes, money and date formats
  - staff 2FA and 30-minute timeout, the $50k second approval, impersonation limits, audit logging
- The definition of done for a screen, and the rule against weakening tests or gates.
- Hard limits: no production deploys or changes, no unapproved spending, no live payments, emails or pixels from staging, no destructive git.
- All seven milestone `/goal` conditions (M0–M6), with the same acceptance criteria and turn caps.
- The wireframe → milestone mapping.
- The reviewer, qa and security agents, with their v1 checklists kept and extended.

## Modified
| File | Change |
|---|---|
| `CLAUDE.md` | Imports `docs/ORCHESTRATION.md`. Adds: approved-only business rules (`proposed` rules go behind a feature flag that is off); the marketing test-mode rule; the branch model (`m<N>` → `develop` = staging, `main` = founder); install restrictions; regression E2E in the gate; session hygiene via hooks. The screen count is now stated as **132** (verified), and kickoff re-verifies it. |
| `docs/KICKOFF.md` | Rewritten as 8 phases: source verification, capability validation against official docs (C1–C10), tooling discovery, inventories, ONE consolidated questionnaire (sections A–N), configuration, access verification, hand-off. New items it raises: **15 scope-conflict screens**, the Outfit font, two sets of company contact details, auto-merge authority, the Vercel plan (custom environments need Pro), budget caps, terminal-install approval and the secrets handover method. |
| `docs/GOALS.md` | Each goal now starts with "Follow the milestone-cycle skill" and ships via `merge-milestone.sh` into `develop`. Added: the three run modes, the journeys J1–J4 with their deadlines, a single-session Program goal, and a statement that all 132 screens are mapped exactly once. All goals stay under the 4,000-character limit; the longest is 1,118. |
| `.claude/settings.json` | Permission rules use the current `Bash(cmd *)` syntax. Expanded allow and deny lists. Added hooks (SessionStart, PreToolUse for Bash and MCP, PreCompact). Denies `Agent(fork)`, so delegation goes to the defined specialists. |
| `reviewer`, `qa`, `security` agents | Now target `develop`, have Edit/Write and Agent disallowed (qa can write tests only), and end with a parsable summary line used by the merge gate. |
| `SETUP.md` | Rewritten for v2: WSL2 on Windows, source export, logins, Neon, the runner. |

## Added
**Orchestration**
- `docs/ORCHESTRATION.md`: the CTO role, a roster in 5 lanes, the 10-step milestone cycle, autonomy and escalation rules, and context recovery.
- 15 new agents. With the 3 kept from v1 that makes 18:
  - plan: product-analyst, project-manager
  - design: solution-architect, api-architect, database-engineer
  - build: backend-engineer, frontend-engineer, design-system-engineer, devops-engineer
  - verify: performance, accessibility, seo, ux-reviewer
  - ship: tech-writer, release-manager
- 4 skills:
  - `tooling-discovery`: discover, evaluate, install, verify and register tools
  - `milestone-cycle`
  - `checkpoint`
  - `docs-sync`

**Automation scripts**
- `scripts/verify.sh`, rebuilt. Modes are kickoff, M0–M6, all and ci. It runs cumulative regression E2E, includes the journeys, and fails on any unconfigured step.
- `scripts/verify.config.sh`: the stack commands, filled in at kickoff.
- `scripts/trace-check.mjs`. It:
  - checks that every wireframe file has inventory and traceability rows
  - at kickoff, requires routes and a founder ruling on every scope
  - at each milestone, requires every in-scope screen to be Done with evidence and an `@WF` test, every API to be Done with tests, and the journeys to have tests by their deadline
- `scripts/docs-check.mjs`: 41 required docs, filled progressively by stage.
- `scripts/program.mjs`: program state, goal extraction, tags, attempt counting.
- `scripts/merge-milestone.sh`. It merges into `develop` only after checking the required review reports, `verify.sh` and CI, and only when auto-merge is granted. Otherwise it leaves the PR for the founder.
- `scripts/run-program.sh`: the autonomous runner. It starts a fresh headless `/goal` session per milestone, re-verifies independently on `develop`, retries up to `MAX_ATTEMPTS`, opens a `blocker:founder` issue when stuck, and resumes from git state.
- `scripts/setup.sh`.

**Hooks** (in `scripts/hooks/`)
- `session-context.mjs`: re-injects status after startup, resume, clear and compaction.
- `guard-bash.mjs`: 19 rules covering prod deploys, promote/DNS, env secrets, force-push, pushes to main or develop, raw `gh pr merge`, secret reads, environment dumps, the production DB, destructive DB commands outside localhost, and more.
- `guard-mcp.mjs`: Vercel, GitHub and Neon MCP tools are read-only.
- `precompact-checkpoint.mjs`.

**Configuration**
- `.mcp.json`: Vercel MCP (OAuth, read-only through the guard) and Playwright MCP.
- `.github/`:
  - `ci.yml`, with a Postgres service
  - `e2e-preview.yml`: Playwright on every Vercel deployment, with the protection-bypass header
  - `security.yml`: TruffleHog, dependency review and CodeQL
  - PR template, CODEOWNERS for governance files, Dependabot and a blocker issue template
- `.env.example` (names only, with `APP_ENV`, `MARKETING_MODE` and `ROBOTS_NOINDEX` guards) and `.gitignore`.

**Documentation**
- Root docs: `AGENTS.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`.
- 36 docs under `docs/`, covering everything in your list plus capability validation, orchestration and program state.
- **Pre-filled with real data:**
  - `WIREFRAME_INVENTORY.md`: all 132 screens with names, app, milestone, and the 15 `ruling-needed` scopes
  - `TRACEABILITY.md`: 132 rows
  - `AGENT_REGISTRY.md`: 18 agents
  - `SKILLS_AND_TOOLS.md`: the kit's tools
  - `CAPABILITY_VALIDATION.md`: kit-time results C1–C10
  - `PROGRAM_STATE.json`

## Validated
**Against current official docs (29 Nov 2026)**
- Claude Code features this kit relies on:
  - `/goal`: the evaluator reads only the transcript; conditions ≤4,000 characters; works with `-p`; needs v2.1.139+
  - subagent frontmatter (`tools`, `disallowedTools`, `model`, nesting rules, worktree isolation branching from the default branch)
  - skills location and frontmatter
  - hook events and semantics (SessionStart stdout as context, PreToolUse exit 2, PreCompact, `${CLAUDE_PROJECT_DIR}`)
  - `-p` flags (`--permission-mode auto`, `--permission-prompts none` from v2.1.259, `--max-budget-usd`), and that `-p` loads project hooks and MCP servers
  - permission-rule space syntax; `.mcp.json` `${VAR}` expansion
- Vercel:
  - Container Runtime is in Beta and scales in after 5 minutes idle in production
  - custom environments need Pro (1 per project)
  - Vercel Postgres is retired in favor of Marketplace Postgres (Neon)
  - Vercel MCP is at `https://mcp.vercel.com` with OAuth

**Wireframe artifact (read directly)**
- 132 screens (WF-001…WF-132) plus an index canvas.
- The design-system bundle includes tokens, components and fonts, including **Outfit**, which is not in spec 02 and is flagged for a decision.

**Tests run on the kit**
- `trace-check` on a fixture repo: structure, kickoff, M0 fail-then-pass, M1 fail.
- `docs-check`.
- `program.mjs`: next, set, get, config, tags, goal, and the length check on every goal.
- `verify.sh`: pass, fail and unconfigured cases, with correct exit codes.
- `guard-bash` on 26 sample commands. Its rule for `git clean -fdx` was missing the command; that was fixed and re-tested.
- `guard-mcp` on allow and deny cases.
- The SessionStart and PreCompact hooks.
- shellcheck clean; `node --check` on every script; the YAML and JSON configs parse.
- **Runner smoke test** with stubbed `claude` and `gh`: M0 verified → advanced → M1 retried → blocked with exit 4. This test exposed an attempt-counter bug that would have looped forever. It is fixed and re-tested.

## Not validated (needs your environment)
- Real `claude -p` / `/goal` runs on your plan, and whether auto mode is available to you (checked at kickoff, C2).
- Real GitHub and Vercel calls: `merge-milestone.sh` and the workflows. They are syntax-checked, but have not run against real services.
- The GitHub Actions version tags, and the TruffleHog action pinned to `@main`. Consider pinning it to a release.
- `CODEOWNERS` uses the placeholder `@FOUNDER_HANDLE`; replace it at kickoff.

## Known limits
- Milestones advance automatically only if you grant auto-merge into `develop` at kickoff. Otherwise the runner stops at each green PR for you to merge.
- `main` is never merged by agents.
- The runner needs a machine that stays on (tmux or WSL2). Usage limits pause it; re-running it resumes.

---

# v3 update — sources bundled, Mac mini resilience (29 Nov 2026)

## Added
- **Approved sources bundled into the kit**, so the founder exports nothing by hand:
  - `design/wireframes/`: all 132 wireframes from https://claude.ai/artifact/48NCx4bv51fSdVAAbHQhWw, plus `Main.dc.html` and `canvas.json`.
  - `design/tokens/`: canonical tokens and fonts.
  - `design/system/`: the design-system rules (voice, colour and contrast, typography, layout, imagery, icons, logo) and the reference React components (`bundle.js`, `bundle.css`, `index.d.ts`), from https://claude.ai/artifact/1rE7JM8MQnS2b4FHTCH2yf.
  - `docs/spec/00–13`: copied verbatim from the Project's Markdown docs, plus `14-visily-wireframes-legacy.md`, marked as superseded.
  - `design/MANIFEST.sha256`: 169 checksums. Kickoff verifies them.
- **Power-cut and usage-limit resilience** for an always-on Mac mini:
  - `ops/macos/install-autonomy.sh` sets the power options (restart after power failure, no sleep, Wake-on-LAN, daily power-on safety net), checks automatic login and FileVault, tunes git for slow links, and installs the launchd service.
  - `scripts/supervisor.sh`: launchd keeps it alive. It keeps the Mac awake, prevents duplicate runners, loads the Keychain token, handles every runner exit code, and supports pause and wake flags.
  - `scripts/run-program.sh`, rewritten to:
    - record each session's log and ID before it starts, and resume interrupted sessions with `--resume` (which restores the `/goal`)
    - wait for usage-limit resets, with the wait time stored so it survives reboots
    - wait for the network before every session and git operation
    - auto-commit any work left uncommitted after a crash
    - count only genuine failed attempts
  - `scripts/session-outcome.mjs` classifies how a session ended: completed, usage limit, network, auth, or interrupted.
  - `scripts/reset-wait.mjs` parses the reset time.
  - `scripts/notify.sh` sends Mac notifications, plus optional ntfy phone pushes.
  - `scripts/tenzenctl.sh` is the founder control panel.
  - `docs/OPERATIONS_RESILIENCE.md` is the runbook, including UPS and network advice.
- `program.mjs field` command; capability checks C11–C14.

## Changed
- **Font decision resolved:** the display font is **Plus Jakarta Sans**. This matches spec 02, the wireframe copy of the tokens, and the design system's own change log ("Display typography switched from Outfit to Plus Jakarta Sans … per V1 handover decision"). The design-system artifact's `tokens.css` still named Outfit; it's kept only as `design/system/tokens.stale-outfit.css`.
- KICKOFF Phase 1 now verifies the bundled sources instead of asking for an export. It still asks for the logo SVGs, legal text and contact details.
- SETUP is rewritten for the Mac mini. CLAUDE.md and ORCHESTRATION now cover interruptions. `docs-check` requires the new runbook and the manifest. GOALS points to the service.

## Validated
- **Docs:**
  - `claude setup-token` gives a one-year subscription token, used through `CLAUDE_CODE_OAUTH_TOKEN`.
  - Usage-limit messages include the reset time.
  - There is no documented automatic wait for usage limits in `-p` mode, so the runner implements one.
  - `/goal` is restored on `--resume`.
- **Simulation** with stubbed `claude` and `gh`, run end to end:
  1. Usage limit, then resume of the same session, then M0 verified.
  2. M1 starts, then the process is killed (power cut).
  3. Restart detects the interrupted session and resumes it.
  4. Network error, then resume.
  5. Two completed-but-unverified attempts, then the runner stops as blocked (exit 4). Interruptions were not counted.
- **Unit checks:** the session classifier on 7 cases, including that ordinary prose mentioning "resets" is not mistaken for a limit; the reset parser on 6 formats; the checksum manifest.
- **Static checks:** shellcheck is clean on every script, and the plist is valid.

## Not validated (needs the real Mac)
- `pmset`, launchd and Keychain behaviour, and an actual power-loss restart.
- Real Claude Code usage-limit output in `-p` mode. The parser matches the documented message format; if the wording changes, update `session-outcome.mjs`.
- Logo SVGs could not be exported from the design-system artifact, which stores them as blobs. Kickoff asks for them.
