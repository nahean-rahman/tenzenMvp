# API reference
Owner: api-architect / tech-writer.

- **OpenAPI spec (source of truth):** [`docs/api/openapi.yaml`](api/openapi.yaml), OpenAPI 3.1, written before implementation (ADR-001).
- **Operation inventory:** [`docs/API_INVENTORY.md`](API_INVENTORY.md), with one row per API ID, plus status and tests.
- **Rendered reference on staging:** planned route `/api/docs` (Redoc rendering of `openapi.yaml`, served by the backend lane, staging and preview only, `noindex`). The renderer must drop operations and tags marked `x-internal: true` (the non-production test-support API, for example with the Redocly `remove-x-internal` decorator), so they never appear in the public reference. The staging host is recorded in `docs/DECISIONS.md` (D-26): `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app`.
- **Route map:** `docs/WEB_ROUTE_INVENTORY.md` lists every implemented route handler with its API ID (M0 and M1).
- **Request collections:** none yet. API tests under `tests/api/` serve as the executable collection.
- **Lint:** `npx --yes @redocly/cli@1.34.5 lint docs/api/openapi.yaml`. This is a one-off CLI run and not a project dependency. It must report 0 errors. The remaining 12 warnings are expected: shared status enums and `InternalError` are reserved for M2–M5 outlines, and `UPL-05` responds with a 302.

## Detail level per milestone
- **M0 and M1** operations are fully specified in the contract: parameters, request and response schemas, errors, roles, ownership, audit and rate-limit class.
- **M2 to M5** operations are outlines. Each one has a path, operationId, summary, path parameters, `x-roles`, `x-milestone`, `x-wf-ids`, `x-ownership` and `x-audit`.
- The api-architect fills in request and response schemas at the start of each milestone, before any implementation. An operation's `x-detail` value is `full` or `outline`.

## Versioning
- All Tenzen endpoints live under `/api/v1`. Breaking changes need a new major prefix (`/api/v2`). Additive changes do not: new optional fields, new endpoints and new enum values in responses.
- Clients must ignore unknown response fields.
- Exceptions to the `/api/v1` prefix:
  - `/api/auth/*`: the Better Auth handler. Tenzen documents only the subset it uses.
  - `/api/cron/*`: Vercel Cron jobs.
  - `/api/health`: liveness and DB check.
  - `/api/test-support/*`: the NON-PRODUCTION e2e harness (see "Test-support API" below).
- `info.version` in the spec tracks the contract (`1.0.0-m0`, `1.0.0-m1`, …). It is `1.0.0-m1` now.

## Authentication and authorization
- **Session.** A Better Auth session cookie (`better-auth.session_token`, with a `__Secure-` prefix over HTTPS) that is HttpOnly and SameSite=Lax. Google sign-in is off (ADR-001). The "Google Workspace SSO" button on WF-076 is not built.
- **Email verification.** Uses a 6-digit code (Better Auth emailOTP plugin, WF-132) that expires after 15 minutes and can be resent after a 60 s cooldown. Users with an unverified email can browse, onboard and send inquiries. Publishing an RFQ and placing or accepting an order require a verified email.
- **Staff.**
  - TOTP 2FA is mandatory (enrol with `AUTH-09`, verify with `AUTH-10` or `AUTH-11`). An optional "trust this device" lasts 30 days.
  - Sessions time out after 30 minutes of inactivity and the API then answers `401` with `details.reason = session_idle_timeout`.
  - Admin and support endpoints return `403` with `details.reason = two_factor_required` until 2FA has passed in the current session.
