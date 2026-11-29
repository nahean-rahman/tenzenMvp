# Web route inventory
Owner: tech-writer. This inventory was generated from the actual route tree under `apps/web/src/app` (branch `m0-foundations`, 29 Nov 2026) and checked by reading each `page.tsx`, `layout.tsx` and `route.ts`. Only routes that exist in the code are listed. Screens for later milestones are tracked in `docs/WIREFRAME_INVENTORY.md` and `docs/TRACEABILITY.md`.

How to read the columns:
- **Auth:**
  - `public`: no session needed.
  - `user`: any signed-in user, with staff also needing TOTP in this session.
  - `workspace:<kind>`: the layout guard `requireWorkspaceAccess(kind)`. With no session it redirects to the right sign-in page with `?next=`. Staff without TOTP go to the 2FA step. Callers without the role see the in-shell Permission Denied page.
- **Rendering:** `dynamic` means `force-dynamic` or session-dependent.
- **Indexable:** staging and previews send `X-Robots-Tag: noindex, nofollow` on every response and `robots.txt` disallows everything (`ROBOTS_NOINDEX`). The column states the page's own intent for production.

## Pages
| Route | App | WF-IDs | Auth | Roles | Rendering | Indexable | Status |
|---|---|---|---|---|---|---|---|
| `/` | Marketplace | WF-110, 111, 112, 113, 116 (shell); WF-001 homepage is M2 | public | all | dynamic (shell reads the session, CAT-01 and CFG-01) | yes (production) | M0 shell + placeholder ("homepage arrives in M2") |
| `/onboarding/buyer` | Marketplace | WF-132 (step 3) | user (`requireUser`); a user who already has a buyer company is redirected to `/buyer` | signed-in users | dynamic | no | M0 done |
| `/onboarding/supplier` | Marketplace | WF-132 (supplier path) | user; a user who already has a supplier company is redirected to `/supplier` | signed-in users | dynamic | no | M0 empty state; registration (WF-031…) is M1 |
| `/auth/sign-in` | Auth | WF-131 | public (signed-in → `/auth/continue`) | all | dynamic | no (`noindex` metadata) | M0 done |
| `/auth/sign-up` | Auth | WF-132 (step 1) | public (signed-in → `/auth/continue`) | all | dynamic | no | M0 done |
| `/auth/verify-email` | Auth | WF-132 (step 2) | public | all | dynamic | no | M0 done |
| `/auth/forgot` | Auth | WF-131, WF-056, WF-076 (`?portal=admin\|support`) | public | all | dynamic | no | M0 done |
| `/auth/reset` | Auth | WF-131 | public; redirects to `/auth/reset/{token}` or `/auth/forgot` | all | dynamic | no | M0 done |
| `/auth/reset/[token]` | Auth | WF-131, WF-056, WF-076 | public | all | dynamic | no | M0 done |
| `/auth/continue` | Auth | WF-131, WF-057 (post-sign-in router) | session; none → `/auth/sign-in`, staff without TOTP → console 2FA step | all | dynamic | no | M0 done |
| `/buyer` | Buyer portal | WF-110, 111, 114, 115 (shell) | workspace:buyer | buyer company members | dynamic | no | M0 shell; dashboard placeholder (M4) |
| `/buyer/[...rest]` | Buyer portal | WF-122 (in-portal 404) | workspace:buyer | buyer company members | dynamic | no | M0 done |
| `/supplier` | Supplier portal | WF-110, 111, 114, 115 (shell) | workspace:supplier | supplier company members | dynamic | no | M0 shell; dashboard placeholder (M1) |
| `/supplier/[...rest]` | Supplier portal | WF-122 | workspace:supplier | supplier company members | dynamic | no | M0 done |
| `/admin/sign-in` | Admin console | WF-056; `?step=two-factor` is WF-057 | public (outside the console guard) | staff | dynamic | no | M0 done |
| `/admin` | Admin console | WF-110, 115 (console shell) | workspace:admin (staff + TOTP) | 7 staff roles (`console.admin.access`; see QA-02) | dynamic | no | M0 shell; dashboard placeholder (M5) |
| `/admin/[...rest]` | Admin console | WF-122 (in-console 404) | workspace:admin | staff | dynamic | no | M0 done |
| `/support/sign-in` | Support console | WF-076 (+ WF-057 2FA step) | public | staff | dynamic | no | M0 done |
| `/support` | Support console | WF-110, 115 (console shell) | workspace:support (staff + TOTP) | staff (`console.support.access`) | dynamic | no | M0 shell; dashboard placeholder (M5) |
| `/support/[...rest]` | Support console | WF-122 | workspace:support | staff | dynamic | no | M0 done |
| `/maintenance` | System | WF-124 | public | all | dynamic (CFG-01 maintenance) | no | M0 done |
| any unknown path (`not-found.tsx`) | System | WF-122 | public | all | — | no (HTTP 404) | M0 done |
| error boundary (`error.tsx`, `global-error.tsx`) | System | WF-123 | — | all | — | — | M0 done |
| `/__styleguide` | Style guide | WF-125 | public; 404 when `APP_ENV=production` | all | dynamic | no | M0 done |
| `/__styleguide/components` | Style guide | WF-126, WF-117–121 | public; 404 in production | all | dynamic | no | M0 done |
| `/__styleguide/tables` | Style guide | WF-127 | public; 404 in production | all | dynamic | no | M0 done |
| `/__styleguide/skeletons` | Style guide | WF-128 | public; 404 in production | all | dynamic | no | M0 done |
| `/__test/error` | Test only | WF-123 (forced error) | exists only when `APP_ENV` is `test` or `development` (404 otherwise) | — | dynamic | no | M0 done |
| `/robots.txt` | System | — | public | — | dynamic | — | `Disallow: /` when noindex |

