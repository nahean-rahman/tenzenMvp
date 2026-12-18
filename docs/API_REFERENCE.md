# API reference
Owner: api-architect / tech-writer.

- **OpenAPI spec (source of truth):** [`docs/api/openapi.yaml`](api/openapi.yaml), OpenAPI 3.1, written before implementation (ADR-001).
- **Operation inventory:** [`docs/API_INVENTORY.md`](API_INVENTORY.md), with one row per API ID, plus status and tests.
- **Rendered reference on staging:** planned route `/api/docs` (Redoc rendering of `openapi.yaml`, served by the backend lane, staging and preview only, `noindex`). The renderer must drop operations and tags marked `x-internal: true` (the non-production test-support API, for example with the Redocly `remove-x-internal` decorator), so they never appear in the public reference. The staging host is recorded in `docs/DECISIONS.md` (D-26): `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app`.
- **Route map:** `docs/WEB_ROUTE_INVENTORY.md` lists every implemented route handler with its API ID (M0 and M1).
- **Request collections:** none yet. API tests under `tests/api/` serve as the executable collection.
- **Lint:** `npx --yes @redocly/cli@1.34.5 lint docs/api/openapi.yaml`. This is a one-off CLI run and not a project dependency. It must report 0 errors. The remaining 5 warnings are expected (run 4 Dec 2026, T5-03): `UPL-05` and the invoice PDF redirects `INV-03`, `INV-06`, `INV-08` respond with a 302 (no 2XX), and the M3 schema `QuotationFields` is unused.

## Detail level per milestone
- **M0, M1 and M2** operations are fully specified in the contract: parameters, request and response schemas, errors, roles, ownership, audit and rate-limit class.
- **M3 and M4** operations are fully specified (T3-02, T3-03, T4-02, T4-03).
- **M5** is fully specified: T5-02 finance (PAY, STL, INV, SFIN, FX-02/03, CRON-06) and admin platform (ADASH, AUD, SET, ROLE, NTPL, ORD-15); T5-03 disputes (DSP, ADSP, CRON-08) and support (TKT, SLA, SSET, KB, CRON-07). No operation is an outline any more.
- **M6** (T6-03, ADR-012) is fully specified: the remote test harness (TSUP-03 trade fixture kinds and `label`, TSUP-04 trade reset, TSUP-07 age rows, TSUP-08 facts) and CRON-10 (`rate_limits` purge).
- The api-architect fills in request and response schemas at the start of each milestone, before any implementation. An operation's `x-detail` value is `full` or `outline`.

## Versioning
- All Tenzen endpoints live under `/api/v1`. Breaking changes need a new major prefix (`/api/v2`). Additive changes do not: new optional fields, new endpoints and new enum values in responses.
- Clients must ignore unknown response fields.
- Exceptions to the `/api/v1` prefix:
  - `/api/auth/*`: the Better Auth handler. Tenzen documents only the subset it uses.
  - `/api/cron/*`: Vercel Cron jobs.
  - `/api/health`: liveness and DB check.
  - `/api/test-support/*`: the NON-PRODUCTION e2e harness (see "Test-support API" below).
