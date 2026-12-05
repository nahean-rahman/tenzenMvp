# M6 security review: hardening and staging release

Reviewer: `security` subagent, 5 Dec 2026, branch `m6-hardening-staging` (62 commits at review time, `git diff develop...HEAD`). Read-only code review, `pnpm audit`, a GitHub workflow and artifact check, and a full OWASP Top 10 (2021) pass for the staging release. Saved by the CTO. The S6-1 description is shortened on purpose: this repository is public and the exposed values have not been rotated yet (the full detail went to the founder).

## Summary
The M6 code changes hold up. The test-support guard fails closed (404 unless APP_ENV is test or staging and VERCEL_ENV is not production; the secret is at least 32 characters and compared by SHA-256 digest with `timingSafeEqual`). Namespace scoping and the TSUP-07 allow-list leave no injection path, and audit rows are never deleted. CRON-10, the 2FA retry, LIKE escaping, the streamed CSV exports, root-relative file URLs and the statement_timeout migration are sound.

One **CRITICAL** finding is in CI artifacts, not in app code (S6-1).

## Dependency scan
| Tool | Result |
|---|---|
| `pnpm audit --prod` | 0 vulnerabilities at every severity |
| `pnpm audit` (all, 843 dependencies) | 0 vulnerabilities at every severity |
| GitHub `security` workflow | Last 5 runs green. M6 adds a `--prod --audit-level high` gate and keeps the all-dependencies high gate. |
| GitHub security features | Dependabot alerts disabled; no code scanning (S6-4) |

## Findings
| ID | Severity | Location | Issue | Fix |
|---|---|---|---|---|
| S6-1 | **CRITICAL** | `playwright.config.ts` (traces on remote runs), `.github/workflows/e2e-preview.yml` (report upload); the repository is public | Failed-test Playwright traces uploaded as public workflow artifacts contained staging CI secret values (request headers) and session cookies. GitHub masks secrets in logs only, not in artifacts. | Code: no traces on remote runs, a pre-upload secret scan, 3-day retention. Founder: delete the existing artifacts, rotate the staging CI secrets, review staging audit rows for unexpected test-support use. |
| S6-2 | LOW | `test-support-namespace.ts` `ownedOrderWhere` / `ownedQuotationWhere` | Ownership was "buyer **or** supplier company", so a seed counterparty's rows could be aged or reset with a namespace. | Require both parties to be namespace-owned. |
| S6-3 | LOW | `lighthouse-staging.yml`, `e2e-preview.yml` `verify-output.log` | The public artifacts expose more than they need to (deployment URL in the log; signed-in screenshots of fictional data). | Short retention; redact the URL. |
| S6-4 | LOW | Repository settings | Dependabot alerts, secret scanning with push protection, and CodeQL are off. | Founder: turn them on (free on public repositories). |

