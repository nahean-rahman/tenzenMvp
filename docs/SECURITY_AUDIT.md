# Security audit
Owner: security. This file summarizes the security review reports in `docs/reviews/M<N>/security.md`. Those reports hold the full findings, file references and evidence. Last synced 1 Dec 2026 (tech-writer, M3 T3-38); M4 row added 2 Dec 2026 (security, M4 review).

| Date | Milestone | Scope | Critical | High | Medium | Low | Report |
|---|---|---|---|---|---|---|---|
| 29 Nov 2026 | M0 | Auth, sessions, staff 2FA, uploads, headers, CI pipeline (`m0-foundations`) | 0 | 2 found in round 1 (H-1, H-2), both fixed | 8 (M-1..M-8): 5 fixed, 3 partial (R2-01 follow-up, founder item, accepted) | 4 (L-1..L-4): 3 fixed, L-2 carried to M1 | [`docs/reviews/M0/security.md`](reviews/M0/security.md) |
| 30 Nov 2026 | M1 | Supply side: every changed route and service, the permission engine, storage, invitations, test-support and cron guards, the rich-text sanitiser, CSP (`git diff develop...m1-supply`, base `2ce13e9`) | 0 | 0 | 4 (M-1..M-4), all fixed in `a89ef96` | 6 (L-1..L-6): L-2 and L-6b fixed; L-1, L-3, L-4, L-5, L-6a open | [`docs/reviews/M1/security.md`](reviews/M1/security.md) |
| 30 Nov 2026 | M2 | Discovery: search SQL, the public-visibility module, UPL-09, AUTH-12..15, notifications, SEO surfaces, redirects, CSP (`git diff develop...m2-discovery`, base `a3196e6`) | 0 | 0 | 3 (M-1..M-3), all fixed: M-1 XLSX macro/OLE check + extension bound to the sniffed type (`14f96c1`), M-2 SSR catalog pages spend the public-read budget (`e0949d2`), M-3 bounded sitemap routes (`e08e533`) | 7 (L-1..L-7): L-1 `abe0132`, L-2 `1158dce`, L-3 ticket attachments owner-only `14f96c1` (inquiry part closed in M3), L-4 `23f38f8` + `88dec77`, L-5 `5c06400` fixed; L-6 technical part fixed (`c8b1a7a`), L-6 caps and L-7 open under B-67 | [`docs/reviews/M2/security.md`](reviews/M2/security.md) |
| 1 Dec 2026 | M3 | Quoting: every new or changed `/api/v1` route (INQ, SINQ, RFQ, SRFQ, SQT, BQT, ATRD), CRON-02/03, route and cron wrappers, idempotency, `trade-access/*`, `trade-state.ts` (accept → order), UPL-05 trade reads, notifications, M3 schemas and migrations (`git diff develop...m3-quoting`, 326 files) | 0 | 0 | 1 (M-1, buyer identity reached the supplier on RFQ quotations), fixed in `694c171` | 5 (L-1..L-5), all fixed: L-1 idempotency key bound to the target `3a94bdb` + `4918381`, L-2 money bounds `dce28c9`, L-3 one-live-order index violation → 409 `fc7d2f9`, L-4 held inquiry via trade-access `3f1b559`, L-5 `cross-spawn` override `b8b72bf` | [`docs/reviews/M3/security.md`](reviews/M3/security.md) |
| 2 Dec 2026 | M4 | Orders and fulfilment: all 62 M4 operations (ORD, BDASH, BSHP, CARR, SINQ-08/13, SORD, SSHP, AORD, ASHP), CRON-04/05, `order-access/*` and UPL-05 for the five order purposes, `order-state/*` (locks, moves, idempotency), ORD-12 zip, UPL-09 `?w=` renditions, tracking links, the DB client pool and UTC pin, M4 schemas and migrations (`git diff develop...m4-fulfilment`, 348 files); QA permission matrix run (10/10) | 0 | 0 | 2 (M-1 ORD-12 zip has no size or count bound and uses the `read` rate class; M-2 ORD-12 zip reads private order documents without an audit row, also during "view as"), open | 6 (L-1 staff hold/release/force reasons in party notices while FF_NOTIFY_ORDER_EVENTS is on; L-2 reminders uncapped while FF_REMINDER_LIMITS is off (B-89); L-3 force status to `payment_cleared`/`completed` has no payment or dispute check (settle before M5); L-4 force status P2002 → 500; L-5 summed ORD-01 quantity / SINQ-08 price bounds → 500; L-6 session-level `SET` in the pool is not guaranteed through the pooler, no `connectionTimeoutMillis`), open | [`docs/reviews/M4/security.md`](reviews/M4/security.md) |