- `info.version` in the spec tracks the contract (`1.0.0-m0`, `1.0.0-m1`, …). It is `1.0.0-m6` now.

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
- **Account security (M2).** AUTH-12 changes the password. AUTH-13 lists the caller's sessions **without tokens** (`current` marks this one). AUTH-14 revokes another session by `sessionId`. AUTH-15 disables optional 2FA and is refused for staff (`TWO_FACTOR_REQUIRED_FOR_STAFF`).
- **Cron.** `/api/cron/*` requires `Authorization: Bearer $CRON_SECRET`. In `APP_ENV=local|test` only, the `now` query parameter injects the clock for tests. M1 ships CRON-01 (`/api/cron/documents-expiry`). M2 adds CRON-09 (`/api/cron/saved-search-alerts`, daily, 404 while `FF_SAVED_SEARCHES` is off). M3–M5 add CRON-02…08. M6 adds CRON-10 (`/api/cron/rate-limits-purge`): it deletes `rate_limits` rows untouched for 7 days, including the `tz:2fa-session:*` counters, and never returns keys. On staging and production `now` is ignored: there is no controllable clock (ADR-012 item 1); remote journeys age their own rows with TSUP-07 and then call the job at the real clock. Vercel Cron only invokes production deployments, so on staging the GitHub Actions workflow `.github/workflows/staging-cron.yml` calls it daily with the `STAGING_CRON_SECRET` copy of `CRON_SECRET` (see `docs/DEPLOYMENT_GUIDE.md`).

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
| `VALIDATION_FAILED` | 422 | Zod schema or business validation fails. `details.issues[]` holds `{ path, code, message }` and drives field-level errors and the error summary in the UI. M5 reasons: `read_only` (SET-02 fixed values, with `details.fields`), `permission_not_assignable` (ROLE-02/03 `admin.users.impersonate`), `not_staff`, `not_assignable`, `unknown_placeholder` (NTPL-02), `bank_account_missing` (FF_SETTLEMENT_GUARDS) |
| `CONFLICT` | 409 | Invalid state transition (`invalid_state_transition`; `details.entity` names the record, incl. `payment`, `settlement`, `dispute`, `ticket` from M5; PAY-05 adds `details.blockedBy`, PAY-07 `details.holdSource`), second settlement approval by the same user (`second_approver_required`, STL-04, BR-FIN-04), custom role still assigned (`role_in_use`, ROLE-04), no FX rate for a BDT settlement (`fx_rate_unavailable`), duplicate (`already_exists`), locked field (`locked`), entity still in use (`in_use`), last owner or last active super admin (`last_owner`), action on yourself (`self_action`), stale edit (`stale_version`, with `details.currentVersion`, ADR-005), open product revision (`revision_pending`), level requirements not met (`requirements_not_met`), invitation states (`invitation_expired`, `invitation_revoked`, `invitation_accepted`, `account_exists`), reused idempotency key (`idempotency_key_reused`, `idempotency_in_progress`) |
| `RATE_LIMITED` | 429 | Rate limit exceeded. Sent with `Retry-After` |
| `NOT_FOUND` (M2 reasons) | 404 | `product_unavailable` (CATL-03, every non-public product), `supplier_unavailable` (CATL-06/07, suspended or deleted suppliers) |
| `INTERNAL_ERROR` | 500 | Unexpected error. The message is generic; `requestId` is the "error ref" shown to the user (spec 10) |

- Every response carries `X-Request-Id`.
- Messages never include stack traces, SQL or secrets.
- Better Auth endpoints return their own shape `{ code, message }` (`BetterAuthError`).

## Pagination, filtering, sorting
- Collections use **cursor pagination**: `?cursor=<opaque>&limit=<1..100, default 20>` returns `{ "items": [...], "nextCursor": "…" | null }`. Some list responses add fields alongside `items`, for example `counts` for tab badges and `unreadCount`.
- Filters are named query parameters per operation. Free text uses `q`. Sorting uses `sort=<field>_<asc|desc>` from an enum per operation.
- **Exception: numbered pages for public result lists (ADR-006 §8).** `CATL-02` (product search and category pages), `CATL-05` (supplier discovery), `CATL-07` (supplier catalogue tab) and `CATL-08` (collection products) take `?page=<1..100, default 1>&pageSize=<1..48, default 24>` and return `{ "items": [...], "page", "pageSize", "total", "totalPages" }` with the exact `total`. A page past the end returns empty `items` with the real `total`; `page` above 100 is 422. Per-user lists (SAVE, RECV, saved searches, tickets) and console lists keep cursors.
- Public result lists also return `facets` (disjunctive counts: each group is counted with every other filter applied, ADR-006 §7; `facets=false` skips them) and echo the normalised query with the synonyms applied (`query.synonymsApplied`, BR-GEN-17). Array filters repeat the parameter (`certifications=GOTS&certifications=BSCI`). Values inside one filter are OR-ed; different filters are AND-ed.
- Search text: `q` is trimmed, lower-cased, at most 100 characters and 8 tokens, and never reaches `to_tsquery` syntax. Ranking is text-only (ADR-006 §6); verification and freshness boosts run only behind `FF_SEARCH_RANKING_BOOSTS` (BR-DISC-20, off).