## OWASP Top 10 (2021)
| Category | Status | Notes |
|---|---|---|
| A01 Broken access control | PASS | The `route()` wrapper enforces staff-only access, the permission key, the 2FA gate and the idle timeout. Ownership checks hold (another company's order is a 404). Impersonation writes are refused and audited. The permission matrices are in the regression suite. |
| A02 Cryptographic failures | **FAIL until S6-1 is closed** | Bank details use AES-256-GCM (HKDF-derived, versioned key that must differ from AUTH_SECRET). Passwords use scrypt. Cookies are `__Secure-`. HSTS is sent. |
| A03 Injection | PASS | `$queryRawUnsafe` appears only in test-support, with identifiers checked by `ident()` and values bound as parameters. LIKE wildcards are escaped. The CSV formula guard is in place. |
| A04 Insecure design | PASS (B-103 open, flag off) | The two-person rule above $50,000 is frozen at creation, a DB CHECK requires distinct approvers, and the threshold uses the frozen FX rate. |
| A05 Security misconfiguration | PASS (S6-3, S6-4) | CSP, XFO DENY, nosniff, Referrer-Policy, Permissions-Policy, HSTS and X-Robots-Tag are set. Staging sits behind Vercel Authentication. MARKETING_MODE=live is refused outside production. |
| A06 Vulnerable components | PASS | `pnpm audit` is 0 at every severity. |
| A07 Authentication failures | PASS | Staff 2FA is mandatory. Staff sessions time out after 30 minutes idle. Lockout and rate limits are in place, the 2FA attempt cap ends the session (with a retry), and CRON-10 purges stale counters. |
| A08 Integrity failures | PASS | Actions are pinned by SHA and installs use a frozen lockfile. |
| A09 Logging failures | PASS | Audit rows cover state changes, test-support calls, purges and exports. Logs carry error names and request ids only. |
| A10 SSRF | PASS | No server-side fetch of user-supplied URLs. |

**Closed in M6:**
- M4 L-6 / Perf S7: role-level statement_timeout.
- M5 L-1: 2FA retry.
- M5 L-2: rate_limits purge.
- Unescaped `%` / `_` in searches.

**Still open and tracked:**
- M1 L-1 (B-58), M1 L-3, L-4, L-5, L-6a
- M2 L-6/L-7 (B-67)
- M4 L-2 (B-89)
- M5 S2 MEDIUM (B-103, flag off)
- M5 S7 LOW (B-19, flag off)
- M5 S8 info (B-106)

SECURITY: CRITICAL=1 HIGH=0 MEDIUM=0 LOW=3

## Fixes (T6-22)
| ID | State | Evidence |
|---|---|---|
| S6-1 | **Partly fixed, still OPEN.** The code side is done; founder actions are pending (B-109). | `277b651`: `trace: "off"` whenever `PLAYWRIGHT_BASE_URL` is set. `scripts/ci/scan-artifact-secrets.sh` runs before every upload (e2e-preview, lighthouse-staging). It fails on any secret value or on any zip (trace), and the upload is then skipped. `retention-days: 3`. Self-test: a planted value gives exit 1, a clean file exit 0. Deleting the existing artifacts and rotating the secrets are founder-only under `scripts/hooks/guard-bash.mjs`. |
| S6-2 | Fixed | `19331ff`: both parties must be namespace-owned; API tests added. |
| S6-3 | Fixed | `277b651`: deployment URL redacted in `verify-output.log`; 3-day retention. |
| S6-4 | Open (founder: repository settings) | B-109 |

After fixes: SECURITY: CRITICAL=1 HIGH=0 MEDIUM=0 LOW=1. S6-1 stays open until the founder rotates the secrets and deletes the old artifacts.

## Re-check after B-109 (5 Dec 2026)
Reviewer: `security` subagent, read-only, at `ba9ee71`. Artifacts were checked by API metadata only; no artifact contents and no secret values were read.

- **S6-1: CRITICAL closed.**
  - The founder deleted all 208 earlier artifacts and rotated the staging secrets at 09:34–09:35Z (`ba9ee71`, B-109 steps 1–2).
  - The CTO verified: 0 artifacts created before the rotation remain, and the GitHub secret list shows all four secrets updated.
  - The only artifacts left were uploaded after the fix and passed the pre-upload secret scan, which also refuses any zip (trace).
  - The code fix is re-verified in the tree: traces are off on remote runs; the scan precedes every upload and covers all secrets; retention is 3 days.
- **S6-1R: MEDIUM residual, open (founder step 3).** During the exposure window, anyone holding both leaked values could have created a namespaced staff fixture with 2FA. Rotating the secrets does not delete such an account.
  - Why MEDIUM: staging sits behind Vercel Authentication and the bypass is revoked; the data is fictional; staff sessions idle out after 30 minutes.
  - Fix: review `audit_logs` rows with action `test_support.%` and the `example.test` staff users since 29 Nov 2026 against the CI runs, then reset any namespace that no CI run created.
- **S6-4: LOW, partly fixed.** Secret scanning and push protection are now on. Dependabot alerts and CodeQL are still off, and the repository is public.
- **S6-5: LOW, new, fixed.** `minimatch` 11.0.8 (GHSA-3924-r96c-gp9w), dev/lint only. Fixed by pinning `minimatch` to 11.0.10 in `pnpm-workspace.yaml`; after the change `pnpm audit` reports "No known vulnerabilities found".
- **Commits since the first review show no new issues:**
  - `4ff6e58`: the ticket list now uses the same category scope as the detail check, with bound keys and no injection. It can only show rows the detail check already allows.
  - `19331ff`: orders and quotations need both parties to be namespace-owned.
  - `a9316ba`: the forced-error route is refused outside staging/test and otherwise needs the exact test-support guard.
  - `7cdc3b0`: escaping and authorization run before the XLSX stream starts.
  - `31648b4`: an https APP_BASE_URL is required.
  - `9c7817f`, `36b1c4c`: UI only.
- **Dependencies:** `pnpm audit --prod` reports 0 vulnerabilities.

After the re-check, with S6-5 fixed: SECURITY: CRITICAL=0 HIGH=0 MEDIUM=1 LOW=1
