# Security audit
Owner: security. This file summarizes the security review reports in `docs/reviews/M<N>/security.md`. Those reports hold the full findings, file references and evidence. Last synced 30 Nov 2026 (tech-writer, M1).

| Date | Milestone | Scope | Critical | High | Medium | Low | Report |
|---|---|---|---|---|---|---|---|
| 29 Nov 2026 | M0 | Auth, sessions, staff 2FA, uploads, headers, CI pipeline (`m0-foundations`) | 0 | 2 found in round 1 (H-1, H-2), both fixed | 8 (M-1..M-8): 5 fixed, 3 partial (R2-01 follow-up, founder item, accepted) | 4 (L-1..L-4): 3 fixed, L-2 carried to M1 | [`docs/reviews/M0/security.md`](reviews/M0/security.md) |
| 30 Nov 2026 | M1 | Supply side: every changed route and service, the permission engine, storage, invitations, test-support and cron guards, the rich-text sanitiser, CSP (`git diff develop...m1-supply`, base `2ce13e9`) | 0 | 0 | 4 (M-1..M-4), all fixed in `a89ef96` | 6 (L-1..L-6): L-2 and L-6b fixed; L-1, L-3, L-4, L-5, L-6a open | [`docs/reviews/M1/security.md`](reviews/M1/security.md) |

The M0 L-2 item (download disposition and image re-encoding) was built in M1 (`c42cd3a`).

## Open findings
| ID | Milestone | Severity | Summary | Tracking |
|---|---|---|---|---|
| M1 L-1 | M1 | low | Payout bank detail changes (SUP-04) need no re-authentication and notify no one. | B-58; settle before M5 payouts |
| M1 L-3 (+ M2 L-3) | M1 | low | Company membership grants read access to the company's private uploads. **Closed for** `ticket_attachment` (owner-only, M2) and for `rfq_attachment`, `quotation_attachment`, `inquiry_attachment` (ADR-009 item 3 view key on the company path, plus the purpose-bound attached-entity path through trade-access; M3 T3-18, 78cc1fb, tests/api/uploads-trade-access.api.test.ts R1–H1). **Open for** the purposes without a `view` key (order, shipment, delivery, dispute, verification, certification, KB, CSV import). | each M4/M5 purpose declares its view key when it ships |
| M1 L-4 | M1 | low | The invitation token is in the URL path. | `docs/KNOWN_ISSUES.md` |
| M1 L-5 | M1 | low | There is no per-company invitation cap. | before live email (B-45) |
| M1 L-6a | M1 | low | Public files stay CDN-cached for up to 1 hour after detach. | `docs/KNOWN_ISSUES.md` |

For the status of the M0 partial items (M-1, M-2, M-8), see the M0 report.

## Dependency scan results
| Date | Milestone | Tool | Result |
|---|---|---|---|
| 30 Nov 2026 | M1 | `pnpm audit` (review session) | No known vulnerabilities. New dependencies: `sharp@0.35.5`, `@vercel/blob@2.9.0` (also in `packages/db`). |
| 29 Nov 2026 | M0 | `pnpm audit --audit-level high` | exit 0 (M0 M-7) |

The `security` workflow (osv-scanner, `pnpm audit`, TruffleHog) runs on every PR to `develop`. Its result for the M1 PR is not recorded yet.