## Public visibility (BR-DISC-05, ADR-006 §9)
- One predicate decides what every public surface shows: homepage, category pages, search, suggest, collections, featured hub, related lists, supplier catalogue, saved and recent lists, sitemap, JSON-LD and UPL-09. Operations that apply it carry `x-public-visibility: BR-DISC-05`.
- A product is public when it is `approved`, not archived or deleted, its supplier is listable, and its category and parent category are active and visible. Public reads show the live row, never an open revision (BR-PRD-03).
- A supplier is listable when it is `active`, not deleted and above Unverified. A profile is reachable when it is not deleted and not suspended. Reachable-but-not-listable profiles open with the grey notice (BR-VER-15); suspended ones are 404 (BR-SUP-02).
- Product page states (CATL-03): `available`; `supplier_suspended` (BR-SUP-01 notice, actions hidden, alternatives); `supplier_unverified` (only while `FF_UNVERIFIED_PRODUCT_PAGE` is on, B-61). Every other case answers the same 404 `product_unavailable`, so existence is not revealed (BR-DISC-04).
- Supplier contact details (CATL-06) go only to a signed-in caller with a buyer membership when `contact_visibility` is not `hidden` (BR-ACC-10). Everyone else gets "Contact via Tenzen".
- Public files: UPL-09 serves product, company and category images and, from M2, public `catalog`, `brochure`, `spec_sheet` and `test_report` documents of public owners. It serves `certification` files only while `FF_PUBLIC_CERTIFICATE_DOWNLOAD` is on (BR-FILE-07, BR-FILE-09). Private document kinds are never served by UPL-09.
- File URLs in DTOs (`FileDisplayUrl`): since T6-10 (`4358a1f`) a public file is given as the root-relative UPL-09 path `/api/v1/files/{uploadId}` (same origin as the page, so staging alias hosts do not redirect through Vercel Authentication); og:image, JSON-LD, the sitemap and e-mail make it absolute. Other files use the relative UPL-05 path `/api/v1/uploads/{uploadId}/content`.

## Caching (ADR-007)
- Catalog, search and help JSON (`CATL-*`, `SRCH-01`, `FX-01`, `HELP-*`) answers `Cache-Control: no-store`, so suspensions and hiding apply on the next request. Pages render per request with the same service functions.
- Cached: static assets, UPL-09 public files (ADR-004) and the sitemap (`public, s-maxage=3600`).
- Search responses report server time in `Server-Timing`. Budgets (ADR-006 §10): SRCH-01 p95 ≤ 150 ms; CATL-02/05 with facets p95 ≤ 300 ms; CATL-03/06 p95 ≤ 200 ms.

## Idempotency
- Send the `Idempotency-Key` header (8–64 characters, `[A-Za-z0-9_-]`; a UUID v4 is recommended).
  - It is **required** (`x-idempotency: key-required`) on operations that create orders, quotations, quotation revisions, shipments, settlements, invoices or refund records. Examples: `BQT-06`, `SQT-02`, `SQT-07`, `ORD-01`, `SINQ-08`, `SSHP-02`, `STL-02`, `INV-04`, `PAY-08`.
  - It is optional on other creates.
