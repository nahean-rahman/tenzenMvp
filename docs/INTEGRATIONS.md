# Integrations
Owner: solution-architect. Remove the TEMPLATE marker only when this file holds real content (see the docs-sync skill).

| Integration | Purpose | V1 scope | Env var names | Staging mode | Owner/account | Status |
|---|---|---|---|---|---|---|
| GA4 + Measurement Protocol | analytics | **Deferred post-V1** (D-11) | — | not loaded | — | deferred |
| Meta Pixel + CAPI | analytics/ads | **Deferred post-V1** (D-11) | — | not loaded | — | deferred |
| Google Merchant Center feed | product feed | **Deferred post-V1** (D-11) | — | not submitted | — | deferred |
| Meta Commerce feed | product feed | **Deferred post-V1** (D-11) | — | not submitted | — | deferred |
| PostHog | product analytics (spec 13 DoD events) | In V1, test project, staging only (D-12); no-op when key absent | `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`, `MARKETING_MODE` | `MARKETING_MODE=test` only; `live` impossible unless `APP_ENV=production` | founder (K5) | blocked B-01 (no key yet) |
| Email (Resend) | transactional notifications (spec 08 §L) | In V1 | `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM`, `EMAIL_SANDBOX_REDIRECT` | every message redirected to `EMAIL_SANDBOX_REDIRECT`; without a key, messages go to the `email_outbox` table (dev/test/staging) | founder (K5) | blocked B-01; outbox driver used meanwhile |
| File storage (Vercel Blob) | verification documents (private), product images (public) | In V1 (C4) | `BLOB_READ_WRITE_TOKEN` | staging store; without a token, local-disk driver (non-production only) | Vercel project (K4) | blocked B-01; local driver meanwhile |
| Error tracking (Sentry) | server/client errors | In V1, free tier (C8) | `SENTRY_DSN` | staging project; disabled when DSN absent | founder (K5) | blocked B-01 |
| PostgreSQL (Neon via Vercel Marketplace) | primary database | In V1 (C2) | `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | Neon branch `staging` for `develop` | Vercel project (K4) | blocked B-01; embedded PostgreSQL locally (ADR-003), `postgres:16` in CI |
| Scheduled jobs (`/api/cron/*`) | document expiry (M1, CRON-01); auto-cancel, auto-confirm, clearance, SLA (M3–M5) | In V1 (C7) | `CRON_SECRET` (Vercel); GitHub secret `STAGING_CRON_SECRET` | Vercel Cron only invokes production, so on staging the GitHub Actions workflow `staging-cron.yml` calls `/api/cron/documents-expiry` daily with the secret and the protection-bypass header | Vercel project; GitHub repo | CRON-01 built (M1). The staging schedule skips until the founder runs `scripts/ops/staging-secrets.sh` (B-54). Other jobs planned |
| Test-support harness (`/api/test-support/*`, non-production) | remote e2e on staging: outbox, OTP, fixtures, staff TOTP (TSUP-01..05) | test only, never production | `TEST_SUPPORT_SECRET` (Vercel Preview); GitHub secret `STAGING_TEST_SUPPORT_SECRET` | answers 404 unless `APP_ENV` is test or staging and the secret header matches | Vercel project; GitHub repo | built (M1); secret not yet set on staging (B-54) |
| Payments / carriers / payment gateway | — | **Out of scope** (spec 01; D-01, D-02, D-07) | — | — | — | out |