The M0 L-2 item (download disposition and image re-encoding) was built in M1 (`c42cd3a`).

## Open findings
| ID | Milestone | Severity | Summary | Tracking |
|---|---|---|---|---|
| M1 L-1 | M1 | low | Payout bank detail changes (SUP-04) need no re-authentication and notify no one. | B-58; settle before M5 payouts |
| M1 L-3 (+ M2 L-3) | M1 | low | Company membership grants read access to the company's private uploads. **Closed for** `ticket_attachment` (owner-only, M2) and for `rfq_attachment`, `quotation_attachment`, `inquiry_attachment` (ADR-009 item 3 view key on the company path, plus the purpose-bound attached-entity path through trade-access; M3 T3-18, 78cc1fb, tests/api/uploads-trade-access.api.test.ts R1–H1). **Closed for the five M4 order purposes** `order_document`, `shipment_document`, `delivery_photo`, `order_message_attachment` and `delivery_evidence` (ADR-009 item 3 amendment: view keys in `PURPOSE_RULES`, T4-08 47a7941; ADR-010 item 9: purpose-bound attached-entity path through `services/order-access/files.ts`, delivery evidence staff-only with no company path; M4 T4-10, tests/api/order-access.api.test.ts "UPL-05 order purposes", run 2 Dec 2026). **Open for** the purposes without a `view` key (dispute evidence, finance files, verification, certification, KB, CSV import). | each M5 purpose declares its view key when it ships |
| M1 L-4 | M1 | low | The invitation token is in the URL path. | `docs/KNOWN_ISSUES.md` |
| M1 L-5 | M1 | low | There is no per-company invitation cap. | before live email (B-45) |
| M1 L-6a | M1 | low | Public files stay CDN-cached for up to 1 hour after detach. | `docs/KNOWN_ISSUES.md` |
| M2 L-6 / L-7 | M2 | low | No cap on saved searches per buyer and no daily cap on inquiries per buyer or buyer–supplier pair (CRON-09 runs are bounded since `c8b1a7a`). M3 trade notices add more outbound mail per buyer action. | B-67 (founder) |

For the status of the M0 partial items (M-1, M-2, M-8), see the M0 report.

M3 informational notes (no finding): accept-time notices and SQT-03 keep the buyer anonymous on RFQ quotations after award too (CTO decision, T3-37; when a supplier learns the buyer of an order created from an RFQ is an M4 decision, KNOWN_ISSUES); an issued signed URL stays valid up to 5 minutes after access is revoked (ADR-009 item 5); RFQ descriptions and files may still carry buyer-typed contact details (D-09 rules check messages only); the rate-limit key is the left-most `X-Forwarded-For`, safe on Vercel only.

## Dependency scan results
| Date | Milestone | Tool | Result |
|---|---|---|---|
| 2 Dec 2026 | M4 | `pnpm audit` (review session) | No known vulnerabilities; no dependency changes in M4. |
| 1 Dec 2026 | M3 | `pnpm audit` (review session) | 1 critical in dev tooling: GHSA-ghv9-86vm-4v8m, `cross-spawn` < 7.1.0 (Windows only, via eslint). Fixed by the `cross-spawn: ^7.1.0` override in `pnpm-workspace.yaml` (`b8b72bf`); `pnpm audit` then reports no known vulnerabilities. |
| 30 Nov 2026 | M2 | `pnpm audit` (review session) | No known vulnerabilities; no dependency changes in M2. |
| 30 Nov 2026 | M1 | `pnpm audit` (review session) | No known vulnerabilities. New dependencies: `sharp@0.35.5`, `@vercel/blob@2.9.0` (also in `packages/db`). |
| 29 Nov 2026 | M0 | `pnpm audit --audit-level high` | exit 0 (M0 M-7) |

The `security` workflow (osv-scanner, `pnpm audit`, TruffleHog) runs on every PR to `develop`. Its results for the M1, M2 and M3 PRs are not recorded here yet.