- The server stores `(user, operationId, key)` for 24 hours.
  - A repeat with the same body replays the original status and body, with `Idempotent-Replayed: true`.
  - A repeat with a different body returns `409 idempotency_key_reused`.
  - The key is bound to its target: the method and path (with the resource ids) and the acting user. The same key on another resource (for example accepting a second quotation) also returns `409 idempotency_key_reused` (security review M3 L-1).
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
- Tokens are random (at least 32 bytes), stored only as a hash, single-use, and expire after 7 days (BR-ACC-06). Resending (TEAM-07, BTEAM-06, AUSR-13) rotates the token and resets the expiry.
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
- `/api/test-support/*` (TSUP-01..05, TSUP-07/08; TSUP-06 is not used) lets remote Playwright runs on staging do these things:
  - read the latest outbox email for an address (TSUP-01),
  - read the latest 6-digit code for an address (TSUP-02),
  - create and reset namespaced fixtures (TSUP-03, TSUP-04),
  - enrol a fixture staff user's TOTP and get its secret back (TSUP-05),
  - move the namespace's own timestamps into the past (TSUP-07, M6),
  - read the two stored facts no product API serves (TSUP-08, M6).
- It is served only when **both** conditions hold:
  - `APP_ENV` is `test` or `staging`;
  - the request header `X-Test-Support-Secret` equals the env var `TEST_SUPPORT_SECRET` (at least 32 characters, compared in constant time).
- Otherwise every path answers **404 NOT_FOUND**. This includes a wrong or missing secret, any other `APP_ENV` and any production deployment (`APP_ENV=production` or `VERCEL_ENV=production`). It never answers 401 or 403, so the surface cannot be discovered.
- It acts only on fixture addresses of the shape `<role>.ns-<namespace>@example.test` (reserved `ns-` namespaces on the RFC 2606 domain). Seeded accounts also use `example.test` but never match that shape, so TSUP-01/02/04/05 cannot read their mail or codes, reset them or re-enrol their TOTP (security review M1, M-4).
- Every call writes an audit row with action `test_support.*`. Audit rows are never deleted.
- TSUP-03 fixtures (one per call; the address prefix is in brackets, the full address is `<prefix>.<namespace>@example.test`):
  - M1: `buyer` (`buyer-owner`), `supplier_owner` (`supplier-owner`, onboarding done, case not started), `supplier_verified` (`verified-owner`), `supplier_team` (`team-owner` plus `team-manager`, `team-sales`, `team-logistics`, `team-finance`, `team-viewer`), `staff` (`staff-<role>` per entry of `staffRoles`).
  - M2 discovery (T2-28, T2-30):
    - `supplier_catalog` (`catalog-owner`): an active Verified supplier with a public profile and `productCount` approved products (default 3, at most 6). When there are two or more, the last one also has a `pending_review` revision under another name, which the public never sees (BR-PRD-03).
    - `supplier_suspended` (`suspended-owner`): a suspended supplier with one approved product. The product page shows the `supplier_suspended` notice; the profile, lists, search and image URLs answer 404 or leave it out (BR-SUP-01/02).
    - `supplier_unverified_active` (`unverified-owner`): an active but Unverified supplier with one approved product. The product page is a 404 while `FF_UNVERIFIED_PRODUCT_PAGE` is off and shows the unverified notice while it is on; the product is never listed (BR-DISC-13).
    - `buyer_team` (`buyer-team-owner`, `buyer-team-manager`, `buyer-team-viewer`): one buyer company. Owner and Manager may send inquiries (INQ-01); Viewer gets 403.
  - Every fixture product is approved, sits in `categorySlug` (default: the first active public leaf category) and has three stored PNG images (1200×900, 1000×1000, 900×1200, all meeting BR-PRD-04). They go through the environment's storage driver as public `product_image` uploads, so UPL-09 serves them while the product is public.
  - The response adds `products` (public id, path `/p/<slug>-<PRD id>`, category, image upload ids, pending revision name and the expected product page state) and `searchTerm`, a word unique to the namespace that every fixture product name carries. Searching for it returns exactly the namespace's public fixture products. Companies add `status`, `slug` and `profilePath`.
  - M6 trade fixtures (T6-03, ADR-012 item 4) for the remote M3–M5 journeys:
    - `trade_buyer` (`trade-buyer-owner`, `trade-buyer-manager`, `trade-buyer-viewer`): a buyer company named `Hamburg <searchTerm> Home GmbH (fictional)` with one ship-to address, "Hamburg warehouse".
    - `trade_supplier` (`trade-supplier-owner`): an active Verified supplier named `Rupsha <searchTerm> Jute Mills Ltd (fictional)` with one approved product (`withProduct`, default true) and a fictional payout bank account ending 4417 (`bankAccount`, default true), stored encrypted like real bank details.
    - `trade_world`: both in one call. The response adds `trade` (company public ids, `shipToAddressId`, `productId`, `bankLast4`).
  - `label` (every kind, optional): several fixtures of one kind in one namespace, for example two Finance staff for the second settlement approval. Addresses become `<prefix>-<label>.<namespace>@example.test`.
  - Orders, RFQs, quotations, disputes, tickets and settlements are never fixtures. Journeys create and move them through the product API, so every state change keeps its audit row and notices.
