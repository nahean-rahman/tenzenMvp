# M0 security review

Round 1 at `d36d077`: CRITICAL=0 HIGH=2 (H-1 staff 2FA bypass via backup code; H-2 undocumented email-OTP endpoints → account takeover), 8 MEDIUM, 4 LOW, 1 INFO.
Round 2 at `89281963c3246831e2bf793805f3ec5083f568bd` (diff `d36d077..HEAD`). Saved by the CTO from the read-only security agent. Staging remains behind Vercel Authentication (D-26); severities rate the shipping code.

## Round-2 method
Round-1 PoCs re-run (adapted) as vitest tests against real handlers + Better Auth + throwaway embedded Postgres (scratchpad only); full diff review (auth wrapper/allowlist, auth.ts, uploads, storage, files routes, env, vercel-build, seed, security headers, noindex proxy, /help, /legal/[doc], idempotency, page guards, workflows, lock email). Commands: `pnpm test:api` 125/125; security-related unit tests 38/38; `pnpm audit --audit-level high` exit 0 (1 moderate, dev-only minimatch); no unpinned actions; routes-manifest headers present.

## Round-1 status
| ID | Sev | Status | Evidence |
|---|---|---|---|
| H-1 | HIGH | **fixed** | verify-backup-code on unenrolled staff → 403 `TWO_FACTOR_NOT_ENROLLED`; `/api/v1/me` stays 403; no false audit; 6 wrong TOTP → session deleted; real enrolment works; session hook re-checks verified TOTP (`auth.ts:239-243`) |
| H-2 | HIGH | **fixed** | deny-by-default allowlist (`auth-handler.ts:39-58`); 47 paths × POST/GET incl. path variants → 404/405, 0 OTP rows; takeover chain fails at step 1; allowlist matches all UI auth calls |
| M-1 | MED | partial → R2-01 | cooldown uniform; verified accounts get no code; shortcut created a new oracle (R2-01) |
| M-2 | MED | partial (founder) | enumeration fixed (identical 401s; one lock email per lock); lock-until-reset DoS awaits B-24 (issue #4) |
| M-3 | MED | fixed | 20 parallel → count 20, locked, 1 audit row, 1 email |
| M-4 | MED | fixed | `/change-password`, `/update-user` 404; `accountType`/`country` input:false; extra sign-up fields ignored |
| M-5 | MED | fixed | CSP frame-ancestors/base-uri/object-src/form-action, XFO DENY, Referrer-Policy, nosniff, Permissions-Policy, HSTS on staging/production |
| M-6 | MED | fixed | env fail-closed on Vercel; vercel-build requires Preview + APP_ENV=staging |
| M-7 | MED | fixed | `pnpm audit --audit-level high` exit 0 |
| M-8 | MED | partial (accepted) | rotation revokes sessions + clears locks; shared seeded staff password with first-come TOTP covered by D-26 protection; replace with invite flow before real staff onboard |
| L-1 | LOW | fixed | public files require attached; max-age 300 |
| L-2 | LOW | open (M1) | Blob download disposition; image re-encode planned for M1 |
| L-3 | LOW | fixed | origin check enforced; cross-origin/null/missing Origin → 403 |
| L-4 | LOW | fixed | all actions SHA-pinned; bypass secret step-scoped; event values via env |
| I-1 | INFO | accepted | preview builds migrate/seed shared staging DB (Preview + staging only) |

## New round-2 findings
| ID | Sev | CWE | Location | Description | Resolution |
|---|---|---|---|---|---|
| R2-01 | MEDIUM | CWE-204/208 | `auth-handler.ts:317-323` | Verified-email shortcut skips Better Auth's per-IP limit → after quota burn, verified=200 vs unverified/unknown=429; timing ~3× | **Fixed** `4df3961` (all emails go through Better Auth's limiter; send suppressed + code row deleted for verified accounts; regression tests in `security-otp-resend.api.test.ts`) |
| R2-02 | LOW | CWE-693 | `security-headers.ts:6-11` | CSP lacks script-src/default-src (no XSS found) | Nonce-based script-src before user-generated content (M1/M2) |
| R2-03 | LOW | CWE-362 | `idempotency.ts:15,57-66` | 60 s stale window vs function duration → possible double execution of long mutations | Set `maxDuration`/lease before M4–M5 mutations |
| R2-04 | INFO | CWE-770 | `auth-handler.ts:397`; `rate_limits` | Unbounded growth of per-email failure rows | Scheduled purge (M4 cron) |
| R2-05 | INFO | CWE-829 | `e2e-preview.yml:20-33,46` | Branch-name gate is not a trust boundary; relies on Vercel fork protection | Confirm fork protection and `deployment.ref` on first real run |
| R2-06 | INFO | — | lock email | No enumeration; volume up to ~96/day/account if 15-min locks are approved | **Fixed** `4df3961` (one lock email per account per 24 h; audit row per lock) |

Also verified: `X-Session-Idle-Remaining` staff-only; page guards; upload permission keys; atomic completion; local driver 404 on staging; RFC 5987 Content-Disposition; noindex outside production; no secrets in diff.

CRITICAL=0 HIGH=0
BLOCKING=0