- **Buyers and suppliers.** Sessions last 7 days with remember-me. 2FA is optional.
- **Sign-in lockout.** Five failed attempts lock the account for 15 minutes (spec 04 §6, WF-131). Errors stay generic.
- **Workspaces (D-13).** `GET /api/v1/me` (`ME-01`) returns only the workspaces the caller holds a role in. `PUT /api/v1/me/active-workspace` (`ME-02`) selects the active buyer or supplier company. Every `/api/v1/buyer/*` and `/api/v1/supplier/*` call is scoped to that active company.
- **Authorization runs on every endpoint, on the server, in this order:**
  1. Session and 2FA check.
  2. Role check against `x-roles`. These are the spec 12 roles: `buyer:<owner|manager|viewer>`, `supplier:<owner|manager|sales|logistics|finance|viewer>` and `staff:<super_admin|verification|moderator|operations|finance|disputes|support>`.
  3. Resource-ownership check per `x-ownership`.
- **Error codes from these checks.**
  - A failed role check on the caller's own collection returns **403 FORBIDDEN**.
  - A record that belongs to another company returns **404 NOT_FOUND**, so IDs cannot be enumerated.
  - Masked finance fields (spec 12 "M") come back as `MaskedMoney` instead of a 403.
- **CSRF.** Mutating `/api/v1` requests must carry a same-origin `Origin` header. Better Auth applies its own origin checks to `/api/auth/*`.
- **Impersonation (IMP-01..03, built in M1).** Only Super Admin and Support (`admin.users.impersonate`) can impersonate. The session is read-only: any mutating call returns `403` with `details.reason = impersonation_read_only`. Impersonation is always audit-logged and the UI shows a banner.
- **Cron.** `/api/cron/*` requires `Authorization: Bearer $CRON_SECRET`. In `APP_ENV=local|test` only, the `now` query parameter injects the clock for tests. M1 ships CRON-01 (`/api/cron/documents-expiry`). Vercel Cron only invokes production deployments, so on staging the GitHub Actions workflow `.github/workflows/staging-cron.yml` calls it daily with the `STAGING_CRON_SECRET` copy of `CRON_SECRET` (see `docs/DEPLOYMENT_GUIDE.md`).

## Errors
Every `/api/v1` error uses one shape (`components/schemas/Error`):

```json
{ "error": { "code": "CONFLICT", "message": "Quotation QT-1042 can't be withdrawn in status Accepted.", "details": { "reason": "invalid_state_transition", "currentStatus": "accepted", "attemptedAction": "withdraw" }, "requestId": "req_7F21…" } }
```

| Code | HTTP | When |
|---|---|---|
| `UNAUTHENTICATED` | 401 | No session, expired session, staff idle timeout, or a bad cron secret |
| `FORBIDDEN` | 403 | Role not allowed; permission key missing for a field or target (`missing_permission`, with `details.fields`); staff 2FA not passed; email not verified (`email_not_verified`); supplier not verified for quoting or product submit (`supplier_not_verified`); invitation for another email (`invitation_email_mismatch`); impersonation is read-only (`impersonation_read_only`) |
| `NOT_FOUND` | 404 | Record missing, or owned by another tenant; also returned when a D-10 feature flag is off, and for any method on an `/api` path that matches no route (`app/api/[...path]`) |
| `VALIDATION_FAILED` | 422 | Zod schema or business validation fails. `details.issues[]` holds `{ path, code, message }` and drives field-level errors and the error summary in the UI |
| `CONFLICT` | 409 | Invalid state transition (`invalid_state_transition`), duplicate (`already_exists`), locked field (`locked`), entity still in use (`in_use`), last owner or last active super admin (`last_owner`), action on yourself (`self_action`), stale edit (`stale_version`, with `details.currentVersion`, ADR-005), open product revision (`revision_pending`), level requirements not met (`requirements_not_met`), invitation states (`invitation_expired`, `invitation_revoked`, `invitation_accepted`, `account_exists`), reused idempotency key (`idempotency_key_reused`, `idempotency_in_progress`) |
| `RATE_LIMITED` | 429 | Rate limit exceeded. Sent with `Retry-After` |
| `INTERNAL_ERROR` | 500 | Unexpected error. The message is generic; `requestId` is the "error ref" shown to the user (spec 10) |

