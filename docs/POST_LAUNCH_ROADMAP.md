# Post-launch roadmap

Owner: product-analyst / CTO. Written 18 Dec 2026. Prioritised work after the controlled soft launch on app.tenzen.shop. P2 = after launch (weeks), P3 = future (months). Items that need money, a new service, legal advice or a policy change are founder decisions first (CLAUDE.md; D-30 §4). Finding IDs refer to [FINAL_PRODUCTION_READINESS_AUDIT.md](FINAL_PRODUCTION_READINESS_AUDIT.md).

## 1. Prioritised list
| # | Item | P | Why | Depends on | Effort | Owner | Ref |
|---|---|---|---|---|---|---|---|
| R1 | Flag-independent "no receipt, no clearance" check on PAY-05 and the clearance queue (if not done before launch) | P2 | BR-PAY-08 must not depend on one flag | — | 3 h | backend | F-03 |
| R2 | Finance notice when a buyer uploads a payment receipt | P2 | Finance polls today | — | 1 h | backend | F-10 |
| R3 | Supplier "funds received" confirmation action | P2 | evidence for Model A from the payee, in the app | founder decision 1 | 4 h | backend, frontend | F-11 |
| R4 | Hide settlement creation in production under Model A (if not done before launch) | P2 | removes the double-payment trap | decision 1 | 3 h | backend | F-06 |
| R5 | Monitoring: Sentry (free Developer plan) or equivalent error tracking, an external uptime pinger, Vercel Observability alerts, a paging rule for SEV1 | P2 | GitHub schedules are late; nobody is paged today | founder (new service) | 2–4 h | devops | M-01…M-03, J-03 |
| R6 | E-mail: Resend bounce/complaint webhook (`providerMessageId` column, `RESEND_WEBHOOK_SECRET`), outbox purge after 30 days, `email: degraded` in `/api/health` | P2 | bounce handling, data minimisation | Resend live | 5 h | backend | E-03, E-06 |
| R7 | Per-company invitation cap (M1 L-5) | P2 | abuse control once invitations grow | — | 2 h | backend | E-05 |
| R8 | Security: CodeQL (while public) then Semgrep CE in `security.yml` after going private | P2 | SAST coverage | founder decision 15 | 1–2 h | security | G-07 |
| R9 | Security: staff invitation expiry 48 h (changes B-29) | P2 | shorter window for a leaked staff invite | founder decision 14 | 1 h | backend | AU-06 |
| R10 | Security: bank-change call-back built into the app (cool-down: settlements/receipts against an account changed < 72 h need a second confirmation) | P2 | today a process rule only | founder decision 13 | 4 h | backend | AU-04 |
| R11 | Security: CSP `default-src 'self'` plus `img-src`, `style-src`, `connect-src`, `font-src`, `frame-src`, `upgrade-insecure-requests` (Report-Only on staging first) | P2 | defence in depth (S-13) | — | 2 h | security, frontend | — |
| R12 | Security: staff trusted-device sign-in still needs TOTP (S-10) | P2 | "staff 2FA mandatory" | — | 1 h | backend | AU-05 |
| R13 | Virus scanning of uploads (ClamAV worker or a paid scanning API) | P2/P3 | residual risk of malicious PDFs or spreadsheets | founder (budget) | 4–8 h | backend | ST-03 |
| R14 | GitHub plan: Pro ($4/month, price unverified) with branch protection on `main` and `develop`; Actions budget; optional self-hosted runner for e2e once private; nightly full e2e instead of per merge | P2 | cost and guard rails once private | founder decision 11, PR #69 | 1–2 h | founder, devops | G-01, G-03 |
| R15 | OpenAPI `x-scope: in` for the 42 D-31 operations; rendered `/api/docs` | P3 | contract hygiene | — | 3 h | api-architect | A-02, A-06 |
| R16 | Analytics: PostHog (server-side events already wired, no-op without a key) — test project on staging first; production only after the Privacy/cookie text covers it | P3 | product insight | founder (new service), legal texts | 2 h | frontend | — |
| R17 | Marketing integrations: GA4, Meta Pixel / CAPI, product feeds. Rule (CLAUDE.md): only `MARKETING_MODE=test` on staging; `live` only with `APP_ENV=production` and the founder's go; feeds need absolute image URLs | P3 | acquisition after the invite-only phase | founder, cookie consent | 6–10 h | frontend, seo | D-11 |
| R18 | Payment gateway or licensed collection partner (**Model B**): Tenzen collects buyer funds and remits to suppliers | P3 | escrow-like buyer protection | **legal advice** (Bangladesh Bank export-proceeds rules, US money transmission, EU PSD2), a licensed partner, founder decision, a new ADR | weeks | founder, counsel, CTO | F-01 |
| R19 | Model B prerequisites in code: refund claw-back after `settled`, matching a bank line records the receipt and checks the amount, settlement reconciliation on | P3 | needed only with R18 | R18 | 8–12 h | backend | F-04, F-07 |
| R20 | Platform fee and invoicing (FF_PLATFORM_FEE) | P3 | revenue | founder (commercial) | 4 h | backend | F-12 |
| R21 | Turn on the conservative ✱ flags when ready: FF_PUBLIC_CERTIFICATE_DOWNLOAD (supplier agreement), FF_GUEST_RECENTLY_VIEWED (cookie text), FF_UNVERIFIED_SUPPLIER_LISTING, FF_FEATURED_SUPPLIERS_HUB, FF_COLLECTIONS, FF_PRODUCT_ORDER_COUNT (with volume) | P3 | richer marketplace | founder (D-32 amendment) | 0.5 h each | lead | F-02 |
| R22 | Search indexing on (`ROBOTS_NOINDEX=false`) at public launch, with approved legal texts and real content | P3 | organic traffic | founder decision 17, L-01 | 0 h | founder | L-05 |
| R23 | **Phase 2: move from app.tenzen.shop to tenzen.shop** and retire WordPress (content migration, 301 map, `APP_BASE_URL` change, one forced sign-out, rollback window) | P3 | one brand domain | founder decision, plan in [PRODUCTION_CUTOVER_AND_ROLLBACK.md](PRODUCTION_CUTOVER_AND_ROLLBACK.md) "Phase 2" | 3–5 days | founder, devops, seo | — |
| R24 | Pre-shipment inspection, L/C document checks, Incoterm-specific obligations | P3 | trade-ops depth | V2 scope | — | product | business-rules D18 |
| R25 | Repo hygiene: stale branches and worktrees, `delete_branch_on_merge` | P3 | clarity | — | 0.5 h | lead | G-09 |

## 2. Sequencing
1. **Weeks 1–2 after launch:** R1–R4 (if not already done), R5, R6, R7, R14.
2. **Weeks 3–6:** R8–R12 (security hardening), R13 decision, R15.
3. **When the invite-only phase ends:** R16, R17, R21, R22.
4. **Separate tracks with their own approvals:** R18–R20 (money: legal first), R23 (domain move).

## History
- 18 Dec 2026: written for the soft-launch mission.
