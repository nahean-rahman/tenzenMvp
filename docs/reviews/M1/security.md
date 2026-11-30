# M1 Security review: supply side

Branch `m1-supply`, scope `git diff develop...HEAD` (base 2ce13e9). Reviewer: security (read-only); saved by the CTO from the reviewer's output.

Method: source review of every changed route and service, the permission engine, storage drivers, invitations, test-support and cron guards, the rich-text sanitiser and the CSP. `pnpm audit` run in the review session: "No known vulnerabilities found". The `security` workflow (osv-scanner, pnpm audit, TruffleHog) runs on PRs to develop. No `.env*` file was read.

## Verified secure (no finding)
- **Invitations (TEAM-02/06/08/09, AUSR-09):**
  - Tokens are 32-byte base64url; only their SHA-256 is stored; they expire after 7 days.
  - Single use is enforced by a conditional `updateMany`, and resending rotates the token.
  - Invites are rate-limited.
  - Accepting needs a verified email that matches the invite.
  - Staff invites are Super Admin only.
- **Staff role change and suspension:**
  - Suspend, deactivate and reset-access delete all sessions and end impersonations.
  - Roles are rebuilt from the database on every request.
  - Self-action and last-Super-Admin guards use row locks.
- **Files:**
  - UPL-05 checks ownership or the attached entity, then issues a 5-minute presigned URL. Non-images download as attachments, and private access is audited.
  - UPL-09 serves only public, attached files whose owner is public, with `nosniff` and a sandbox CSP.
  - The Blob client token is pinned.
  - Images are sniffed and re-encoded with sharp (40 MP cap, metadata dropped).
  - The local storage driver returns 404 outside dev/test.
- **Bank details:**
  - AES-256-GCM with an HKDF key from `BANK_DETAILS_ENCRYPTION_KEY`. The key must be at least 32 characters and differ from `AUTH_SECRET`; the dev key is refused on staging and production.
  - Output and audit rows show only the last 4 digits.
  - Access is Owner and Finance only; impersonation cannot reach it.
- **CSV import:**
  - 500-row cap and size cap.
  - Only the caller's own single-use upload is accepted.
  - Every row runs full validation, and commit re-validates the images.
  - Another tenant's upload gives 422.
  - CSV exports neutralise formula characters.
- **Rich text:** allowlist rebuild with escaped text; only `a[href]` with http/https/mailto survives. Applied at write time; the single `dangerouslySetInnerHTML` sink re-sanitises.
- **CSP:** per-request nonce with `strict-dynamic`; no `unsafe-inline`; `script-src-attr 'none'`, `frame-ancestors 'none'`, `object-src 'none'`. XFO, nosniff, Referrer-Policy and HSTS are set.
- **Test-support:**
  - 404 unless `APP_ENV` is test or staging, the deployment is not production, the secret is at least 32 characters and the header matches (constant-time comparison).
  - Refused on production by the env loader.
  - Every call is audited.
  - Restricted to example.test addresses (see M-4).
- **Cron:** Bearer `CRON_SECRET` with a constant-time comparison; the `now` override works only in dev/test; the dev secret is refused on staging.
- **IDOR and tenant isolation:** every lookup is scoped by company or case and returns 404 otherwise. Proved by the QA matrix (`e2e/security/m1-permission-matrix.spec.ts`).
- **Permission keys:** match ROLES_AND_PERMISSIONS for every M1 route. FLAG-06 checks the permission key for each target.
- **Rate limiting:** every `/api/v1` route uses `consumeRate`.
- **Open redirect:** `safe-next.ts` allows same-origin paths only.