- Every response carries `X-Request-Id`.
- Messages never include stack traces, SQL or secrets.
- Better Auth endpoints return their own shape `{ code, message }` (`BetterAuthError`).

## Pagination, filtering, sorting
- Collections use **cursor pagination**: `?cursor=<opaque>&limit=<1..100, default 20>` returns `{ "items": [...], "nextCursor": "…" | null }`. Some list responses add fields alongside `items`, for example `counts` for tab badges and `unreadCount`.
- Filters are named query parameters per operation. Free text uses `q`. Sorting uses `sort=<field>_<asc|desc>` from an enum per operation.
- Public product and supplier search (`CATL-02`, `CATL-05`, M2) needs result counts and numbered pages for SEO. It will be specified at the start of M2 as a documented exception (`page` plus `total`).

## Idempotency
- Send the `Idempotency-Key` header (8–64 characters, `[A-Za-z0-9_-]`; a UUID v4 is recommended).
  - It is **required** (`x-idempotency: key-required`) on operations that create orders, quotations, quotation revisions, shipments, settlements, invoices or refund records. Examples: `BQT-06`, `SQT-02`, `SQT-07`, `ORD-01`, `SINQ-08`, `SSHP-02`, `STL-02`, `INV-04`, `PAY-08`.
  - It is optional on other creates.
- The server stores `(user, operationId, key)` for 24 hours.
  - A repeat with the same body replays the original status and body, with `Idempotent-Replayed: true`.
  - A repeat with a different body returns `409 idempotency_key_reused`.
  - A repeat while the original is still running returns `409 idempotency_in_progress`.
- State transitions are also guarded by the status machines in spec 08 (`x-idempotency: guarded`). A repeated transition returns `409 invalid_state_transition`.

## Optimistic concurrency (ADR-005)
- Editable aggregates carry an integer `version`, starting at 1 and incremented on every write. Today these are `SupplierCompany`, `Product` and `Category`, and later editable aggregates will follow. Responses always include `version`.
- Edits send back the `version` they read:
  - in the body of SONB-03, SUP-02, PRD-04, ACAT-03, ACAT-07 and MOD-06,
  - as the query parameter `?version=` on ACAT-08 (DELETE).
- The server writes conditionally (`WHERE id = … AND version = …`). When no row matches it answers:

```json
{ "error": { "code": "CONFLICT", "message": "This product was updated by someone else. Reload to see the changes.", "details": { "reason": "stale_version", "currentVersion": 7 }, "requestId": "req_…" } }
```

- The UI shows the "changed by someone else" state with a Reload action (BR-GEN-12, spec 10 §5). It never retries silently.
- Timestamps are not used as concurrency tokens.
- State transitions such as submit, approve and archive are guarded by the status machine (`invalid_state_transition`) instead of `version`.

## Invitations (team and staff)
All invitations share one flow. This covers supplier team invitations (TEAM-02), buyer team invitations (BTEAM-02, M2) and staff invitations (AUSR-09, review M-8).
- The email links to `/auth/invite/[token]`. That page has no wireframe and is built from the WF-131/132 auth layout.
- Tokens are random (at least 32 bytes), stored only as a hash, single-use, and expire after 7 days (BR-ACC-06). Resending (TEAM-07, AUSR-13) rotates the token and resets the expiry.
- The page sends the token in a POST body, never in an API URL:
  1. `TEAM-08` `POST /api/v1/invitations/lookup` (public) returns the kind, company, role(s), status and `accountExists`. An unknown token gets 404. Expired, revoked and accepted invitations still return 200 with that `status`, so the page can show each state.
  2. For a new account, `TEAM-09` `POST /api/v1/invitations/register` (public) creates the user for the invitation email with a verified email, then accepts. It does not create a session: the page signs in next with `AUTH-02`.
  3. For an existing account, the invitee signs in with `AUTH-02`, then calls `TEAM-06` `POST /api/v1/invitations/accept`. The session email must match the invitation email (`invitation_email_mismatch` otherwise).