The style-guide folders are named `%5F%5Fstyleguide` and `%5F%5Ftest` on disk; the URLs are `/__styleguide` and `/__test`. Layouts: `(marketplace)/layout.tsx` (header, mega menu, search, footer), `auth/layout.tsx` (`noindex`), `buyer/`, `supplier/`, `admin/(console)/` and `support/(console)/layout.tsx` (guards + shells).

## API route handlers
API IDs are defined in `docs/API_INVENTORY.md` and `docs/api/openapi.yaml`. "Auth" is the `route()` wrapper's `auth` mode. `user` endpoints also apply ownership checks, and another tenant's resource returns 404.

| Method | Route | API ID | Auth | WF-IDs | Milestone | Status |
|---|---|---|---|---|---|---|
| GET | `/api/health` | HLTH-01 | public | WF-123, WF-124 | M0 | done |
| GET, POST | `/api/auth/[...all]` | AUTH-01 … AUTH-11 (Better Auth subset: sign-up, sign-in, sign-out, get-session, email OTP send/verify, request/reset password, 2FA enable, verify TOTP, verify backup code) | public / session per endpoint; staff without TOTP limited to enrolment and verification | WF-131, 132, 056, 057, 076, 115 | M0 | done |
| GET | `/api/v1/config` | CFG-01 | public | WF-110, 120, 124, 132 | M0 | done |
| GET | `/api/v1/categories` | CAT-01 | public | WF-110, 112 | M0 | done |
| GET | `/api/v1/me` | ME-01 | user (staff without TOTP allowed; reports `two_factor_required`) | WF-110, 111, 114, 115, 131 | M0 | done |
| PUT | `/api/v1/me/active-workspace` | ME-02 | user | WF-115 | M0 | done |
| POST | `/api/v1/onboarding/buyer` | ONB-01 | user | WF-132 | M0 | done |
| POST | `/api/v1/uploads` | UPL-01 | user | WF-120 | M0 | done |
| GET | `/api/v1/uploads` | UPL-03 | user | WF-120 | M0 | done |
| GET | `/api/v1/uploads/[uploadId]` | UPL-04 | user (owner or same company) | WF-120 | M0 | done |
| DELETE | `/api/v1/uploads/[uploadId]` | UPL-06 | user (owner or same company; unattached only) | WF-120 | M0 | done |
| POST | `/api/v1/uploads/[uploadId]/complete` | UPL-02 | user (owner or same company) | WF-120 | M0 | done |
| GET | `/api/v1/uploads/[uploadId]/content` | UPL-05 | user (owner or same company); 302 to a 5-minute URL; private access audited | WF-120 | M0 | done |
| PUT | `/api/v1/uploads/[uploadId]/local-content` | UPL-07 | upload-bound HMAC client token; development and test only (404 in production) | WF-120 | M0 | done |
| GET | `/api/v1/uploads/[uploadId]/local-content` | UPL-08 | signed GET token from UPL-05; development and test only | WF-120 | M0 | done |
| GET | `/api/v1/files/[uploadId]` | UPL-09 | public; only `visibility=public` and ready/attached files | WF-120 | M0 | done |
| GET | `/api/v1/notifications` | NTF-01 | user (own notifications only) | WF-114 | M0 | done |
| GET | `/api/v1/notifications/unread-count` | NTF-02 | user | WF-110, 114 | M0 | done |
| POST | `/api/v1/notifications/[notificationId]/read` | NTF-03 | user (another user's → 404) | WF-114 | M0 | done |
| POST | `/api/v1/notifications/read-all` | NTF-04 | user | WF-114 | M0 | done |

## Not yet implemented (planned)
- `/api/v1/admin/impersonation` (IMP-01..03): M1. A request today returns 404, which is tested.
- `/api/cron/*` jobs: M4 (D-26 scheduler).
- `/api/docs` rendered OpenAPI: planned (see `docs/API_REFERENCE.md`).
- `/search`, `/buyer/notifications` and every other screen route in `docs/WIREFRAME_INVENTORY.md` for M1–M5. Until then, the search overlay's submit (`/search?q=…`) lands on the 404 page, and so does the notification panel's "View All Notifications" link (QA-06).