- TSUP-04 also removes what a discovery run leaves around the namespace: inquiries with their messages, tickets, saved searches, and saved items and recently viewed rows (including those of other users that point at fixture products or suppliers). Stored files go after the commit.
- From M6, TSUP-04 also removes the namespace's trade records (ADR-012 items 3 and 5): RFQs, quotations, orders with their events, documents, messages, shipments, payments and invoices, disputes with their evidence, tickets with messages, events and escalations, settlements whose every item is the namespace's, and its users' notifications. It runs in one transaction in foreign-key order. If a row outside the namespace still refers to one of them, nothing is deleted and the answer is 409 `shared_record`. Audit rows are never deleted.
- TSUP-07 (`POST /api/test-support/age`) subtracts `hours` (1–2160) from an allow-listed set of timestamp columns of one namespace record or of all its rows of the listed entities (`TEST_SUPPORT_AGE_COLUMNS` in `@tenzen/shared`). Orders and quotations count as namespace-owned only when both the buyer and the supplier company are (T6-22, security S6-2); disputes also move `created_at` and `investigation_started_at` (reviewer N-2). It changes no status and runs no rule. A record outside the namespace answers 404; a column outside the list or an out-of-range `hours` answers 422.
- TSUP-08 (`GET /api/test-support/facts`) is a last resort. It returns only the order's own `clearance_eligible_at` copy and each shipment's delivery-evidence file count. Everything else a journey checks goes through the product API with fixture sessions: NTF-01 notices, AUD-01/02 audit rows, order, shipment, payment, settlement, dispute and ticket reads.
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
| `public-read` | 120 / min (SSR catalogue pages and `/api/v1/catalog/*` share it) | IP |
| `public-file` | 600 / min (UPL-09 public file bytes only, D-28) | IP |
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
- Business-rule flags (approved by D-31, on outside production; off in production until the D-32 release list, `PRODUCTION_FLAGS`, PR #70 merged 18 Dec 2026, founder signature pending) that gate whole endpoints (history: "Proposed business-rule flags that gate whole endpoints stay **off** until the founder approves the rule"):
  - `FF_EXTRA_EXPORTS` (ASUP-09, VCASE-14)
  - `FF_FLAG_RULE_EXTRAS` (FLAG-05; also allows the `warn` rule action)
  - `FF_CATEGORY_DELETE` (ACAT-08)
  - `FF_CONTACT_FORM_TICKETS` (CONT-01, B-35)
- M2 behaviour flags (all off, B-60…B-64, B-66): `FF_DISCOVERY_PERSONALIZATION`, `FF_PRODUCT_ORDER_COUNT`, `FF_PRODUCT_FAQ`, `FF_UNVERIFIED_PRODUCT_PAGE`, `FF_UNVERIFIED_PROFILE_MEDIA`, `FF_PUBLIC_CERTIFICATE_DOWNLOAD`, `FF_SUPPLIER_TYPE_BUCKETS`, `FF_GUEST_RECENTLY_VIEWED`, `FF_UNIT_PREFERENCE`, `FF_TICKET_CUSTOMER_REOPEN` and `FF_SEARCH_RANKING_BOOSTS`, plus the existing `FF_SUPPLIER_METRICS` and `FF_PDP_REQUEST_QUOTE`. `FF_HOME_TESTIMONIALS` is UI-only (no data source). Each operation lists the flags it reads in `x-behaviour-flags`.

## Release switches (CTO decision D2)
- Release switches are release toggles, not business rules. `FF_RELEASE_M3_QUOTING` and `FF_RELEASE_M4_ORDERS` were removed in M5 (T5-00, `c028b01`), so their entry points are always on. `FF_RELEASE_M5_MONEY_SUPPORT` was removed in T6-00 (`b82534e`, `d10f252`), so no release switch is left. Before that it was in `SHIPPED_RELEASES` (on since T5-19, `7d6a5fe`), as ADR-007 §8 (M5 amendment) planned.
- While they existed, the M3 / M4 switches changed responses only through server-computed action flags: CATL-03 `actions.requestQuote` / `actions.requestOrder` and CATL-06 `actions.requestQuote`. These flags are now always computed from permissions and state.
- `CFG-01` / `ME-01` `features` no longer carry any release switch; leftover `FF_RELEASE_*` rows are ignored. Every endpoint checks its own permission key.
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
| Cron | CRON | M1, M2, M3, M4, M5, M6 | 10 | scheduled jobs |
| Catalog | CATL, SRCH, FX | M2 | 12 | WF-001–011, WF-113 |
| Saved and recent | SAVE, RECV | M2 | 9 | WF-012, WF-013 |
| Buyer account | BUY, BTEAM | M2 | 12 | WF-029 |
| Help and contact | HELP, CONT | M2 | 3 | WF-030, WF-130 |
| Inquiries | INQ, SINQ | M2 (INQ-01), M3, M4 | 18 | WF-019, WF-044, WF-045 |
| RFQs | RFQ, SRFQ | M3 | 15 | WF-014–018, WF-046 |
| Quotations | BQT, SQT | M3 | 18 | WF-017–019, WF-047, WF-048 |
| Trade monitoring | ATRD | M3 | 11 | WF-067 |
| Orders | ORD, BDASH, SORD | M4, M5 (ORD-15) | 28 | WF-020–026, WF-049, WF-050, WF-095 |
| Shipments | BSHP, CARR, SSHP | M4 | 10 | WF-027, WF-051, WF-052 |
| Order operations | AORD, ASHP | M4 | 18 | WF-068–070, WF-091, WF-098 |
| Finance | PAY, STL, INV, SFIN, FX | M5 | 36 | WF-028, WF-053, WF-054, WF-071, WF-099–103 |
| Disputes | DSP, ADSP, NTPL | M5 | 25 | WF-072, WF-073, WF-105–109 |
| Support | TKT, RTKT, SLA, SSET | M5 | 31 | WF-030, WF-077–081, WF-084 |
| Knowledge base | KB | M5 | 11 | WF-082, WF-083 |
| Admin system | ADASH, AUD, SET, ROLE, IMP | M1 (IMP), M5 | 13 | WF-058, WF-060, WF-074, WF-075 |
| Test support (non-production) | TSUP | M1, M6 | 7 | none (T1-01 e2e harness; M6 remote journeys) |

Totals (from `API_INVENTORY.md`, recounted 18 Dec 2026): M0 30 · M1 117 · M2 50 · M3 75 · M4 64 · M5 124 · M6 4 = **464** operations (448 route handlers + 15 AUTH via `/api/auth/[...all]` + SLA-03 without a route). Superseded: "M0 30 · M1 116 · M2 49 · M3 75 · M4 62 · M5 113 · M6 3 = **448** operations" (M6).
