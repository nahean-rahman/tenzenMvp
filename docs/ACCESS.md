# Access and credential inventory

**This file never contains secret values.** It lists names, locations, permissions and verification status only.

- Values are set by the founder with `vercel env add`, `gh secret set` or a provider dashboard.
- Claude checks **names only**, with `vercel env ls` and `gh secret list`.

Status key: ✅ verified · ⚠️ partial · ❌ missing · ⏳ after an approval or earlier step

Last verified: 29 Nov 2026, kickoff preflight.

## Services

| Service | Purpose | Account / scope | Permissions needed | Status | Expiry / rotation |
|---|---|---|---|---|---|
| GitHub | Repo, PRs, Actions, issues | `nahean-rahman/tenzenMvp` (private) | `gh` scopes `repo`, `workflow`, `read:org`; repo admin | ✅ auth, admin, push. ❌ branch protection on a private repo needs GitHub Pro | `gh` OAuth token in macOS Keychain; re-run `gh auth login` if revoked |
| Vercel CLI | link, env, deploy previews | personal scope `nahean-rahman-s-projects` | project member | ❌ logged out → `vercel login` | CLI token in `~/.local/share/com.vercel.cli` (never read) |
| Vercel connector (claude.ai MCP) | read-only project/deploy inspection | same scope | consent for the scope | ⚠️ connected; 403 until scope consent | OAuth; re-consent if revoked |
| Vercel plan | hosting | Hobby | Pro needed for commercial use, custom `staging` environment, frequent cron | ⚠️ Hobby | — |
| Neon Postgres | database (`staging` + preview branches) | via Vercel Marketplace | integration installed on project | ❌ not provisioned | Credentials managed by the integration; rotate in the Neon console |
| Vercel Blob | file uploads | project store | read-write token | ❌ not created | Rotate in the Vercel dashboard |
| Resend | transactional email (sandboxed) | founder account | API key, sending access only | ❌ not created | Rotate yearly or on exposure |
| Sentry | error tracking | founder account | project DSN | ❌ not created | DSN is low-sensitivity; rotate on abuse |
| PostHog (if A12) | product analytics, test project | founder account | project key | ❌ not created | — |
| Claude Code (runner) | headless sessions | founder subscription | `claude setup-token` | ❌ not created | 1-year token in Keychain; renew before expiry (`tenzenctl.sh token`) |
| Playwright | E2E and browser checks | local + CI | — | ❌ browsers not installed | — |

## Environment variables

`.env.example` holds the names only. "Where set":

- `V:dev` = `vercel env` Development
- `V:preview` = Preview (or the custom `staging` environment on Pro)
- `GH` = GitHub Actions secret
- `local` = `.env.local`, created by `vercel env pull`; gitignored and never read by Claude

| Variable | Purpose | Where set | Set by | Status |
|---|---|---|---|---|
| `APP_ENV` | `local` / `preview` / `staging` guard | V:dev, V:preview | Claude (not secret) | ⏳ |
| `NEXT_PUBLIC_SITE_URL` | canonical base URL | V:preview | Claude (not secret) | ⏳ |
| `ROBOTS_NOINDEX` | must be `true` on preview/staging | V:preview | Claude (not secret) | ⏳ |
| `MARKETING_MODE` | `off` / `test` | V:preview | Claude (not secret) | ⏳ |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | Postgres (pooled / direct for migrations) | V:dev, V:preview (injected by Neon) | Neon integration | ❌ |
| `DATABASE_URL` (CI) | CI uses its own Postgres service container | none (workflow-local) | — | ⏳ |
| `AUTH_SECRET` | session signing | V:dev, V:preview (different values) | Founder (`openssl rand -base64 32 \| vercel env add …`) | ❌ |
| `AUTH_URL` | auth base URL | V:preview | Claude (not secret) | ⏳ |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional Google sign-in (off in V1, C3) | — | — | n/a |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob | V:dev, V:preview (injected) | Blob store connection | ❌ |
| `EMAIL_PROVIDER_API_KEY` | Resend | V:preview | Founder | ❌ |
| `EMAIL_FROM` | sender address | V:preview | Claude (not secret; Resend test domain) | ⏳ |
| `EMAIL_SANDBOX_REDIRECT` | all staging mail goes here | V:preview | Founder | ❌ |
| `CRON_SECRET` | protects `/api/cron/*` | V:preview | Founder | ❌ |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | errors | V:preview | Founder (DSN), Claude (env) | ❌ |
| `NEXT_PUBLIC_POSTHOG_KEY` (if A12) | analytics, test project | V:preview | Founder | ❌ |
| GA4 / Meta / feed variables | **deferred (A11)** | — | — | n/a |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Playwright past preview protection | GH (also auto-set by Vercel in deployments) | Founder (`gh secret set`) | ❌ |
| `CLAUDE_CODE_OAUTH_TOKEN` | runner auth | macOS Keychain (loaded by `supervisor.sh`) | Founder (`tenzenctl.sh token`) | ❌ |
| `NTFY_TOPIC` (optional) | phone alerts | `.tenzen/runner.env` (gitignored) | Founder | n/a |

## Verification log
See `docs/CAPABILITY_VALIDATION.md` § Access checks for the commands that were run and their results.
