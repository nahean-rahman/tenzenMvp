# Agent registry
The main session is the **CTO / orchestrator** (docs/ORCHESTRATION.md). The specialists below are subagents in `.claude/agents/`. None of them can spawn further agents (`Agent` is disallowed). Read-only agents cannot edit files: their reports are the output, and the CTO saves them to `docs/reviews/<M>/`.

| Agent | Responsibility / when used | Model | Access |
|---|---|---|---|
| `accessibility` | Accessibility specialist. Use on M0, M2, M6 and any milestone with new forms or components to audit WCAG 2.1 AA. | sonnet | read-only |
| `api-architect` | API architect. Use before implementing any endpoint: designs the OpenAPI contract, API IDs, error model, pagination, idempotency and permission requirements; maintains API_INVENTORY and API_REFERENCE. | opus | read/write |
| `backend-engineer` | Backend engineer. Use to implement API endpoints, business logic, state machines, jobs and integrations against the approved OpenAPI contract. | sonnet | read/write |
| `database-engineer` | Database engineer. Use for PostgreSQL schema, migrations, indexes, constraints, seed data and DATABASE_SCHEMA docs. | sonnet | read/write |
| `design-system-engineer` | Design system engineer. Use to build and maintain tokens, shared components and patterns (WF-110–128) before screens need them; maintains DESIGN_SYSTEM.md. | sonnet | read/write |
| `devops-engineer` | DevOps engineer. Use for local environment, CI/CD workflows, Vercel project/environments, Neon branches, secrets wiring, monitoring and deployment scripts. | sonnet | read/write |
| `frontend-engineer` | Frontend engineer. Use to implement screens (WF-IDs) as real routes wired to the API, with all states and responsive layouts. | sonnet | read/write |
| `performance` | Performance engineer. Use on M2, M6 and any milestone with heavy lists, search or dashboards to measure web vitals, API latency and query plans. | sonnet | read-only |
| `product-analyst` | Business analyst / product owner. Use to extract and reconcile requirements from docs/spec and wireframes, maintain FEATURE_INVENTORY, BUSINESS_RULES, ROLES_AND_PERMISSIONS and TRACEABILITY, and check scope before each milestone. | opus | read/write |
| `project-manager` | Project manager. Use to break a milestone into tasks, maintain TASK_TRACKER, PROJECT_STATUS, PROGRAM_STATE and BLOCKERS, and to re-plan around blockers. | sonnet | read/write |
| `qa` | QA engineer. Use at the end of each milestone, and whenever a workflow is built, to exercise the real app as each role and write Playwright tests tagged with WF-IDs. | sonnet | read/write |
| `release-manager` | Release manager. Use at M6 and whenever staging is (re)deployed to verify release readiness and produce the deployment verification and final handover. | opus | read-only |
| `reviewer` | Independent code reviewer. Use before closing any milestone or merging a PR. Checks the diff against the spec, CLAUDE.md rules and wireframes; does not trust completion claims. | opus | read-only |
| `security` | Security reviewer. Use at M1, M5, M6 and on any change touching auth, file upload, finance, impersonation, admin permissions or secrets. | opus | read-only |
| `seo` | SEO specialist. Use on M2 and M6 to audit public marketplace pages for metadata, structured data, sitemaps, canonical URLs, indexing controls and product feeds. | sonnet | read-only |
| `solution-architect` | Solution and software architect. Use for system architecture, module boundaries, integration design and any significant technical decision; writes ADRs and SYSTEM_ARCHITECTURE/TECHNOLOGY_STACK/INTEGRATIONS docs. | opus | read/write |
| `tech-writer` | Technical writer. Use at the end of every milestone (and after significant changes) to sync GitHub documentation with the actual implementation. | sonnet | read/write |
| `ux-reviewer` | UI/UX reviewer. Use on every milestone with screens to compare implemented screens with their wireframes and spec 10 (states, responsive) and catch usability regressions. | sonnet | read-only |

## Independent review mechanism
- Builders never review their own work. Read-only reviewers start with fresh context, read the diff and the wireframes, and end with a parsable summary line.
- `scripts/merge-milestone.sh` refuses to merge unless the required reports exist and show zero blocking findings, `verify.sh` passes, and CI is green.
- `scripts/run-program.sh` re-runs `verify.sh` on `develop` after every milestone session.

## Changing the roster
Add or modify agents through the `tooling-discovery` skill, then update this file and `docs/SKILLS_AND_TOOLS.md` in the same commit.
