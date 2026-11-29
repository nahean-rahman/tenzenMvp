# Blockers
Founder blockers are mirrored as GitHub issues labelled `blocker:founder`. A blocker never stops independent work.

| B-ID | Date | Blocker | Impact (IDs/workflows) | Needs (founder/agent) | Proposed default | Workaround in place | Status |
|---|---|---|---|---|---|---|---|
| B-01 | 29 Nov 2026 | Staging access: Vercel CLI logged out; connector 403 on team scope; plan Hobby; no Neon/Blob; no Resend/Sentry/PostHog values; no bypass secret (§K1–K6). Issue #2 | M0 preview `/api/health`; M6 staging verification; real email/file storage on staging | founder | — | All development and tests run locally (embedded PostgreSQL, ADR-003) and in CI (postgres:16). File storage uses a local-disk driver and email a log/outbox driver when the Blob/Resend env vars are absent (non-production only). | open |
| B-02 | 29 Nov 2026 | GitHub Pro not active → no branch protection on `main`/`develop` (D2, G4) | Governance hardening | founder | — | Kit guard hooks + `merge-milestone.sh` gates | open |
| B-03 | 29 Nov 2026 | Logo SVGs, official contact details, live-site host (B4, B5, I3) | WF-116, WF-129, WF-130 content | founder | Design-system stand-in logo; labelled contact placeholder | Placeholders labelled on staging | open |