- After accepting a staff invitation, the user signs in with `portal: "staff"` and must enrol TOTP (`AUTH-09`, WF-057) before any console access (BR-ADM-03).
- Staff invitations are listed with AUSR-11 and revoked with AUSR-12. Team invitations are listed with TEAM-01 and revoked with TEAM-05.

## Permission key, audit events and behaviour flags
- `x-permission` names the `ROLES_AND_PERMISSIONS.md` key that the server checks after the role check. Where the inventory roles and the key's holders disagree, the spec 12 key wins.
- Some operations check a second key for certain fields or targets:
  - SUP-02 legal fields need `supplier.company.legal.manage`.
  - FLAG-06 checks the key of the hit target.
- `x-audit-event` lists the AuditLog `action` values an operation writes, named `<entity>.<past_tense>` (for example `verification_case.approved` or `invitation.resent`). Reads marked `yes (access)` or `yes (export)` also log their event.
- `x-feature-flag` gates a whole endpoint, which answers 404 while the flag is off. `x-behaviour-flags` lists proposed flags that change the rules of an endpoint that is always served, for example `FF_VERIFICATION_SUBMIT_CHECK` on VER-05. All of these flags are off by default.

## Test-support API (non-production, T1-01)
- `/api/test-support/*` (TSUP-01..05) lets remote Playwright runs on staging do four things:
  - read the latest outbox email for an address (TSUP-01),
  - read the latest 6-digit code for an address (TSUP-02),
  - create and reset namespaced fixtures (TSUP-03, TSUP-04),
  - enrol a fixture staff user's TOTP and get its secret back (TSUP-05).
- It is served only when **both** conditions hold:
  - `APP_ENV` is `test` or `staging`;
  - the request header `X-Test-Support-Secret` equals the env var `TEST_SUPPORT_SECRET` (at least 32 characters, compared in constant time).
- Otherwise every path answers **404 NOT_FOUND**. This includes a wrong or missing secret, any other `APP_ENV` and any production deployment (`APP_ENV=production` or `VERCEL_ENV=production`). It never answers 401 or 403, so the surface cannot be discovered.
- It acts only on fixture addresses of the shape `<role>.ns-<namespace>@example.test` (reserved `ns-` namespaces on the RFC 2606 domain). Seeded accounts also use `example.test` but never match that shape, so TSUP-01/02/04/05 cannot read their mail or codes, reset them or re-enrol their TOTP (security review M1, M-4).
- Every call writes an audit row with action `test_support.*`. Audit rows are never deleted.
- The operations are tagged `Test support` with `x-internal: true` and `x-non-production: true`. They are excluded from the rendered reference. Their rate-limit class is `write`.
- The secret lives only in the platform secret store and `.env.example` lists only its name. It is never printed, and it is never set for production.

## Money, currency, FX
- All amounts are `Money`: `{ "amountMinor": 1092000, "currency": "USD" }`. `amountMinor` is an integer in minor units (int64) and currency is `USD` (default) or `BDT`.
- Floats are never used for money.
- FX rates (D-07) are display-only (`FX-01`). The order stores the `fx_rate_to_usd` that was used.
- No funds move through the platform. Payment statuses are tracking records set by Finance (D-24). Checkout is tracking-only (D-01).

## Dates and times
- The API uses ISO-8601 throughout: date-times in UTC with `Z` (`2026-11-24T09:30:00Z`) and plain dates as `2026-11-24`.
- The UI formats dates as `24 Nov 2026` in the user's time zone (`MeUser.timezone`).
- Durations in rules (5-day auto-cancel, 7-day auto-confirm, 3-day clearance) are computed on the server with an injectable clock.

## IDs
- Domain records expose prefixed public IDs. The pattern is `^<PREFIX>-[0-9]{4,8}$` (`components/schemas/*Id`).

