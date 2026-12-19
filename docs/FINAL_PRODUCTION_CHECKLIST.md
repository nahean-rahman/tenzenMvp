# Final production checklist (soft launch at app.tenzen.shop)

Owner: release-manager. Written 18 Dec 2026. Findings and evidence: [FINAL_PRODUCTION_READINESS_AUDIT.md](FINAL_PRODUCTION_READINESS_AUDIT.md) (IDs in the "Ref" column). Commands: [PRODUCTION_DEPLOYMENT_RUNBOOK.md](PRODUCTION_DEPLOYMENT_RUNBOOK.md). DNS: [PRODUCTION_CUTOVER_AND_ROLLBACK.md](PRODUCTION_CUTOVER_AND_ROLLBACK.md).

How to use it: tick a row only when its acceptance criterion was checked and the evidence (command output, run ID, screenshot, decision ID) is written next to it. Priorities: P0 = before production, P1 = before the soft launch unless the founder approves a mitigation, P2 = after launch. Status on 18 Dec 2026 is in brackets.

Scope reminder: WordPress stays on tenzen.shop, untouched. Tenzen goes live only on app.tenzen.shop. Payments are manual bank transfers outside Tenzen.

## 1. Engineering
| # | ✓ | Item | P | Owner | Depends on | Acceptance criteria | Ref |
|---|---|---|---|---|---|---|---|
| E1 | ☑ | Merge PR #70 (D-32 flags, D-33 invite-only, production env requirements, e-mail hardening, open-dispute guard) [**merged** 18 Dec 2026 as `af89332a`, green CI] | P0 | lead | founder decisions 1, 2 (flag list values may change before merge) | CI green; on develop `pnpm test:unit` and the `auth`, `email`, `finance-settlements` API tests pass | F-02, AU-02, E-01 |
| E2 | ☑ | Merge PR #71 (LEGAL_TEXT_APPROVED gate, footer claim removed) [merged in #71, `a8824e10`] | P1 | lead | — | CI green; staging `/legal/terms` shows the DRAFT banner | L-02, L-03 |
| E3 | ☑ | Merge PR #72 (gated production build, crons, MCP guard, prod-monitor, bootstrap-admin) [**merged** 18 Dec 2026 as `9d5ca576`, green CI] | P0 | lead | — | CI green; `vercel-build.test.ts`, `vercel-config.test.ts`, `guard-mcp.test.ts` pass on develop; `apps/web/vercel.json` still `main: false` | D-03, J-01, M-01, G-08 |
| E4 | ☑ | Merge PR #73 (S-04 bank re-auth, S-11, S-12, S-14; SUP-04 is API-only, so no UI change) [**merged** 18 Dec 2026 as `b4295233`, green CI] | P1 | lead | — | CI green; the S-04, S-11, S-12 API tests pass on develop | AU-04, AU-07 |
| E5 | ☑ | Merge PR #69 (Actions cost) [**merged** 18 Dec 2026 as `0adec1a6` by the lead, green CI; a founder look at the workflow change is advised (CODEOWNERS)] | P1 | founder (review), lead | — | next docs PR runs `docs-only`; next develop deploy still runs e2e | G-01, G-02 |
| E6 | ☑ | Mobile audit and fixes for all four apps at 375–430 px, WebKit (iOS Safari engine) and Chromium (Android Chrome engine) [merged in #78, #79 and #80; 596 phone tests pass; records in docs/MOBILE_AUDIT_*.md; physical-device spot-check left to the founder (MB-01)] | P0 | frontend, qa | — | `fix/mobile-*` PRs merged with green CI; `docs/MOBILE_AUDIT_*.md` lists every route; `e2e/mobile/*.mobile.spec.ts` asserts no horizontal overflow and no input font < 16 px | MB-01 |
| E7 | ☑ | Full staging e2e on the final develop SHA that will be released (done for `043c120f`: e2e-preview 50327967271 `VERIFY all: PASS`, lighthouse-staging 50327967174 pass; redo if develop moves before release) | P0 | lead | E1–E6 | `e2e-preview` `VERIFY all: PASS`, `wf-coverage --strict` green, `lighthouse-staging` pass; run IDs written in the release PR | A-04 |
| E8 | ☑ | Verify the app on a freshly migrated, **unseeded** DB (no templates, settings, categories) [verified 18 Dec 2026, audit D-05; staff-console pages behind TOTP not crawled] | P0 | qa | E1, E3 | sign-up + OTP (outbox in test), staff sign-in, a notification and the settings pages work on `node scripts/with-db.mjs` | D-05 |
| E9 | ☐ | Flag-independent "no receipt, no clearance" check on PAY-05 | P1 | backend | — | API test: PAY-05 on `received_at IS NULL` → 409 `no_receipt` with FF_PAYMENT_INSTALMENTS off | F-03 |
| E10 | ☑ | Under Model A, hide or refuse "Create settlement" (STL-02) in production [STL-02 → 409 `payment_model_a` while `SETTLEMENTS_ENABLED` is false, the production default] | P1 | backend | founder decision 1 | production admin shows no create-settlement action, or STL-02 → 409 in production | F-06 |
| E11 | ☐ | Rename "Trade Assurance" and fix its copy | P1 | frontend | founder decision 5 | page and links use the approved name; no "payment clearance is held" claim under Model A | F-09 |
| E12 | ☐ | Put the approved legal texts in place and bump `SUPPLIER_TERMS_POLICY_VERSION` [draft texts merged in #77; the founder fills the placeholders and approves them with counsel, then sets `LEGAL_TEXT_APPROVED=true` and bumps the version] | P0 | frontend | founder decision 3 | each `/legal/*` page shows the approved text; constant = approved version | L-01, L-07 |
| E13 | ☐ | Real contact details and logo (B-03) | P1 | frontend | founder decision 4 | contact page, footer and help card show the real details; logo SVG in `packages/ui` | L-04 |
| E14 | ☐ | Release PR `develop → main` titled `release: vYYYY.MM.DD`, including the `git.deploymentEnabled.main: true` change | P0 | lead (opens), founder (merges) | E1–E13, founder decision 10 | PR lists the released SHA, the run IDs of E7 and whether it contains a migration | I-03 |
| E15 | ☐ | Staging-cron flag lists completed (6 D-10 to `MUST_BE_ON`, 7 approved-off to `MUST_BE_OFF`) | P2 | devops | — | workflow lists all 99 flags | J-04 |
| E16 | ☐ | Outbox purge (> 30 days) and stale upload-intent purge in CRON-10 | P2 | backend | E1 | API test of the purge | E-03, ST-04 |
| E17 | ☐ | Staff trusted-device sign-in still needs TOTP (S-10) | P2 | backend | — | API test | AU-05 |
| E18 | ☐ | OpenAPI: `x-scope: in` on the 42 D-31 operations, bump `info.version` | P2 | api-architect | — | `x-scope: proposed` count = 42 = inventory | A-02 |

## 2. Owner (founder decisions and actions)
The 19 founder decisions collected on 18 Dec 2026. Each needs a written answer (a DECISIONS.md entry or a reply in the release PR). None of them is decided by engineering.

| # | ✓ | Decision or action | P | Owner | Depends on | Acceptance criteria | Ref |
|---|---|---|---|---|---|---|---|
| 1 | ☑ | **Payment model A vs B.** [founder chose **Model A**, 19 Dec 2026, D-34] Recommendation: Model A (buyer pays the supplier by bank transfer; Tenzen records and verifies; no settlements, reconciliation or complete-on-settlement in production). Model B only with legal advice and a licensed collection partner | P0 | founder | — | DECISIONS entry (B-110) | F-01 |
| 2 | ☑ | **Sign the D-32 production flag list** [signed 19 Dec 2026], including the ✱ flags kept off for now: FF_PUBLIC_CERTIFICATE_DOWNLOAD, FF_GUEST_RECENTLY_VIEWED, FF_UNVERIFIED_SUPPLIER_LISTING (and FF_FEATURED_SUPPLIERS_HUB, FF_BANK_RECONCILIATION, FF_COMPLETE_ON_SETTLEMENT, FF_PLATFORM_FEE, FF_PRODUCT_ORDER_COUNT) | P0 | founder | 1 | D-32 marked "signed" in DECISIONS; `PRODUCTION_FLAGS` matches | F-02 |
| 3 | ☐ | **Legal texts:** Terms, Privacy (with a cookie section), Cookie notice, Supplier and Buyer terms, Refund, Shipping, Dispute resolution, Prohibited items, verification-criteria wording. No real sign-up before Terms and Privacy are approved | P0 | founder (counsel) | 1, 13 | texts delivered; then `LEGAL_TEXT_APPROVED=true` in Production | L-01 |
| 4 | ☐ | **B-03:** logo SVGs (light, dark), official contact e-mail, phone, address; the company-registration wording (D-18) | P1 | founder | — | assets and wording delivered | L-03, L-04 |
| 5 | ☐ | **Rename "Trade Assurance"** (Alibaba.com programme name) and approve the new copy | P1 | founder | 1 | name and copy approved | F-09 |
| 6 | ☐ | **E-mail:** Resend plan (Free, 100/day cap, or Pro $20/month billed outside the Vercel cap) and the sending subdomain `notify.tenzen.shop` DNS records | P0 | founder | 9 | Resend shows `notify.tenzen.shop` verified | E-04 |
| 7 | ☐ | **Production infrastructure:** create Neon `tenzen-prod` (iad1, 7-day history) and Blob `tenzen-prod-files` (private, iad1), both Production only; set the Production env vars. Spend within the $50 cap (estimated Vercel bill $37–60/month) | P0 | founder | 1, 6 | resources exist and are connected to Production only; runbook §3 table all set | D-01, ST-01, I-05 |
| 8 | ☐ | **Vercel Standard Protection** (custom domains public, previews protected) | P0 | founder | — | anonymous `curl -I https://app.tenzen.shop/` → 200; a preview URL still needs Vercel login | I-02 |
| 9 | ☐ | **DNS `app` CNAME on Cloudflare** (DNS only, the value Vercel shows; normally `cname.vercel-dns.com`) | P0 | founder | 8 | `dig +short app.tenzen.shop CNAME` shows the Vercel target; Vercel shows the domain Valid | cutover doc §1 |
| 10 | ☐ | **Approve the release gate** (`PRODUCTION_RELEASE_APPROVED`, migrations in the gated build) **and `main` as the production branch** (`git.deploymentEnabled.main: true`, Ignored Build Step adjusted) | P0 | founder | E3 | DECISIONS entry; release PR merged by the founder | I-03 |
| 11 | ☐ | **Repository private, GitHub plan, Actions budget.** Private before real data; recommended GitHub Pro ($4/month, price unverified) for branch protection; Actions budget alert | P0 (private) / P1 (plan) | founder | E5 | repo `private`; budget set; `main` protected (if Pro) | G-03, G-04 |
| 12 | ☐ | **Allowlist** of invited suppliers and buyers (`SIGNUP_ALLOWLIST`: exact e-mails and/or `@company-domain`, never a free-mail domain), and whether suppliers may self-register | P0 | founder | E1 | list delivered; set in Production | AU-02 |
| 13 | ☐ | **Bank-change 72 h call-back rule** (S-04): Finance does not record a payout to, or confirm, an account changed less than 72 h ago without a call-back to the Owner's verified phone | P1 | founder | E4 | rule adopted (operations guide §8) | AU-04 |
| 14 | ☐ | **Staff invitation expiry 48 h** (S-06, changes B-29) | P2 | founder | — | decision recorded | AU-06 |
| 15 | ☐ | **Enable CodeQL now** while the repo is public (free), triage one run | P2 | founder | — | one run triaged | G-07 |
| 16 | ☐ | **Accept no virus scanning** for the soft launch (strict type allowlist, magic bytes, re-encoding, attachment-only downloads) | P2 | founder | — | decision recorded | ST-03 |
| 17 | ☐ | **Search indexing:** recommend `ROBOTS_NOINDEX=true` during the invite-only phase | P1 | founder | — | value set in Production | L-05 |
| 18 | ☐ | **Rotate the staging secrets** on the day the repo goes private | P1 | founder | 11 | `scripts/ops/staging-secrets.sh` run; develop redeployed; e2e green | G-06 |
| 19 | ☐ | **PR-branch previews** keep migrating and seeding the shared staging DB, or only `develop` and `m<N>-*` do (pr68 F2) | P1 | founder | — | decision recorded; script changed if chosen | A-03 |
| O20 | ☐ | Update CLAUDE.md ("Production: nothing connected") once production exists (CODEOWNERS) | P1 | founder | 7 | CLAUDE.md lists the production resources | I-06 |
| O21 | ☐ | Store `BANK_DETAILS_ENCRYPTION_KEY` (production) offline in the password manager | P0 | founder | 7 | stored; never in chat or git | I-05 |
| O22 | ☐ | Vercel Spend Management: notify at 75% of $50, **no auto-pause** | P1 | founder | — | notification set | M-04 |

## 3. External provider
| # | ✓ | Item | P | Owner | Depends on | Acceptance criteria | Ref |
|---|---|---|---|---|---|---|---|
| X1 | ☐ | Neon: create `tenzen-prod` through the Vercel Marketplace, region **iad1**, Launch plan, history retention 7 days, scale-to-zero on; connect to **Production only** | P0 | founder | 7 | Vercel → Storage shows the resource on Production only; `vercel env ls production` lists `DATABASE_URL` and `DATABASE_URL_UNPOOLED` | D-01 |
| X2 | ☐ | Vercel Blob: create private `tenzen-prod-files`, iad1, connected to **Production only** | P0 | founder | 7 | `BLOB_READ_WRITE_TOKEN` exists for Production only | ST-01 |
| X3 | ☐ | Resend: add domain `notify.tenzen.shop` (us-east-1), copy its DKIM TXT (`resend._domainkey.notify`), MX and SPF TXT (`send.notify`) into Cloudflare; verify; create a sending-only production API key restricted to that domain | P0 | founder | 6 | Resend status "Verified"; key stored only in Vercel Production | E-04 |
| X4 | ☐ | Test real delivery on staging once: set `EMAIL_SANDBOX_REDIRECT=<founder inbox>` on Preview, sign up a test account, receive the OTP; then remove the variable | P0 | founder | X3 | OTP received; variable removed afterwards | E-04 |
| X5 | ☐ | Cloudflare: add the `app` CNAME (DNS only), and the `_vercel` TXT if Vercel asks for it | P0 | founder | 8, 9 | cutover doc §1.6 checks pass | — |
| X6 | ☐ | Vercel: add `app.tenzen.shop` to project `tenzen-mvp` (Production), wait for "Valid Configuration" and the certificate | P0 | founder | X5 | `curl -sI https://app.tenzen.shop/` shows a valid certificate | — |
| X7 | ☐ | GitHub: repository variable `PRODUCTION_URL=https://app.tenzen.shop` (turns on `prod-monitor.yml`) | P1 | founder | E3, X6 | `gh workflow run prod-monitor.yml` passes | M-01 |
| X8 | ☐ | Vercel Observability: alert rules for error rate and function duration to the founder's e-mail (if available on the plan) | P1 | founder | — | a rule exists | M-02 |

## 4. Operations
| # | ✓ | Item | P | Owner | Depends on | Acceptance criteria | Ref |
|---|---|---|---|---|---|---|---|
| P1 | ☐ | Logical dump (`pg_dump`) before every release that contains a migration; practise one Neon instant restore on staging | P1 | founder, devops | X1 | dump file stored; restore drill done | D-06, D-07 |
| P2 | ☐ | Bootstrap the first Super Admin (`pnpm --filter @tenzen/db db:bootstrap:admin`), reset password at `/auth/forgot`, enrol TOTP at `/admin/sign-in` | P0 | founder | first production build | Super Admin signs in with TOTP; `/admin/audit` shows the `staff.roles_changed` bootstrap row | D-04 |
| P3 | ☐ | Invite staff: at least two Finance users (for the $50,000 second approval), Verification, Moderator, Operations, Disputes, Support | P0 | Super Admin | P2, e-mail live | each staff member enrolled TOTP | ops guide §1 |
| P4 | ☐ | Reference data: categories (`/admin/categories`), USD-BDT rate (`/admin/settings/currency`), help articles (`/support/kb/new`), other settings as the founder decides | P0 | staff | P3 | a BDT quotation can be accepted; `/help` shows the launch articles | F-08, L-06 |
| P5 | ☐ | Smoke tests across the four apps (runbook §12) | P0 | lead, founder | P2–P4 | every row of runbook §12 passes | — |
| P6 | ☐ | Check the first runs of each cron (Vercel → Observability → Cron Jobs) | P0 | founder | first production build | 10 jobs listed; first runs 200; `clearance-eligibility` not listed | J-01 |
| P7 | ☐ | Set `PRODUCTION_RELEASE_APPROVED=false` again after the release | P0 | founder | P5 | the next `main` build refuses with "production deployments are founder-only" | I-03 |
| P8 | ☐ | Send invitations to the allowlisted suppliers and buyers (ops guide §2) | P0 | founder, Support | P5, decision 12 | first invited supplier and buyer signed up and verified | AU-02 |
| P9 | ☐ | Daily launch-day review (ops guide §15) for the first 14 days | P1 | Ops lead | P8 | review notes kept | — |
| P10 | ☐ | Incident response contacts and the rollback owner named (ops guide §16; cutover doc) | P0 | founder | — | names written in the ops guide copy kept by the team | — |

## 5. Final gate
**Production deploys ONLY after the founder replies "deploy now".**

Before that reply is requested, all of these must be true and written down with evidence:
1. Every P0 row in sections 1–4 is ticked, except the rows that by nature happen during the deploy itself (E14 merge, P2–P8).
2. Founder decisions 1, 2, 3, 6, 7, 8, 9, 10, 11 and 12 are answered in writing.
3. E7 shows a green full staging run on the exact SHA being released.
4. The lead has posted a release summary: the SHA, the run IDs, the exact `app` CNAME value shown by Vercel, the D-32 flag list as signed, and the rollback steps (runbook §14, cutover doc §1.8).

Until the founder replies "deploy now": no production deploy or promotion, no change to `git.deploymentEnabled.main`, no `PRODUCTION_RELEASE_APPROVED=true`, and no DNS change. Agents never do these steps; the founder does (CLAUDE.md hard limits; `scripts/hooks/guard-bash.mjs` and `guard-mcp.mjs`).

| ✓ | Gate | Evidence |
|---|---|---|
| ☐ | Founder replied "deploy now" | date, channel and the SHA approved |
