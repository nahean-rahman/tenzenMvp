# Progress: Tenzen.shop V1

**Read this first after any restart or compaction**, then `docs/DECISIONS.md` and `CLAUDE.md`.

## Current state (29 Nov 2026)

- **Phase:** 2 (M0 Foundations). Kickoff **approved** by the founder (all ★ answers; `docs/DECISIONS.md`).
- **Branch:** `m0-foundations` (from `m0-kickoff`). `develop` created from `main`; PR #1 retargeted to `develop`.
- **Staging:** provisioned (B-01 closed 29 Nov 2026, issue #2). Vercel Hobby project `tenzen-mvp`, Neon free `tenzen-staging`, private Blob; staging URL = `develop` branch URL (D-26). Preview `d00285d` verified: READY, `/api/health` db ok, 37 seed passwords rotated.

## Done
- [x] Located sources in `~/Downloads` and verified them:
  - v3 kit, specs 00–13 + legacy 14
  - 132 wireframes; manifest 169/169 OK
  - wireframes byte-identical to the live artifact
- [x] Imported the v3 kit into the repo. `main` history and README text preserved.
- [x] `docs/KICKOFF_REPORT.md`: hierarchy, 18 contradictions, 11 gaps, stack, tools, preflight, staging plan, recovery.
- [x] `docs/WIREFRAME_SPEC_MAP.md`: 132 screens → spec → route.
- [x] `docs/KICKOFF_QUESTIONNAIRE.md`: one questionnaire with ★ recommendations; founder steps in §K.
- [x] `docs/ACCESS.md`: access and credential inventory (names only).
- [x] Access preflight:
  - GitHub auth, admin, push, PR and Actions ✅
  - branch protection ❌ (needs GitHub Pro)
  - Vercel CLI ❌
  - Vercel connector ⚠️
  - Neon, Blob, Resend, Sentry ❌
  - runner prerequisites ❌

## Kickoff follow-up (done 29 Nov 2026 unless noted)
1. Record the approved answers in `docs/DECISIONS.md` (D-IDs, ADR-001, ADR-002, authority and limits) and commit.
2. Apply the governance edits:
   - `CODEOWNERS` handle
   - GOALS M6 staging wording (C-08)
   - WIREFRAME_INVENTORY routes and rulings
   - pin `@playwright/mcp`
   - `.env.example` final names
3. Create `develop` from `main`; retarget PR #1; add labels and milestones M0–M6.
4. After the founder completes §K, re-run the access checks:
   - `vercel whoami`
   - `vercel link`
   - Neon `select 1` from a preview
   - `gh secret list`
   - `claude mcp list`
5. Fill `scripts/verify.config.sh` for the stack; run `./scripts/verify.sh kickoff`.
6. Start M0 from a session inside `~/tenzenMvp` (autonomy runner).

## Blockers / external dependencies (all on the founder; see docs/BLOCKERS.md B-01..B-03, issue #2)

X1 (approval) is **done**. Still open as of 29 Nov 2026: X2 (Vercel CLI logged out; connector 403 on team scope), X3 (still Hobby), X4–X7.

| # | Item | Questionnaire |
|---|---|---|
| X1 | Approval of the questionnaire | all |
| X2 | `vercel login` + connector consent | K1, K2 |
| X3 | Vercel Pro and GitHub Pro upgrades (if approved) | D1, D2, K3 |
| X4 | Neon + Blob install on the Vercel project | K4 |
| X5 | Resend / Sentry / PostHog accounts and env values | K5, K6 |
| X6 | Mac mini always-on, automatic login, Claude token, MCP approval | K7–K9 |
| X7 | Logo SVGs, official contact details, live-site host | B4, B5, I3 |

## Test results
None yet (no code). CI on PR #1 is expected to fail until M0 configures `verify.config.sh`.

## Commits
- `e1c41d5` docs(kickoff): import v3 kit and approved sources; kickoff report, questionnaire, access inventory
