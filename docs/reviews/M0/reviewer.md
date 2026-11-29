# M0 review — reviewer

Round 1 at `d36d077`: BLOCKING=3 (B1 Better Auth endpoints outside contract; B2 lockout race; B3 uploads without permission checks), 9 should-fix, 5 nits.
Round 2 at `8928196` (diff `d36d077..HEAD`, 25 commits, 118 files). Saved by the CTO from the read-only reviewer agent.

## Round-2 method
Each round-1 finding verified in code and tests (not commit messages); new diff reviewed against CLAUDE.md; every changed test assertion checked for justification; gate scripts (`verify.sh`, `trace-check.mjs`, `docs-check.mjs`) confirmed unchanged; `vercel-build.sh` only stricter; CI actions SHA-pinned with step-scoped bypass secret. Commands at `8928196`: `pnpm lint` 0, `pnpm typecheck` 0, `pnpm test:unit` 273 passed, `pnpm test:api` 125 passed, `pnpm db:migrate:check` no drift.

## Round-1 findings status
| ID | Sev | Status | Evidence |
|---|---|---|---|
| B1 | blocking | fixed | `auth-handler.ts:40-60,204-212` allowlist (404/405); `accountType`/`country` `input:false`; `emailOTP.disableSignUp`; `disableOriginCheck:false`; `security-auth-allowlist.api.test.ts` (30 paths → 404) |
| B2 | blocking | fixed | atomic increment + conditional lock + same-tx audit (`auth-handler.ts:545-577`); `security-lockout.api.test.ts:27` (20 parallel → locked, 1 audit row, 1 email) |
| B3 | blocking | fixed | purpose → permission key (`packages/shared/src/uploads.ts`), UPL-01 check, `assertMayChange` for UPL-02/06; docs + OpenAPI updated; `uploads-permissions.api.test.ts` |
| S1 | should-fix | fixed | `support.dashboard.view` check; all staff roles in `console-boundaries.spec.ts` |
| S2 | should-fix | fixed | every page guards itself; rule in SYSTEM_ARCHITECTURE |
| S3 | should-fix | fixed | auth bookkeeping + audit transactional; failures surface |
| S4 | should-fix | partial → escalated | owner emailed per lock, reset clears it; lock-until-reset DoS recorded in B-24 / issue #4 for the founder (CTO, after round 2) |
| S5 | should-fix | fixed | public route serves attached files only; RFC 6266 disposition; shorter cache |
| S6 | should-fix | fixed | noindex in every non-production env (`robots-noindex.ts`, `env.ts`) |
| S7 | should-fix | open → CTO | traceability/test-results evidence refreshed after `verify.sh M0` at the final HEAD |
| S8 | should-fix | resolved by ruling | D-27 moves WF-113 (results) to M2; WF-113 no longer marked Done in M0 (CTO, after round 2) |
| S9 | should-fix | fixed | conditional `updateMany`; `upload.rejected` audit; 20-parallel test |
| N1–N5 | nit | fixed | as reported |

## New round-2 findings
| ID | Sev | File:line | Issue | Resolution |
|---|---|---|---|---|
| R2-01 | should-fix | `docs/BUSINESS_RULES.md:36-37` | Duplicate rule ID BR-GEN-20 | Fixed by CTO: new rule renumbered BR-GEN-21 (B-47, notifications.ts updated) |
| R2-02 | should-fix | `docs/TRACEABILITY.md` | New routes (`/help`, `/legal/:doc`) and new security tests not listed | CTO refreshes with S7 after `verify.sh M0` |
| R2-03 | nit | `support/(console)/page.tsx:7,22` | Denied-dashboard exit links to `/support/tickets` (404 until M5) | Accepted as known M0 limitation |
| R2-04 | nit | `supplier/page.tsx:15` | "Read the Seller Guide" label | Fixed by CTO: "Visit the Help Center" |
| R2-05 | nit | `server/http/idempotency.ts:15` | 60 s in-progress timeout independent of route duration | Track for M5 finance idempotency (document in API_REFERENCE then) |
| R2-06 | nit | `auth-handler.ts:412-431` | Correct password resets failure counter before 2FA; TOTP challenges unlimited apart from per-IP rate limit | Passed to security round 2 |

BLOCKING=0