| Prefix | Entity | Example |
|---|---|---|
| `ORD-` | Order | ORD-24018 |
| `RFQ-` | RFQ | RFQ-8821 |
| `INQ-` | Inquiry | INQ-30412 |
| `QT-` | Quotation | QT-1042 |
| `SHP-` | Shipment | SHP-7741 |
| `TKT-` | Ticket | TKT-5521 |
| `DSP-` | Dispute | DSP-0107 |
| `SUP-` | Supplier company | SUP-1001 |
| `BUY-` | Buyer company | BUY-2001 |
| `PRD-` | Product | PRD-5101 |
| `INV-` | Invoice | INV-10264 |
| `STL-` | Settlement | STL-3301 |

- Entities without a prefix use UUIDs: users, memberships, verification cases, documents, uploads, categories, notifications and notes.
- API IDs such as `ORD-01` are contract identifiers with two digits. They are never data IDs.

## Uploads (D-25 J5)
1. Call `POST /api/v1/uploads` (`UPL-01`) with `{ purpose, fileName, contentType, sizeBytes }`. It returns a short-lived Vercel Blob client token for a server-chosen pathname.
2. The client uploads with `@vercel/blob/client`.
3. Call `POST /api/v1/uploads/{id}/complete` (`UPL-02`). The server re-checks the stored size and type.

- Limits:
  - Images: `image/jpeg`, `image/png` or `image/webp`, up to **10 MB**.
  - Documents: `application/pdf`, up to **20 MB**.
  - `text/csv` is allowed only for the flagged CSV import (D-10).
- V1 has no antivirus scan. This is a known issue.
- Downloads always go through `GET /api/v1/uploads/{id}/content` (`UPL-05`), which runs the authorization check and logs access for private purposes.

## Rate limits
Each operation declares an `x-rate-limit` class. These defaults are configurable later under System settings. Limited responses return `429` with `Retry-After` and `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` headers.

| Class | Limit (default) | Key |
|---|---|---|
| `auth` | 10 / min, plus the 5-failure / 15-min account lock | IP + email |
| `contact` | 5 / hour | IP |
| `upload` | 30 / min | user |
| `export` | 5 / min | user |
| `public-read` | 120 / min | IP |
| `read` | 300 / min | user |
| `write` | 60 / min | user |
| `none` | not limited (cron, secret-protected) | — |

## Audit
- Every state change on an order, RFQ, quotation, verification, dispute, ticket or settlement writes an AuditLog row (actor, role, action, entity, before/after, IP, user agent). Every other write marked `x-audit: yes` does the same.
- Reads marked `yes (access)` or `yes (export)` are logged too.
- System jobs log with actor kind `system`.
- Audit logs are append-only (spec 06 §13).

## Feature flags (D-10 proposed screens)
- The following flags gate the endpoints of D-10 proposed screens. Names are the `docs/FEATURE_INVENTORY.md` "Flag" column (the `feature_flags.key` values and the keys of `features` in CFG-01 / ME-01):
  - `FF_COLLECTIONS` (WF-010)
  - `FF_FEATURED_SUPPLIERS_HUB` (WF-011)
  - `FF_SAVED_SEARCHES` (WF-013)
  - `FF_PRODUCT_CSV_IMPORT` (WF-042)
  - `FF_MODERATION_APPEALS` (WF-043)
  - `FF_HS_CODE_MAPPING` (WF-066)
  - `FF_SLA_ESCALATION_RULES` (WF-081)
  - `FF_KB_EDITOR` (WF-083)
  - `FF_SUPPORT_SETTINGS` (WF-084)
- Proposed business-rule flags that gate whole M1 endpoints stay **off** until the founder approves the rule:
  - `FF_EXTRA_EXPORTS` (ASUP-09, VCASE-14)
  - `FF_FLAG_RULE_EXTRAS` (FLAG-05; also allows the `warn` rule action)
  - `FF_CATEGORY_DELETE` (ACAT-08)
- When a flag is off, its endpoints return 404. Flags are exposed to clients in `GET /api/v1/config` and `GET /api/v1/me`. Flags that only change behaviour are listed per operation in `x-behaviour-flags` (see above).

