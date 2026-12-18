# Production deployment runbook (app.tenzen.shop)

Owner: devops-engineer / release-manager. Written 18 Dec 2026 against `develop` @ `0adec1a6`, which contains PRs #70, #72, #73 and #69 (merged 18 Dec 2026), plus PR #71 (legal draft gate, still open when written), whose mechanisms this runbook uses. **Do not start until PR #71 is merged too** (`gh pr view 71 --json state`). Every command and name below was checked against the code on those branches; secret values never appear here.

**Who runs it:** the founder. Agents are blocked from production steps by `scripts/hooks/guard-bash.mjs` (no `vercel --prod`, promote, domains, DNS, `env add`/`rm`, production env pulls, pushes to `main`) and `scripts/hooks/guard-mcp.mjs` (read-only MCP; widened to the claude.ai connector tools by #72). That is intended.

**Final gate:** production deploys only after the founder replies "deploy now" ([FINAL_PRODUCTION_CHECKLIST.md](FINAL_PRODUCTION_CHECKLIST.md) §5).

Related: DNS and domain steps are in [PRODUCTION_CUTOVER_AND_ROLLBACK.md](PRODUCTION_CUTOVER_AND_ROLLBACK.md) §1. Findings: [FINAL_PRODUCTION_READINESS_AUDIT.md](FINAL_PRODUCTION_READINESS_AUDIT.md).

## 0. Architecture at a glance
```
Cloudflare DNS (zone tenzen.shop; root, www, MX and the existing SPF unchanged)
  tenzen.shop, www, *.tenzen.shop ──A──> WordPress host (untouched)
  app.tenzen.shop ──CNAME, DNS only──> Vercel
  notify.tenzen.shop (DKIM, send.notify MX + SPF) ──> Resend

Vercel project tenzen-mvp
  Production = branch main, PRODUCTION_RELEASE_APPROVED gate, Standard Protection (custom domain public)
    Next.js app + /api/v1 + /api/auth + /api/cron/* (Vercel Cron, Bearer CRON_SECRET), functions in iad1
      ├─ Neon tenzen-prod (iad1): pooled DATABASE_URL at runtime, DATABASE_URL_UNPOOLED for migrations
      ├─ Blob tenzen-prod-files (private, iad1)
      └─ Resend API (sending-only key, From @notify.tenzen.shop)
  Preview = staging (develop + PR branches) → Neon tenzen-staging + Blob tenzen-staging-files (unchanged)
  Development → Neon tenzen-dev + Blob tenzen-dev-files (unchanged)
```
Every production resource is connected to the **Production environment only**; no staging or development resource is ever connected to Production (CLAUDE.md).

## 1. Prerequisites
- PRs #70, #72, #73, #69 merged (done 18 Dec 2026) and #71 merged; the mobile PRs merged; a full staging e2e run green on the SHA to release (checklist E7).
- Founder decisions 1, 2, 3, 6, 7, 8, 9, 10, 11, 12 answered.
- Vercel CLI logged in as the founder (`vercel whoami`), `gh` logged in, a password manager open for new secrets.

## 2. Vercel project settings
1. **Deployment Protection → Standard Protection.** Vercel → project `tenzen-mvp` → Settings → Deployment Protection → Vercel Authentication → select **Standard Protection** (protects preview and generated `*.vercel.app` URLs; custom production domains are public). Today it is "All Deployments" (`ssoProtection.deploymentType: "all"`, read 18 Dec 2026), which would put app.tenzen.shop behind a Vercel login. Previews, including staging, stay protected, so CI keeps using `VERCEL_AUTOMATION_BYPASS_SECRET`.
2. **Ignored Build Step.** Settings → Git → Ignored Build Step. `docs/DEPLOYMENT_GUIDE.md` records a rule that skips `VERCEL_GIT_COMMIT_REF=main` and `VERCEL_ENV=production` (tested 29 Nov 2026). It was not visible in the API response read on 18 Dec 2026, so **check it**. At release, change it so that `main` builds; keep skipping nothing else that was skipped before. Note the old value in the release PR so it can be restored.
3. **Function region.** Settings → Functions → region **iad1** (Washington, D.C.), the same region as `tenzen-staging` and the planned `tenzen-prod`. `apps/web/vercel.json` sets no region, so the project default applies; confirm it shows iad1.
4. **Production branch** is `main` (Settings → Git → Production Branch). `apps/web/vercel.json` has `git.deploymentEnabled.main: false` until the release PR flips it (step §7).

## 3. Production environment variables
Set each one in Vercel for **Production only** (`vercel env add NAME production`, or Settings → Environment Variables with only "Production" ticked). Generate secrets with a password manager or `openssl rand -base64 48 | tr -d '/+=' | cut -c1-48` (alphanumeric, header-safe), paste them only into the Vercel prompt, never into chat or a file in the repo. Every secret must be a **new value never used on staging or in GitHub**.

| Variable | Required? | Production value | Checked by |
|---|---|---|---|
| `APP_ENV` | required | `production` | `env.ts`: accepted only when `VERCEL_ENV=production`; `vercel-build.sh` refuses otherwise |
| `APP_BASE_URL` | required | `https://app.tenzen.shop` (origin only, no path, no trailing slash) | `env.ts` requires https in production; it is the Better Auth `baseURL`, the first trusted origin and the base of e-mail links and canonical URLs |
| `DATABASE_URL` | required (provider) | Neon `tenzen-prod` **pooled** URL (`-pooler` host); created by the Neon integration | runtime; `statement_timeout=5000` on pooled connections |
| `DATABASE_URL_UNPOOLED` | required (provider) | Neon `tenzen-prod` **direct** URL; created by the Neon integration | `vercel-build.sh` refuses without it; `prisma migrate deploy` uses it (advisory locks do not work through PgBouncer) |
| other Neon names (`PG*`, `POSTGRES_*`, `NEON_PROJECT_ID`) | provider-specific | created by the integration | not read by the app |
| `BLOB_READ_WRITE_TOKEN` | required (provider) | token of `tenzen-prod-files`; created by the store connection | `env.ts` (#70) requires it in production |
| `AUTH_SECRET` | required | new random, ≥ 32 characters, ≠ the bank key | `env.ts`; **never rotate casually**: it also encrypts stored staff TOTP secrets |
| `BANK_DETAILS_ENCRYPTION_KEY` | required | new random, ≥ 32 characters, ≠ `AUTH_SECRET`; **store offline** | `env.ts`; losing it makes supplier bank details unreadable |
| `CRON_SECRET` | required | new random, alphanumeric, ≥ 32 characters | `env.ts` (#70) refuses < 32; Vercel Cron sends it as `Authorization: Bearer`; a change needs a redeploy |
| `EMAIL_PROVIDER_API_KEY` | required (provider) | Resend production key, **sending access only**, restricted to `notify.tenzen.shop` | `env.ts` (#70) requires it; production never falls back to the outbox |
| `EMAIL_FROM` | required | `Tenzen.shop <no-reply@notify.tenzen.shop>` | `env.ts` (#70) requires it (the code fallback `no-reply@tenzen.shop` is not a verified domain) |
| `SIGNUP_MODE` | optional (D-33) | `allowlist` (unset also means `allowlist` in production) | `env.ts` (#70); `closed` stops all self-registration |
| `SIGNUP_ALLOWLIST` | required in practice (D-33) | comma-separated invited e-mails and/or `@company-domain` entries; never a free-mail domain | `server/signup-gate.ts` (#70); empty = nobody can self-register |
| `ROBOTS_NOINDEX` | optional, **set it** | `true` during the invite-only soft launch (decision 17); `false` at public launch | production defaults to indexable when unset |
| `MARKETING_MODE` | optional | `off` | `live` is possible only with `APP_ENV=production`; analytics stay off at the soft launch |
| `LEGAL_TEXT_APPROVED` | optional (#71) | `false` until the founder approves the legal texts, then `true` | default false; false keeps the DRAFT banner, `noindex` and no sitemap entry for `/legal/*` |
| `PRODUCTION_RELEASE_APPROVED` | required **at release only** (#72) | `false` normally; `true` only while a release is being built | `vercel-build.sh`: any value other than `true` refuses the production build |
| `EMAIL_SANDBOX_REDIRECT` | **must NOT be set** | — | `env.ts` (#70) throws in production |
| `TEST_SUPPORT_SECRET` | **must NOT be set** | — | `env.ts` throws; `vercel-build.sh` refuses |
| `SEED_USER_PASSWORD` | **must NOT be set** | — | the seed refuses production anyway (`packages/db/seed/index.ts:50`) |
| `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET` | do not set | — | not read (`baseURL` and `secret` are passed explicitly) |
| `SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST` | optional, not set | — | deferred (D-30) |

Check the names (never values):
```sh
vercel env ls production
```
Expected: the names above that are "required" or "set it", none of the "must NOT be set" names, and no Preview/Development-only names.

## 4. Neon production database
1. Vercel → Storage → Create → Neon (Marketplace) → name `tenzen-prod`, region **iad1 (AWS us-east-1)**, plan **Launch**, scale-to-zero on. Connect it to **Production only** (untick Preview and Development).
2. Neon console (`vercel integration open neon tenzen-prod`) → Settings → **History retention 7 days** (Launch maximum; about $0.20 per GB-month of history).
3. Check that both `DATABASE_URL` (pooled, host contains `-pooler`) and `DATABASE_URL_UNPOOLED` (direct) exist in Production (`vercel env ls production`).
4. Runtime uses the pooled URL (`@prisma/adapter-pg` over `pg.Pool`, `packages/db/src/index.ts`); migrations and the bootstrap script use the direct URL (`packages/db/prisma.config.ts`, `bootstrap-admin.ts`).
5. Do not copy any staging data. Production starts empty; the migrations create the schema and a 5 s role `statement_timeout` (migration `20261205000000_m6_role_statement_timeout`).

**Backups and restore (PITR).** Neon instant restore covers the history window (7 days). Procedure: Neon console → project `tenzen-prod` → Backup & Restore → branch `main` → choose a timestamp before the incident → Restore. Neon keeps the pre-restore state as a backup branch. The connection string does not change, so no redeploy is needed. Verify with `curl -s https://app.tenzen.shop/api/health` and one read in the admin console. Practise this once on staging before launch (checklist P1).

## 5. Blob production store
Vercel → Storage → Create → Blob → name `tenzen-prod-files`, **private**, region iad1 → connect to **Production only**, keeping the default variable name `BLOB_READ_WRITE_TOKEN` (the code reads exactly that, `apps/web/src/server/storage/index.ts`). Do not copy staging files (they are fictional seed files).

## 6. Resend (e-mail)
1. Resend → Domains → Add `notify.tenzen.shop`, region us-east-1. Copy **exactly** the records Resend shows into Cloudflare (DNS only):
   - `resend._domainkey.notify` TXT (DKIM key from Resend)
   - `send.notify` MX 10 `feedback-smtp.us-east-1.amazonses.com`
   - `send.notify` TXT `v=spf1 include:amazonses.com ~all`
   - optional `_dmarc.notify` TXT `v=DMARC1; p=none; rua=mailto:<founder DMARC inbox>`
   Nothing changes on the root, `www`, the root MX (Cloudflare Email Routing) or the root SPF record. The new SPF sits on a different name (`send.notify.tenzen.shop`), so no name ever has two SPF records.
2. Wait for "Verified" in Resend.
3. API Keys → create a key with **Sending access**, domain `notify.tenzen.shop`. Put it only into Vercel Production as `EMAIL_PROVIDER_API_KEY`.
4. Plan: Free allows 3,000/month **and 100/day**; above about 70/day on three days in a row, move to Pro ($20/month, billed outside the Vercel cap; founder decision 6).
5. One real test on staging before launch: add `EMAIL_SANDBOX_REDIRECT=<founder inbox>` to **Preview**, redeploy develop, sign up a test address on staging, receive the OTP, then remove the variable and redeploy.

## 7. Production flags (D-32) and invite list (D-33)
- **Flags.** In production a flag is on only when it is in `PRODUCTION_FLAGS` (`packages/shared/src/feature-flags.ts`, PR #70): 77 flags for Model A (7 of 9 D-10, 70 of 77 approved). Off in production: FF_COLLECTIONS, FF_FEATURED_SUPPLIERS_HUB, FF_BANK_RECONCILIATION, FF_COMPLETE_ON_SETTLEMENT, FF_PLATFORM_FEE, FF_PRODUCT_ORDER_COUNT and, until the founder confirms, FF_PUBLIC_CERTIFICATE_DOWNLOAD, FF_GUEST_RECENTLY_VIEWED, FF_UNVERIFIED_SUPPLIER_LISTING. The 13 approved-off flags (FF_AUTO_CLEAR, FF_ANNOUNCEMENTS, FF_ASSET_LIBRARY, FF_BANK_CERT_REQUIRED, FF_DISPUTE_MEDIATION, FF_EDITABLE_ORDER_RULES, FF_EDITABLE_PLATFORM_SETTINGS, FF_HOME_TESTIMONIALS, FF_INVOICE_PDF, FF_SAVED_LISTS, FF_SOURCING_INSIGHTS, FF_TICKET_AUTO_ROUTING, FF_TRUST_SCORE) can never be on in production: `resolveFlags` ignores an override row that would turn one on there. Any `feature_flags` row may still turn a flag **off** (kill switch, a reviewed SQL change on the production DB, founder-approved).
- **Changing the list** is a code change (PR into `develop`, then a release), recorded in DECISIONS D-32.
- **Invite list.** `SIGNUP_MODE=allowlist` and `SIGNUP_ALLOWLIST=<entries>` in Production (§3). Adding an invitee = edit the variable and redeploy (an env change needs a new deployment: Vercel → Deployments → the current production deployment → Redeploy, or the next release). Company invitations (TEAM-09) and staff invitations are unaffected.
- **Legal gate.** `LEGAL_TEXT_APPROVED=false` until the approved texts are merged; then set `true` and redeploy.

## 8. Release: build, migrate, deploy
Order matters. Nothing here runs before the founder replies "deploy now".
1. Founder sets `PRODUCTION_RELEASE_APPROVED=false` in Production (the safe default) and every other variable from §3.
2. Lead opens the release PR `develop → main` (`release: vYYYY.MM.DD`) that also changes `apps/web/vercel.json` `git.deploymentEnabled.main` from `false` to `true` (via a small PR into `develop` first, so the release PR carries it). The PR body lists the SHA, the green staging run IDs (checklist E7) and whether it contains a migration.
3. If the release contains a migration and production already has data: take a logical dump first (§9).
4. Founder adjusts the Ignored Build Step (§2.2), then sets `PRODUCTION_RELEASE_APPROVED=true` in Production.
5. Founder merges the release PR into `main`. Vercel builds `main` for Production. `scripts/vercel-build.sh` checks: `PRODUCTION_RELEASE_APPROVED=true`, `APP_ENV=production`, `VERCEL_GIT_COMMIT_REF=main`, `APP_BASE_URL` https, `TEST_SUPPORT_SECRET` unset, `DATABASE_URL_UNPOOLED` present. Then it runs only:
   ```sh
   pnpm --filter @tenzen/db db:generate
   pnpm --filter @tenzen/db db:migrate:deploy   # prisma migrate deploy on DATABASE_URL_UNPOOLED
   pnpm --filter @tenzen/web build
   ```
   Never the seed, never the renditions backfill.
6. Watch the build log: Vercel → Deployments → the `main` deployment → Build Logs. Expect `32 migrations found` (or the current count) and `All migrations have been successfully applied` on the first release, then `No pending migrations to apply.` on later ones.
7. Founder sets `PRODUCTION_RELEASE_APPROVED=false` again right after the deployment is Ready. Every later `main` build then fails closed until the next approved release. Instant Rollback (§13) does not rebuild, so it keeps working.
8. Tag the release: `git tag vYYYY.MM.DD <sha> && git push origin vYYYY.MM.DD` (founder), and create a GitHub Release with notes from CHANGELOG.

## 9. Migrations policy
- Migrations are forward-only and run inside the gated build (§8.5). A migration commits even if the Next.js build later fails, so the database can be ahead of the live code.
- Therefore: **expand/contract only.** A release may add tables, columns (nullable or with a default) and indexes. Removing or renaming a column happens one release after the code stops using it.
- Before every release that contains a migration: a logical dump. With the direct URL in the founder's shell (copied from the Neon console, never pasted into chat or a file in the repo):
  ```sh
  read -rs PGURL && export PGURL          # paste the tenzen-prod direct URL, press Enter
  pg_dump --format=custom --no-owner --file="tenzen-prod-$(date -u +%Y%m%dT%H%MZ).dump" "$PGURL"
  unset PGURL
  ```
  Keep the dump outside the repo (password manager attachment or an encrypted disk). Neon's 7-day history is the second line of defence.
- A broken migration is never edited after it ran: write a new fix migration (roll forward).

## 10. First Super Admin (bootstrap)
Run once, after the first production build applied the migrations (PR #72, `packages/db/scripts/bootstrap-admin.ts`). It creates one user with the `super_admin` role and a `staff.roles_changed` audit row, sets no password, and refuses if any staff user exists or if a non-staff account uses the address. Re-running it after success changes nothing.
```sh
cd ~/tenzenMvp            # a checkout of the released SHA, dependencies installed
read -rs DATABASE_URL_UNPOOLED && export DATABASE_URL_UNPOOLED   # tenzen-prod direct URL from the Neon console
BOOTSTRAP_ADMIN_EMAIL='<dedicated staff address>' BOOTSTRAP_ADMIN_NAME='<full name>' \
  pnpm --filter @tenzen/db db:bootstrap:admin
unset DATABASE_URL_UNPOOLED
```
Then: open `https://app.tenzen.shop/auth/forgot`, request a reset for that address, set a password from the e-mail, sign in at `https://app.tenzen.shop/admin/sign-in` and enrol TOTP (mandatory for staff). Keep the backup codes offline. Use a dedicated staff address, not the founder's buyer or supplier address.

Then, in the admin console: invite the other staff (`/admin/users`), create categories (`/admin/categories`), set the USD-BDT rate (`/admin/settings/currency`), and let Support publish help articles (`/support/kb/new`). Details: [SOFT_LAUNCH_OPERATIONS_GUIDE.md](SOFT_LAUNCH_OPERATIONS_GUIDE.md) §1.

## 11. Crons
`apps/web/vercel.json` (PR #72) declares 10 Vercel Cron jobs; Vercel runs them only on Production and sends `Authorization: Bearer $CRON_SECRET`.

| Job | Route | Schedule (UTC) |
|---|---|---|
| CRON-04 auto-cancel (5 days unaccepted) | `/api/cron/orders-auto-cancel` | `5 * * * *` |
| CRON-05 auto-confirm (7 days after delivery) | `/api/cron/orders-auto-confirm` | `6 * * * *` |
| CRON-02 quotation expiry | `/api/cron/quotations-expire` | `7 * * * *` |
| CRON-03 RFQ expiry | `/api/cron/rfqs-expire` | `8 * * * *` |
| CRON-07 ticket SLA | `/api/cron/ticket-sla` | `9 * * * *` |
| CRON-01 document expiry | `/api/cron/documents-expiry` | `15 3 * * *` |
| CRON-08 dispute auto-close | `/api/cron/disputes-auto-close` | `16 3 * * *` |
| CRON-10 rate-limit purge | `/api/cron/rate-limits-purge` | `17 3 * * *` |
| CRON-11 supplier metrics (FF_SUPPLIER_METRICS) | `/api/cron/supplier-metrics` | `18 3 * * *` |
| CRON-09 saved-search alerts (FF_SAVED_SEARCHES) | `/api/cron/saved-search-alerts` | `0 6 * * *` |

- **CRON-06 `/api/cron/clearance-eligibility` is never scheduled.** FF_AUTO_CLEAR is approved-off (B-14, D-31): clearance is always a human Finance action.
- The hourly jobs share minutes :05–:09 so Neon wakes once an hour.
- All jobs are idempotent (row locks with `FOR UPDATE SKIP LOCKED`); a skipped or doubled run is harmless and the next run catches up.
- Check: Vercel → project → Observability (or Settings → Cron Jobs) → 10 jobs, each with recent `200` runs. CRON-04/05/07/08 also alert Super Admins on failure.
- Manual run (founder, for a check): `curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://app.tenzen.shop/api/cron/rate-limits-purge` with `CRON_SECRET` read into the shell with `read -rs`.

## 12. Smoke tests (all four apps)
Run right after the first production deployment, in a private browser window and from a terminal. Record the result next to each row.

| # | Check | How | Expected |
|---|---|---|---|
| 1 | Health | `curl -s https://app.tenzen.shop/api/health` | `{"status":"ok","db":"ok","version":"<7-char SHA of the release>",…}`, HTTP 200 |
| 2 | Public, not behind Vercel login | `curl -sI https://app.tenzen.shop/` | `HTTP/2 200`, no redirect to `vercel.com/login` |
| 3 | TLS and HSTS | same response | valid certificate for app.tenzen.shop; `strict-transport-security: max-age=63072000; includeSubDomains` |
| 4 | Noindex during the soft launch | `curl -sI https://app.tenzen.shop/ \| grep -i x-robots-tag`; `curl -s https://app.tenzen.shop/robots.txt` | `noindex` header; `Disallow: /` (while `ROBOTS_NOINDEX=true`) |
| 5 | Flags = D-32 | `curl -s https://app.tenzen.shop/api/v1/config \| jq '.features \| {FF_AUTH_POLICY, FF_PAYMENT_INSTALMENTS, FF_BANK_CHANGE_ALERTS, FF_AUTO_CLEAR, FF_COMPLETE_ON_SETTLEMENT, FF_BANK_RECONCILIATION}'` | first three `true`, last three `false` |
| 6 | Legal gate | open `https://app.tenzen.shop/legal/terms` | DRAFT banner while `LEGAL_TEXT_APPROVED=false`; no draft legal page in `https://app.tenzen.shop/sitemap.xml` |
| 7 | Cookies stay on app. | sign in, then DevTools → Application → Cookies | `__Secure-better-auth.session_token` for host `app.tenzen.shop`, HttpOnly, Secure, SameSite=Lax, **no Domain attribute** |
| 8 | Invite-only | sign up at `https://app.tenzen.shop/auth/sign-up` with an address **not** on the allowlist | refused: "Tenzen is open by invitation…" (403 `SIGNUP_INVITE_ONLY`) |
| 9 | Marketplace + Buyer | sign up an **allowlisted** test buyer, receive the OTP e-mail from `no-reply@notify.tenzen.shop`, verify, open `https://app.tenzen.shop/buyer` | OTP arrives within a minute; dashboard renders |
| 10 | Password reset | `https://app.tenzen.shop/auth/forgot` for the test buyer | reset e-mail arrives; link opens on app.tenzen.shop |
| 11 | Supplier Portal | allowlisted test supplier: `https://app.tenzen.shop/auth/sign-up?type=supplier` → `/onboarding/supplier` → `https://app.tenzen.shop/supplier` | onboarding steps save; dashboard renders; an image upload works (Blob) |
| 12 | Admin Console | `https://app.tenzen.shop/admin/sign-in` as the Super Admin with TOTP → `/admin`, `/admin/finance`, `/admin/verification`, `/admin/audit` | pages render; the bootstrap and smoke actions appear in the audit log |
| 13 | Support Console | a Support staff member at `https://app.tenzen.shop/support/sign-in` → `/support`, `/support/tickets`, `/support/kb` | pages render; a KB article can be published |
| 14 | Test harness absent | `curl -s -o /dev/null -w '%{http_code}\n' https://app.tenzen.shop/api/test-support/outbox` and `https://app.tenzen.shop/__styleguide` | `404` for both |
| 15 | Cron | Vercel Cron Jobs view after the next :05–:09 | 200 on each hourly job |
| 16 | Monitor | `gh workflow run prod-monitor.yml` after setting `vars.PRODUCTION_URL` | job passes ("Production is healthy") |
| 17 | Preview still protected | `curl -sI https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app/` | 401 or a redirect to Vercel login |
| 18 | WordPress untouched | `curl -sI https://tenzen.shop/` and `https://www.tenzen.shop/` | same response as before the change (WordPress) |

Remove or deactivate the smoke-test buyer and supplier afterwards (Admin → Users), or keep them clearly named as internal test accounts.

## 13. Monitoring
- **`prod-monitor.yml`** (PR #72): hourly at :23 and on demand; calls `${{ vars.PRODUCTION_URL }}/api/health` with 3 attempts and fails the job when production or its DB check is down, so GitHub e-mails the owner. Inert until the repository variable `PRODUCTION_URL=https://app.tenzen.shop` is set (Settings → Secrets and variables → Actions → Variables). GitHub schedules can run late; do not rely on it alone.
- **Vercel Observability (Plus, already paid):** runtime logs, errors, function duration, Cron Jobs. Add alert rules for error rate and duration to the founder's e-mail if the plan offers them. Server errors carry the request id that clients receive as `X-Request-Id`.
- **Neon console:** connections, compute hours, storage.
- **Resend dashboard:** deliveries, bounces, complaints (no webhook yet).
- **Spend:** Vercel → Settings → Billing → Spend Management → notify at 75% of $50, **no auto-pause** (a pause takes production offline).
- **E-mail failures:** weekly look at `failed` outbox rows (operations guide §13).

## 14. Rollback
| Situation | Action | Notes |
|---|---|---|
| Bad code, no migration in the release | Vercel → Deployments → the previous Ready production deployment → **Instant Rollback** (or `vercel rollback <previous-deployment-url>` run by the founder) | seconds; no rebuild, so `PRODUCTION_RELEASE_APPROVED=false` does not block it. Then fix on `develop` and release again. Note: after an Instant Rollback, Vercel does not auto-assign new `main` deployments to the domain until the founder promotes one |
| Bad code, release had an additive migration | Instant Rollback as above | the older code ignores the new columns or tables (expand/contract, §9) |
| Bad migration (data damaged or schema wrong) | roll **forward**: a fix migration in a new release. If data is lost or corrupted: Neon instant restore to a time before the release (§4), then Instant Rollback to the matching deployment | restore discards everything written after the chosen time; announce it to users |
| Domain or DNS problem | delete the `app` record in Cloudflare (the wildcard sends `app` back to WordPress) | [PRODUCTION_CUTOVER_AND_ROLLBACK.md](PRODUCTION_CUTOVER_AND_ROLLBACK.md) §1.8 |
| Feature misbehaves | turn that flag off with a reviewed `feature_flags` row (`enabled = false`) on the production DB, founder-approved; it takes effect within about 10 s (flag cache) | the row can only turn a flag off for approved-off flags; a permanent change goes through D-32 |
| E-mail provider failing | check the Resend status and key; users can retry; nothing falls back to the outbox in production | do not set `EMAIL_SANDBOX_REDIRECT` |
| Need to stop everything | `SIGNUP_MODE=closed` and redeploy (no new sign-ups); or remove the `app` DNS record | existing users keep their sessions until DNS changes |

## 15. History
- 18 Dec 2026: written for the soft-launch mission. The staging procedures stay in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md).