## Findings
| ID | Severity | File:line | Issue | Exploit scenario | Fix |
|---|---|---|---|---|---|
| M-1 | MEDIUM | `services/products.ts:1015` (`attachFiles` :321-328); `uploads.ts:395-420` | Images and documents added to an open revision of an approved product are attached to the live product at save time, so UPL-09 serves unmoderated (even rejected) revision files publicly. | A supplier adds a revision image to an approved product. Anonymous `GET /api/v1/files/<uploadId>` → 200. | Attach revision files to the `ProductRevision`. Move them to the product on revision approve and detach on reject. Test: a revision-only image gives 404 on UPL-09. |
| M-2 | MEDIUM | `uploads.ts:349-357`; `audit.ts:139-146` | In a "View as" overlay, read-audit rows (`upload.accessed`) record the target user with no staff identity; `impersonatorId` is never populated. | Support views as a supplier owner and opens a verification document → the row says the owner downloaded it. | Set `impersonatorId` from `ctx.impersonation` in `actorOf` and every direct `writeAudit`. Test. |
| M-3 | MEDIUM | `verification.ts:436-445`; `verification-review.ts:385-388` | VER-03 replace is allowed while the case is in review. VCASE-05 decides by `documentId` only, so an approval can land on a file the reviewer never saw. | The reviewer views a genuine licence; the supplier PUTs a forged upload; the reviewer approves → the forged file is approved. | Refuse VER-03 with 409 while the case is in review, and/or have VCASE-05 carry the `uploadId` that was viewed (409 `stale_version` on mismatch). Tests. |
| M-4 | MEDIUM | `services/test-support.ts:38, :58, :215-221, :303-310` | Fixtures and seed users share `@example.test`. TSUP-04 namespace `admin` deletes the seeded Super Admin; TSUP-05 re-enrols TOTP for any example.test staff user; TSUP-01 reads any seeded user's reset mail. | With the staging secret: reset namespace `admin`, or TOTP plus reset-mail takeover of the seeded Super Admin. Staging only, fictional data. | Give fixtures a reserved, non-overlapping address shape (e.g. `ns-` namespace prefix) and apply the same predicate in TSUP-01/02/04/05. Unit test that `resetNamespace("admin")` matches no seed users. |
| L-1 | LOW | `supplier-company.ts:919-934` | Replacing payout bank details needs no re-authentication and notifies no one (BEC vector once M5 payouts exist). | A compromised Finance login replaces the account silently. | Log as a proposed rule behind a flag (notify Owner/Finance; optional step-up re-auth). Settle before M5. |
| L-2 | LOW | `admin-suppliers.ts:165-170` | Finance staff get the account holder name, branch and SWIFT in addition to the last 4 (BR-FIN-14: staff see last 4 only). | `GET /api/v1/admin/suppliers/<id>` as Finance. | Staff DTO `{ bankName, last4, updatedAt }`. |
| L-3 | LOW | `uploads.ts:104-113` | Company membership grants read access to all of the company's private uploads regardless of purpose (harmless in M1). | Future: a viewer downloads finance or dispute evidence. | Require the purpose's view permission when access is via company match. |
| L-4 | LOW | `team.ts:56` | Invite token is in the URL path (logs, history). 256-bit, single use, 7 days. | Log reader replays an unaccepted invite. | Move the token to the URL fragment. |
| L-5 | LOW | `team.ts:139-178`, invitation email template | No per-company invite cap: Tenzen-branded emails to any address (spam or phishing once email is live). | Loop the invite endpoint. | Per-company daily cap and per-recipient de-duplication. |
| L-6 | LOW | `api/v1/files/[uploadId]/route.ts:38`; `test-support.ts:251` | (a) Public files are CDN-cached for 1 h after detach. (b) TSUP-04 leaves orphan blobs. | An archived image stays served for up to an hour. | (a) `s-maxage=300` or purge. (b) Remove blobs after commit. |

## Dependencies and pipeline
- `pnpm audit`: no known vulnerabilities. New dependencies: `sharp@0.35.5`, `@vercel/blob@2.9.0`.
- `security.yml` runs when the PR opens; re-check it then.
- `TEST_SUPPORT_SECRET` is a Preview variable, so every preview deployment exposes test-support behind the secret. Acceptable once M-4 is fixed.

CRITICAL=0 HIGH=0
BLOCKING=0