## Domain index
Each domain is an OpenAPI tag in [`api/openapi.yaml`](api/openapi.yaml). API IDs and per-operation details are in [`API_INVENTORY.md`](API_INVENTORY.md).

| Domain (tag) | API ID prefixes | Milestones | Ops | Main screens |
|---|---|---|---|---|
| Platform | HLTH, CFG | M0 | 2 | deploy check, WF-124 |
| Auth | AUTH | M0, M2 | 15 | WF-131, WF-132, WF-056, WF-057, WF-076, WF-029 |
| Me | ME | M0, M2 | 3 | WF-110, WF-111, WF-115 |
| Onboarding | ONB | M0 | 1 | WF-132 |
| Uploads | UPL | M0 | 9 | WF-120 |
| Notifications | NTF, NPREF | M0, M5 | 6 | WF-114, WF-055 |
| Categories | CAT | M0, M1 | 2 | WF-112, WF-040 |
| Supplier onboarding | SONB | M1 | 4 | WF-031–033 |
| Supplier company | SUP | M1 | 5 | WF-035, WF-036 |
| Supplier team and invitations | TEAM | M1 | 9 | WF-037, `/auth/invite/[token]` |
| Supplier verification | VER, VPOL | M1 | 6 | WF-034, WF-087, WF-089 |
| Supplier products | PRD | M1 | 16 | WF-038–043 |
| HS codes | HS | M1 | 7 | WF-066 |
| Admin users | AUSR | M1 | 13 | WF-059, WF-060 |
| Admin suppliers | ASUP | M1 | 9 | WF-061 |
| Verification console | VCASE, FLAG | M1 | 20 | WF-062, WF-064, WF-085, WF-086, WF-088, WF-090 |
| Moderation | MOD | M1 | 9 | WF-063, WF-064 |
| Category admin | ACAT | M1 | 8 | WF-065 |
| Cron | CRON | M1, M3, M4, M5 | 8 | scheduled jobs |
| Catalog | CATL, SRCH, FX | M2 | 11 | WF-001–011, WF-113 |
| Saved and recent | SAVE, RECV | M2 | 9 | WF-012, WF-013 |
| Buyer account | BUY, BTEAM | M2 | 11 | WF-029 |
| Help and contact | HELP, CONT | M2 | 3 | WF-030, WF-130 |
| Inquiries | INQ, SINQ | M3, M4 | 18 | WF-019, WF-044, WF-045 |
| RFQs | RFQ, SRFQ | M3 | 15 | WF-014–018, WF-046 |
| Quotations | BQT, SQT | M3 | 18 | WF-017–019, WF-047, WF-048 |
| Trade monitoring | ATRD | M3 | 11 | WF-067 |
| Orders | ORD, BDASH, SORD | M4 | 25 | WF-020–026, WF-049, WF-050, WF-095 |
| Shipments | BSHP, CARR, SSHP | M4 | 10 | WF-027, WF-051, WF-052 |
| Order operations | AORD, ASHP | M4 | 18 | WF-068–070, WF-091, WF-098 |
| Finance | PAY, STL, INV, SFIN, FX | M5 | 32 | WF-028, WF-053, WF-054, WF-071, WF-099–103 |
| Disputes | DSP, ADSP, NTPL | M5 | 22 | WF-072, WF-073, WF-105–109 |
| Support | TKT, RTKT, SLA, SSET | M5 | 29 | WF-030, WF-077–081, WF-084 |
| Knowledge base | KB | M5 | 11 | WF-082, WF-083 |
| Admin system | ADASH, AUD, SET, IMP | M1 (IMP), M5 | 9 | WF-058, WF-060, WF-074, WF-075 |
| Test support (non-production) | TSUP | M1 | 5 | none (T1-01 e2e harness) |

Totals (from `API_INVENTORY.md`): M0 30 · M1 116 · M2 45 · M3 63 · M4 56 · M5 99 = **409** operations.
