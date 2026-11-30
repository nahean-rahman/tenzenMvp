# API inventory
Owner: api-architect. One row per operation for all of V1 (M0–M5). The contract lives in [`docs/api/openapi.yaml`](api/openapi.yaml) (OpenAPI 3.1); conventions are in [`API_REFERENCE.md`](API_REFERENCE.md). `scripts/trace-check.mjs` reads the API ID, Milestone, Scope, Status and Tests columns of the table below, so keep the header exactly as it is and keep the table contiguous.

## How to read this table
- **Roles**: `public` (no session), `authenticated` (any signed-in user), `cron` (Vercel Cron with `CRON_SECRET`), `buyer:<role>` (buyer company role: owner, manager, viewer), `supplier:<role>` (owner, manager, sales, logistics, finance, viewer), `staff:<role>` (super_admin, verification, moderator, operations, finance, disputes, support), `test-support` (NON-PRODUCTION harness: `X-Test-Support-Secret` header equal to `TEST_SUPPORT_SECRET`, only when `APP_ENV` is test or staging, 404 otherwise). Source: spec 12; where this table and `ROLES_AND_PERMISSIONS.md` differ, the spec 12 permission key wins. The key each operation checks is `x-permission` in OpenAPI. Staff calls also require a 2FA-verified session.
- **Ownership rule**: the resource-ownership check the server runs after the role check. "Active … company" is the company of the caller's active workspace (`ME-02`). A failed ownership check returns 404, not 403.
- **Scope**: `in`; `proposed` = D-10 screen or proposed business rule behind a named feature flag (OpenAPI `x-feature-flag`; D-10 flags on in staging, other proposed flags off until founder approval, 404 while off); `test-only` = T1-01 e2e harness under `/api/test-support/*`, never served in production; `tracking-only` / `manual` = built only in the approved reduced form (D-01, D-02, D-03). No API exists for deferred screens WF-092, 093, 094, 096, 097, 104.
- **Idempotent**: `safe` (read), `yes` (naturally idempotent PUT/DELETE or set-style POST), `key-required` (`Idempotency-Key` header mandatory: orders, quotations, settlements, invoices, refunds, shipments), `key-optional`, `guarded` (state transition; a repeat returns 409 `invalid_state_transition`), `no`.
- **Audit**: `yes` = writes an AuditLog row (every state change); `yes (access)` / `yes (export)` = the read itself is logged; `no` = read or a per-user preference/read-receipt.
- **Status**: `todo` → `contract` (detailed in OpenAPI) → `in-progress` → `done` (implemented, API test passing in this session; Tests lists the test file and name).
- **Detail level**: M0 and M1 operations are fully specified in OpenAPI now; M2–M5 operations are outlines that are detailed at the start of their milestone, before implementation.

## Counts
| Milestone | Operations |
|---|---|
| M0 | 30 |
| M1 | 116 |
| M2 | 45 |
| M3 | 63 |
| M4 | 56 |
| M5 | 99 |
| **Total** | **409** |

Scope split: in 351, proposed 41, test-only 5, tracking-only 5, manual 7. M1 = 97 rows at milestone start (94 + IMP-01..03, moved from M5) + 19 added on 30 Nov 2026 (TEAM-07..09, AUSR-10..13, ASUP-09, VCASE-13/14, FLAG-05/06, ACAT-08, HS-07, TSUP-01..05). M2 and M5 reflect the 29 Nov moves (NPREF-01/02, RTKT-01..04 → M2; IMP-01..03 → M1).

## Domains (row order of the table)
| Domain (OpenAPI tag) | API ID prefixes | Milestones | Operations |
|---|---|---|---|
| Platform | HLTH, CFG | M0 | 2 |
| Auth | AUTH | M0, M2 | 15 |
| Me | ME | M0, M2 | 3 |
| Onboarding | ONB | M0 | 1 |
| Uploads | UPL | M0 | 9 |
| Notifications | NTF, NPREF | M0, M5 | 6 |
| Categories | CAT | M0, M1 | 2 |
| Supplier onboarding | SONB | M1 | 4 |
| Supplier company | SUP | M1 | 5 |
| Supplier team | TEAM | M1 | 9 |
| Supplier verification | VER, VPOL | M1 | 6 |
| Supplier products | PRD | M1 | 16 |
| HS codes | HS | M1 | 7 |
| Admin users | AUSR | M1 | 13 |
| Admin suppliers | ASUP | M1 | 9 |
| Verification console | VCASE, FLAG | M1 | 20 |
| Moderation | MOD | M1 | 9 |
| Category admin | ACAT | M1 | 8 |
| Cron | CRON | M1, M3, M4, M5 | 8 |
| Catalog | CATL, SRCH, FX | M2 | 11 |
| Saved and recent | SAVE, RECV | M2 | 9 |
| Buyer account | BUY, BTEAM | M2 | 11 |
| Help and contact | HELP, CONT | M2 | 3 |
| Inquiries | INQ, SINQ | M3, M4 | 18 |
| RFQs | RFQ, SRFQ | M3 | 15 |
| Quotations | BQT, SQT | M3 | 18 |
| Trade monitoring | ATRD | M3 | 11 |
| Orders | ORD, BDASH, SORD | M4 | 25 |
| Shipments | BSHP, CARR, SSHP | M4 | 10 |
| Order operations | AORD, ASHP | M4 | 18 |
| Finance | PAY, STL, INV, SFIN, FX | M5 | 32 |
| Disputes | DSP, ADSP, NTPL | M5 | 22 |
| Support | TKT, RTKT, SLA, SSET | M5 | 29 |
| Knowledge base | KB | M5 | 11 |
| Admin system | ADASH, AUD, SET, IMP | M1, M5 | 9 |
| Test support (non-production) | TSUP | M1 | 5 |

## Operations
| API ID | Method | Path | Milestone | Scope | Roles | Ownership rule | WF-IDs | Entities | Idempotent | Audit | Status | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| HLTH-01 | GET | `/api/health` | M0 | in | public | none (public resource) | WF-123, WF-124 | — | safe | no | done | tests/api/health.api.test.ts |
| CFG-01 | GET | `/api/v1/config` | M0 | in | public | none (public resource) | WF-110, WF-120, WF-124, WF-132 | SystemSetting | safe | no | done | tests/api/config-categories.api.test.ts ("CFG-01 public config") |
| AUTH-01 | POST | `/api/auth/sign-up/email` | M0 | in | public | none (public resource) | WF-132, WF-031 | User, Session | no | yes | done | tests/api/auth.api.test.ts ("sign-up → e-mailed 6-digit code → verify → sign-in", "answers a duplicate email with 200 and sends no code") |
| AUTH-02 | POST | `/api/auth/sign-in/email` | M0 | in | public | none (public resource) | WF-131, WF-056, WF-076 | User, Session | no | yes | done | tests/api/auth.api.test.ts ("sign-in rules"); tests/api/staff-2fa.api.test.ts ("staff console sign-in refuses non-staff accounts", "staff 2FA is mandatory") |
| AUTH-03 | POST | `/api/auth/sign-out` | M0 | in | authenticated | session user only (resource is the caller) | WF-115 | Session | yes | yes | done | tests/api/auth.api.test.ts ("signs out and audits it") |
| AUTH-04 | GET | `/api/auth/get-session` | M0 | in | public | session user only (resource is the caller) | WF-110, WF-115 | Session | safe | no | done | tests/api/staff-2fa.api.test.ts ("staff idle timeout") |
| AUTH-05 | POST | `/api/auth/email-otp/send-verification-otp` | M0 | in | public | none (public resource) | WF-132 | User | no | no | done | tests/api/auth.api.test.ts ("enforces the 60 s resend cooldown") |
| AUTH-06 | POST | `/api/auth/email-otp/verify-email` | M0 | in | public | none (public resource) | WF-132 | User | no | yes | done | tests/api/auth.api.test.ts ("runs end to end and writes audit rows") |
| AUTH-07 | POST | `/api/auth/request-password-reset` | M0 | in | public | none (public resource) | WF-131, WF-056 | User | no | yes | done | tests/api/auth.api.test.ts ("password reset") |
| AUTH-08 | POST | `/api/auth/reset-password` | M0 | in | public | none (public resource) | WF-131, WF-056 | User, Session | no | yes | done | tests/api/auth.api.test.ts ("password reset") |
| AUTH-09 | POST | `/api/auth/two-factor/enable` | M0 | in | authenticated | session user only (resource is the caller) | WF-057, WF-029 | User | no | yes | done | tests/api/staff-2fa.api.test.ts ("staff 2FA is mandatory") |
| AUTH-10 | POST | `/api/auth/two-factor/verify-totp` | M0 | in | public | session user only (resource is the caller) | WF-057, WF-131 | User, Session | no | yes | done | tests/api/staff-2fa.api.test.ts ("staff 2FA is mandatory") |
| AUTH-11 | POST | `/api/auth/two-factor/verify-backup-code` | M0 | in | public | session user only (resource is the caller) | WF-057, WF-131 | User, Session | no | yes | done | tests/api/staff-2fa.api.test.ts ("accepts a single-use backup code") |
| AUTH-12 | POST | `/api/auth/change-password` | M2 | in | authenticated | session user only (resource is the caller) | WF-029, WF-055 | User, Session | no | yes | todo |  |
| AUTH-13 | GET | `/api/auth/list-sessions` | M2 | in | authenticated | session user only (resource is the caller) | WF-029 | Session | safe | no | todo |  |
| AUTH-14 | POST | `/api/auth/revoke-session` | M2 | in | authenticated | session user only (resource is the caller) | WF-029 | Session | yes | yes | todo |  |
| AUTH-15 | POST | `/api/auth/two-factor/disable` | M2 | in | buyer:owner,manager,viewer; supplier:owner,manager,sales,logistics,finance,viewer | session user only (resource is the caller) | WF-029 | User | no | yes | todo |  |
| ME-01 | GET | `/api/v1/me` | M0 | in | authenticated | session user only (resource is the caller) | WF-110, WF-111, WF-114, WF-115, WF-131 | User, Membership, StaffRole | safe | no | done | tests/api/me-onboarding.api.test.ts ("ME-01 workspaces"); tests/api/staff-2fa.api.test.ts |
| ME-02 | PUT | `/api/v1/me/active-workspace` | M0 | in | authenticated | workspace key must be one of the caller's own workspaces | WF-115 | Session | yes | yes | done | tests/api/me-onboarding.api.test.ts ("switches only between them") |
| ME-03 | PATCH | `/api/v1/me` | M2 | in | authenticated | session user only (resource is the caller) | WF-029, WF-055 | User | yes | yes | todo |  |
| ONB-01 | POST | `/api/v1/onboarding/buyer` | M0 | in | authenticated | caller has no buyer membership yet; caller becomes owner | WF-132 | BuyerCompany, Membership | key-optional | yes | done | tests/api/me-onboarding.api.test.ts ("ONB-01 buyer onboarding") |
| UPL-01 | POST | `/api/v1/uploads` | M0 | in | authenticated | caller becomes upload owner; purpose must be allowed for caller workspace | WF-120 | Upload | key-optional | no | done | tests/api/uploads.api.test.ts ("upload lifecycle", "rejects oversize") |
| UPL-02 | POST | `/api/v1/uploads/{uploadId}/complete` | M0 | in | authenticated | upload.owner_user_id = caller (or upload.company_id = caller active company) | WF-120 | Upload | guarded | yes | done | tests/api/uploads.api.test.ts ("upload lifecycle", "rejects a MIME spoof") |
| UPL-03 | GET | `/api/v1/uploads` | M0 | in | authenticated | upload.owner_user_id = caller (or upload.company_id = caller active company) | WF-120 | Upload | safe | no | done | tests/api/uploads.api.test.ts ("upload lifecycle", "cross-tenant access") |
| UPL-04 | GET | `/api/v1/uploads/{uploadId}` | M0 | in | authenticated | upload.owner_user_id = caller (or upload.company_id = caller active company) | WF-120 | Upload | safe | no | done | tests/api/uploads.api.test.ts ("cross-tenant access") |
| UPL-05 | GET | `/api/v1/uploads/{uploadId}/content` | M0 | in | authenticated | upload.owner_user_id = caller (or upload.company_id = caller active company); or caller may read the entity the upload is attached to | WF-120 | Upload | safe | yes (access to private purposes) | done | tests/api/uploads.api.test.ts ("upload lifecycle", "cross-tenant access") |
| UPL-06 | DELETE | `/api/v1/uploads/{uploadId}` | M0 | in | authenticated | upload.owner_user_id = caller (or upload.company_id = caller active company); only while not attached | WF-120 | Upload | yes | yes | done | tests/api/uploads.api.test.ts ("upload lifecycle", "cross-tenant access") |
| UPL-07 | PUT | `/api/v1/uploads/{uploadId}/local-content` | M0 | in | public | signed client token bound to this upload (issued to its owner by UPL-01); development and test only (404 in production) | WF-120 | Upload | yes | no | done | tests/api/uploads.api.test.ts ("PUT needs this upload's client token", "upload lifecycle") |
| UPL-08 | GET | `/api/v1/uploads/{uploadId}/local-content` | M0 | in | public | signed token bound to this upload (issued by UPL-05 after its ownership check); development and test only (404 in production) | WF-120 | Upload | safe | no | done | tests/api/uploads.api.test.ts ("GET serves bytes only for a valid, unexpired token", "upload lifecycle") |
| UPL-09 | GET | `/api/v1/files/{uploadId}` | M0 | in | public | none (public resource; only ready files with public visibility) | WF-120 | Upload | safe | no | done | tests/api/uploads.api.test.ts ("serves only ready public files", "cross-tenant access") |
| NTF-01 | GET | `/api/v1/notifications` | M0 | in | authenticated | notification.user_id = caller | WF-114, WF-055 | Notification | safe | no | done | tests/api/notifications.api.test.ts |
| NTF-02 | GET | `/api/v1/notifications/unread-count` | M0 | in | authenticated | notification.user_id = caller | WF-110, WF-114 | Notification | safe | no | done | tests/api/notifications.api.test.ts |
| NTF-03 | POST | `/api/v1/notifications/{notificationId}/read` | M0 | in | authenticated | notification.user_id = caller | WF-114 | Notification | yes | no | done | tests/api/notifications.api.test.ts ("cannot read or mark another user's notification") |
| NTF-04 | POST | `/api/v1/notifications/read-all` | M0 | in | authenticated | notification.user_id = caller | WF-114 | Notification | yes | no | done | tests/api/notifications.api.test.ts |
| NPREF-01 | GET | `/api/v1/me/notification-preferences` | M2 | in | authenticated | session user only (resource is the caller) | WF-055, WF-029 | NotificationPreference | safe | no | todo |  |
| NPREF-02 | PUT | `/api/v1/me/notification-preferences` | M2 | in | authenticated | session user only (resource is the caller) | WF-055, WF-029 | NotificationPreference | yes | yes | todo |  |
| CAT-01 | GET | `/api/v1/categories` | M0 | in | public | none (public resource) | WF-110, WF-112, WF-001 | Category | safe | no | done | tests/api/config-categories.api.test.ts ("CAT-01 category tree") |
| CAT-02 | GET | `/api/v1/categories/{categoryKey}` | M1 | in | public | none (public resource) | WF-040, WF-041, WF-002 | Category, CategoryAttribute | safe | no | todo |  |
| SONB-01 | POST | `/api/v1/onboarding/supplier` | M1 | in | authenticated | caller has verified email and no supplier membership; caller becomes owner | WF-031 | SupplierCompany, Membership, VerificationCase | key-optional | yes | todo |  |
| SONB-02 | GET | `/api/v1/onboarding/supplier` | M1 | in | supplier:owner | caller's supplier company in onboarding | WF-031, WF-032, WF-033 | SupplierCompany | safe | no | todo |  |
| SONB-03 | PATCH | `/api/v1/onboarding/supplier` | M1 | in | supplier:owner | caller's supplier company in onboarding; body `version` (ADR-005) | WF-031, WF-032, WF-033 | SupplierCompany, SupplierBankAccount | yes | yes | todo |  |
| SONB-04 | POST | `/api/v1/onboarding/supplier/complete` | M1 | in | supplier:owner | caller's supplier company in onboarding | WF-033 | SupplierCompany, VerificationCase | guarded | yes | todo |  |
| SUP-01 | GET | `/api/v1/supplier/company` | M1 | in | supplier:owner,manager,sales,logistics,finance,viewer | caller's active supplier membership company = target supplier company | WF-036, WF-035 | SupplierCompany | safe | no | todo |  |
| SUP-02 | PATCH | `/api/v1/supplier/company` | M1 | in | supplier:owner,manager | caller's active supplier membership company = target supplier company; legal fields (legalName, legal.*) need `supplier.company.legal.manage` (Owner only, 403 otherwise) and are locked while the case is in review; body `version` (ADR-005) | WF-036 | SupplierCompany | yes | yes | todo |  |
| SUP-03 | GET | `/api/v1/supplier/company/bank-account` | M1 | in | supplier:owner,finance | caller's active supplier membership company = target supplier company (D-25 J4: Owner + Finance only) | WF-032, WF-053 | SupplierBankAccount | safe | yes (access) | todo |  |
| SUP-04 | PUT | `/api/v1/supplier/company/bank-account` | M1 | in | supplier:owner,finance | caller's active supplier membership company = target supplier company (D-25 J4) | WF-032 | SupplierBankAccount | yes | yes | todo |  |
| SUP-05 | GET | `/api/v1/supplier/dashboard` | M1 | in | supplier:owner,manager,sales,logistics,finance,viewer | caller's active supplier membership company = target supplier company; finance tiles masked for roles without finance access | WF-035 | SupplierCompany, Product, VerificationCase | safe | no | todo |  |
| TEAM-01 | GET | `/api/v1/supplier/team` | M1 | in | supplier:owner | membership.company_id = caller's active supplier company; caller is owner | WF-037 | Membership, Invitation | safe | no | todo |  |
| TEAM-02 | POST | `/api/v1/supplier/team/invitations` | M1 | in | supplier:owner | membership.company_id = caller's active supplier company; caller is owner | WF-037 | Invitation | key-optional | yes | todo |  |
| TEAM-03 | PATCH | `/api/v1/supplier/team/members/{membershipId}` | M1 | in | supplier:owner | membership.company_id = caller's active supplier company; caller is owner | WF-037 | Membership | yes | yes | todo |  |
| TEAM-04 | DELETE | `/api/v1/supplier/team/members/{membershipId}` | M1 | in | supplier:owner | membership.company_id = caller's active supplier company; caller is owner; last owner cannot be removed | WF-037 | Membership | yes | yes | todo |  |
| TEAM-05 | DELETE | `/api/v1/supplier/team/invitations/{invitationId}` | M1 | in | supplier:owner | invitation.company_id = caller's active supplier company | WF-037 | Invitation | yes | yes | todo |  |
| TEAM-07 | POST | `/api/v1/supplier/team/invitations/{invitationId}/resend` | M1 | in | supplier:owner | invitation.company_id = caller's active supplier company; pending or expired only | WF-037 | Invitation | no | yes | todo |  |
| TEAM-06 | POST | `/api/v1/invitations/accept` | M1 | in | authenticated | invitation.email = caller verified email; token valid and pending | WF-037, WF-029, WF-059 | Invitation, Membership, StaffRole | guarded | yes | todo |  |
| TEAM-08 | POST | `/api/v1/invitations/lookup` | M1 | in | public | possession of a valid invitation token (token hash match); no session | WF-037, WF-059, WF-131 | Invitation | safe | no | todo |  |
| TEAM-09 | POST | `/api/v1/invitations/register` | M1 | in | public | possession of a valid pending invitation token; account created for invitation.email only | WF-037, WF-059, WF-131, WF-132 | User, Invitation, Membership, StaffRole | guarded | yes | todo |  |
| VER-01 | GET | `/api/v1/supplier/verification` | M1 | in | supplier:owner,manager,sales,logistics,finance,viewer | caller's active supplier membership company = target supplier company | WF-034, WF-087 | VerificationCase, Document | safe | no | todo |  |
| VER-02 | POST | `/api/v1/supplier/verification/documents` | M1 | in | supplier:owner,manager | caller's active supplier membership company = target supplier company; upload owned by caller | WF-034, WF-032 | Document, Upload | key-optional | yes | todo |  |
| VER-03 | PUT | `/api/v1/supplier/verification/documents/{documentId}` | M1 | in | supplier:owner,manager | document.owner = caller's active supplier company | WF-034, WF-087 | Document, Upload | yes | yes | todo |  |
| VER-04 | DELETE | `/api/v1/supplier/verification/documents/{documentId}` | M1 | in | supplier:owner,manager | document.owner = caller's active supplier company; not approved; case not in review | WF-034 | Document | yes | yes | todo |  |
| VER-05 | POST | `/api/v1/supplier/verification/submit` | M1 | in | supplier:owner | caller's active supplier membership company = target supplier company (`supplier.verification.submit`, Owner only); also the WF-036 "Submit profile for review" action (no SUP-06) | WF-034, WF-087 | VerificationCase | guarded | yes | todo |  |
| VPOL-01 | GET | `/api/v1/verification/criteria` | M1 | in | public | none (public resource) | WF-089, WF-034 | SystemSetting | safe | no | todo |  |
| PRD-01 | GET | `/api/v1/supplier/products` | M1 | in | supplier:owner,manager,sales,logistics,finance,viewer | caller's active supplier membership owns product.supplier_id | WF-038 | Product | safe | no | todo |  |
| PRD-02 | POST | `/api/v1/supplier/products` | M1 | in | supplier:owner,manager,sales | product.supplier_id := caller's active supplier company | WF-040 | Product | key-optional | yes | todo |  |
| PRD-03 | GET | `/api/v1/supplier/products/{productId}` | M1 | in | supplier:owner,manager,sales,logistics,finance,viewer | caller's active supplier membership owns product.supplier_id | WF-039, WF-041 | Product, ProductRevision | safe | no | todo |  |
| PRD-04 | PATCH | `/api/v1/supplier/products/{productId}` | M1 | in | supplier:owner,manager,sales | caller's active supplier membership owns product.supplier_id; body `version` (ADR-005) | WF-041 | Product, ProductRevision | yes | yes | todo |  |
| PRD-05 | POST | `/api/v1/supplier/products/{productId}/submit` | M1 | in | supplier:owner,manager,sales | caller's active supplier membership owns product.supplier_id | WF-040, WF-041, WF-038 | Product, ProductRevision | guarded | yes | todo |  |
| PRD-06 | POST | `/api/v1/supplier/products/{productId}/archive` | M1 | in | supplier:owner,manager | caller's active supplier membership owns product.supplier_id | WF-038, WF-039 | Product | guarded | yes | todo |  |
| PRD-07 | POST | `/api/v1/supplier/products/{productId}/unarchive` | M1 | in | supplier:owner,manager | caller's active supplier membership owns product.supplier_id | WF-038 | Product | guarded | yes | todo |  |
| PRD-08 | DELETE | `/api/v1/supplier/products/{productId}` | M1 | in | supplier:owner,manager | caller's active supplier membership owns product.supplier_id; drafts only | WF-038 | Product | yes | yes | todo |  |
| PRD-09 | POST | `/api/v1/supplier/products/{productId}/duplicate` | M1 | in | supplier:owner,manager,sales | caller's active supplier membership owns product.supplier_id | WF-038 | Product | key-optional | yes | todo |  |
| PRD-10 | GET | `/api/v1/supplier/products/{productId}/history` | M1 | in | supplier:owner,manager,sales,logistics,finance,viewer | caller's active supplier membership owns product.supplier_id | WF-039, WF-038 | ProductRevision, AuditLog | safe | no | todo |  |
| PRD-11 | POST | `/api/v1/supplier/products/bulk` | M1 | in | supplier:owner,manager | caller's active supplier membership owns product.supplier_id for every id | WF-038 | Product | guarded | yes | todo |  |
| PRD-12 | POST | `/api/v1/supplier/product-imports` | M1 | proposed | supplier:owner,manager | caller's active supplier membership company = target supplier company; upload owned by caller | WF-042 | ProductImport, Upload | key-optional | yes | todo |  |
| PRD-13 | GET | `/api/v1/supplier/product-imports/{importId}` | M1 | proposed | supplier:owner,manager | import.supplier_id = caller's active supplier company | WF-042 | ProductImport | safe | no | todo |  |
| PRD-14 | POST | `/api/v1/supplier/product-imports/{importId}/commit` | M1 | proposed | supplier:owner,manager | import.supplier_id = caller's active supplier company | WF-042 | ProductImport, Product | key-optional | yes | todo |  |
| PRD-15 | GET | `/api/v1/supplier/product-import-template` | M1 | proposed | supplier:owner,manager | caller's active supplier membership company = target supplier company | WF-042 | — | safe | no | todo |  |
| PRD-16 | POST | `/api/v1/supplier/products/{productId}/appeals` | M1 | proposed | supplier:owner,manager,sales | caller's active supplier membership owns product.supplier_id; product rejected | WF-043 | ModerationAppeal | key-optional | yes | todo |  |
| HS-06 | GET | `/api/v1/hs-codes` | M1 | proposed | supplier:owner,manager,sales,logistics,finance,viewer | none (public resource) | WF-040, WF-041, WF-066 | HsCode | safe | no | todo |  |
| HS-01 | GET | `/api/v1/admin/hs-codes` | M1 | proposed | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-066 | HsCode | safe | no | todo |  |
| HS-02 | POST | `/api/v1/admin/hs-codes` | M1 | proposed | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-066 | HsCode | key-optional | yes | todo |  |
| HS-03 | PATCH | `/api/v1/admin/hs-codes/{hsCodeId}` | M1 | proposed | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-066 | HsCode | yes | yes | todo |  |
| HS-04 | DELETE | `/api/v1/admin/hs-codes/{hsCodeId}` | M1 | proposed | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-066 | HsCode | yes | yes | todo |  |
| HS-05 | PUT | `/api/v1/admin/categories/{categoryId}/hs-codes` | M1 | proposed | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-066 | HsCode, Category | yes | yes | todo |  |
| HS-07 | POST | `/api/v1/admin/hs-codes/import` | M1 | proposed | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-066 | HsCode, CategoryHsCode | key-optional | yes | todo |  |
| AUSR-01 | GET | `/api/v1/admin/users` | M1 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-059 | User, Membership, StaffRole | safe | no | todo |  |
| AUSR-02 | GET | `/api/v1/admin/users/{userId}` | M1 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-060 | User, Membership, Session, AuditLog | safe | no | todo |  |
| AUSR-03 | POST | `/api/v1/admin/users/{userId}/suspend` | M1 | in | staff:super_admin,operations | staff role check only (cross-tenant console); not self; not last super_admin | WF-060, WF-059 | User, Session | guarded | yes | todo |  |
| AUSR-04 | POST | `/api/v1/admin/users/{userId}/reactivate` | M1 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-060 | User | guarded | yes | todo |  |
| AUSR-05 | POST | `/api/v1/admin/users/{userId}/reset-access` | M1 | in | staff:super_admin,operations,support | staff role check only (cross-tenant console); support may only send a reset link | WF-060 | User, Session | no | yes | todo |  |
| AUSR-06 | PUT | `/api/v1/admin/users/{userId}/staff-roles` | M1 | in | staff:super_admin | staff role check only (cross-tenant console); target is staff; keeps at least one super_admin | WF-060 | StaffRole | yes | yes | todo |  |
| AUSR-07 | GET | `/api/v1/admin/users/export` | M1 | in | staff:super_admin | staff role check only (cross-tenant console) | WF-059 | User | safe | yes (export) | todo |  |
| AUSR-08 | POST | `/api/v1/admin/users/bulk-suspend` | M1 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-059 | User, Session | guarded | yes | todo |  |
| AUSR-09 | POST | `/api/v1/admin/staff-invitations` | M1 | in | staff:super_admin | staff role check only (cross-tenant console) | WF-059 | Invitation, StaffRole | key-optional | yes | todo |  |
| AUSR-10 | POST | `/api/v1/admin/users/{userId}/deactivate` | M1 | in | staff:super_admin | staff role check only (cross-tenant console); target is staff; not self; not the last active super_admin | WF-059, WF-060 | User, Session | guarded | yes | todo |  |
| AUSR-11 | GET | `/api/v1/admin/staff-invitations` | M1 | in | staff:super_admin | staff role check only (cross-tenant console); staff invitations only | WF-059 | Invitation | safe | no | todo |  |
| AUSR-12 | DELETE | `/api/v1/admin/staff-invitations/{invitationId}` | M1 | in | staff:super_admin | staff role check only (cross-tenant console); invitation.kind = staff | WF-059 | Invitation | yes | yes | todo |  |
| AUSR-13 | POST | `/api/v1/admin/staff-invitations/{invitationId}/resend` | M1 | in | staff:super_admin | staff role check only (cross-tenant console); invitation.kind = staff; pending or expired only | WF-059 | Invitation | no | yes | todo |  |
| ASUP-01 | GET | `/api/v1/admin/suppliers` | M1 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-061 | SupplierCompany | safe | no | todo |  |
| ASUP-02 | GET | `/api/v1/admin/suppliers/{supplierId}` | M1 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console); bank last4 only for super_admin/finance | WF-061, WF-062 | SupplierCompany, VerificationCase, Membership | safe | no | todo |  |
| ASUP-03 | POST | `/api/v1/admin/suppliers/{supplierId}/suspend` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-061 | SupplierCompany, Product | guarded | yes | todo |  |
| ASUP-04 | POST | `/api/v1/admin/suppliers/{supplierId}/reactivate` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-061 | SupplierCompany | guarded | yes | todo |  |
| ASUP-05 | PUT | `/api/v1/admin/suppliers/{supplierId}/verification-level` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-061, WF-086 | SupplierCompany | yes | yes | todo |  |
| ASUP-06 | GET | `/api/v1/admin/suppliers/{supplierId}/notes` | M1 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-061 | InternalNote | safe | no | todo |  |
| ASUP-07 | POST | `/api/v1/admin/suppliers/{supplierId}/notes` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-061 | InternalNote | key-optional | yes | todo |  |
| ASUP-08 | GET | `/api/v1/admin/suppliers/{supplierId}/activity` | M1 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-061 | AuditLog | safe | no | todo |  |
| ASUP-09 | GET | `/api/v1/admin/suppliers/export` | M1 | proposed | staff:super_admin | staff role check only (cross-tenant console); `FF_EXTRA_EXPORTS` (BR-ADM-11, B-53; off) | WF-061 | SupplierCompany | safe | yes (export) | todo |  |
| VCASE-01 | GET | `/api/v1/admin/verification/dashboard` | M1 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-085 | VerificationCase, Document | safe | no | todo |  |
| VCASE-02 | GET | `/api/v1/admin/verification/cases` | M1 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-085, WF-062 | VerificationCase | safe | no | todo |  |
| VCASE-03 | GET | `/api/v1/admin/verification/cases/{caseId}` | M1 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-062, WF-086 | VerificationCase, Document, SupplierCompany | safe | no | todo |  |
| VCASE-04 | POST | `/api/v1/admin/verification/cases/{caseId}/assign` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console); assignee holds verification or super_admin | WF-062, WF-086 | VerificationCase | guarded | yes | todo |  |
| VCASE-05 | POST | `/api/v1/admin/verification/cases/{caseId}/documents/{documentId}/decision` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console); document belongs to case supplier | WF-062, WF-086 | Document | guarded | yes | todo |  |
| VCASE-06 | POST | `/api/v1/admin/verification/cases/{caseId}/request-info` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-062, WF-086, WF-061 | VerificationCase | guarded | yes | todo |  |
| VCASE-07 | POST | `/api/v1/admin/verification/cases/{caseId}/approve` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-062, WF-086, WF-061 | VerificationCase, SupplierCompany | guarded | yes | todo |  |
| VCASE-08 | POST | `/api/v1/admin/verification/cases/{caseId}/reject` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-062, WF-086, WF-061 | VerificationCase | guarded | yes | todo |  |
| VCASE-09 | POST | `/api/v1/admin/verification/cases/{caseId}/escalate` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-062, WF-086 | VerificationCase | guarded | yes | todo |  |
| VCASE-10 | POST | `/api/v1/admin/verification/cases/{caseId}/notes` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-086 | InternalNote | key-optional | yes | todo |  |
| VCASE-11 | GET | `/api/v1/admin/verification/cases/{caseId}/history` | M1 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-062, WF-086, WF-088 | AuditLog | safe | no | todo |  |
| VCASE-12 | GET | `/api/v1/admin/verification/documents` | M1 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-085 | Document | safe | no | todo |  |
| VCASE-13 | GET | `/api/v1/admin/verification/audit` | M1 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console); verification entity types only | WF-088, WF-085 | AuditLog, SupplierCompany, VerificationCase, Document | safe | no | todo |  |
| VCASE-14 | GET | `/api/v1/admin/verification/audit/export` | M1 | proposed | staff:super_admin | staff role check only (cross-tenant console); `admin.audit.export`; `FF_EXTRA_EXPORTS` (B-38; off) | WF-088 | AuditLog | safe | yes (export) | todo |  |
| FLAG-01 | GET | `/api/v1/admin/flag-rules` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-090 | FlagRule | safe | no | todo |  |
| FLAG-02 | POST | `/api/v1/admin/flag-rules` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-090 | FlagRule | key-optional | yes | todo |  |
| FLAG-03 | PATCH | `/api/v1/admin/flag-rules/{ruleId}` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-090 | FlagRule | yes | yes | todo |  |
| FLAG-04 | DELETE | `/api/v1/admin/flag-rules/{ruleId}` | M1 | in | staff:super_admin,verification | staff role check only (cross-tenant console) | WF-090 | FlagRule | yes | yes | todo |  |
| FLAG-05 | POST | `/api/v1/admin/flag-rules/dry-run` | M1 | proposed | staff:super_admin,verification | staff role check only (cross-tenant console); `FF_FLAG_RULE_EXTRAS` (BR-PRD-22, B-51; off) | WF-090 | FlagRule, Product, SupplierCompany | safe | no | todo |  |
| FLAG-06 | POST | `/api/v1/admin/flag-hits/{flagHitId}/resolve` | M1 | in | staff:super_admin,verification,moderator | staff role check only (cross-tenant console); product hits need `admin.moderation.decide`, supplier hits `admin.verification.review` | WF-064, WF-062, WF-086, WF-061 | FlagHit | guarded | yes | todo |  |
| MOD-01 | GET | `/api/v1/admin/moderation/queue` | M1 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-063 | Product, ProductRevision, FlagRule | safe | no | todo |  |
| MOD-02 | GET | `/api/v1/admin/moderation/products/{productId}` | M1 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-064 | Product, ProductRevision | safe | no | todo |  |
| MOD-03 | POST | `/api/v1/admin/moderation/products/{productId}/approve` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-064 | Product, ProductRevision | guarded | yes | todo |  |
| MOD-04 | POST | `/api/v1/admin/moderation/products/{productId}/reject` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-064 | Product, ProductRevision | guarded | yes | todo |  |
| MOD-05 | POST | `/api/v1/admin/moderation/products/{productId}/request-changes` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-064 | Product, ProductRevision | guarded | yes | todo |  |
| MOD-06 | PUT | `/api/v1/admin/moderation/products/{productId}/category` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console); body `version` (ADR-005) | WF-064 | Product | yes | yes | todo |  |
| MOD-07 | PUT | `/api/v1/admin/moderation/products/{productId}/featured` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-064 | Product | yes | yes | todo |  |
| MOD-08 | GET | `/api/v1/admin/moderation/appeals` | M1 | proposed | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-043, WF-063 | ModerationAppeal | safe | no | todo |  |
| MOD-09 | POST | `/api/v1/admin/moderation/appeals/{appealId}/decide` | M1 | proposed | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-043, WF-064 | ModerationAppeal, Product | guarded | yes | todo |  |
| ACAT-01 | GET | `/api/v1/admin/categories` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-065 | Category, CategoryAttribute | safe | no | todo |  |
| ACAT-02 | POST | `/api/v1/admin/categories` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-065 | Category | key-optional | yes | todo |  |
| ACAT-03 | PATCH | `/api/v1/admin/categories/{categoryId}` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console); body `version` (ADR-005) | WF-065 | Category | yes | yes | todo |  |
| ACAT-04 | POST | `/api/v1/admin/categories/reorder` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-065 | Category | yes | yes | todo |  |
| ACAT-05 | POST | `/api/v1/admin/categories/{categoryId}/merge` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-065 | Category, Product | guarded | yes | todo |  |
| ACAT-06 | POST | `/api/v1/admin/categories/{categoryId}/archive` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console) | WF-065 | Category | guarded | yes | todo |  |
| ACAT-07 | PUT | `/api/v1/admin/categories/{categoryId}/attributes` | M1 | in | staff:super_admin,moderator | staff role check only (cross-tenant console); body `version` (ADR-005) | WF-065 | CategoryAttribute | yes | yes | todo |  |
| ACAT-08 | DELETE | `/api/v1/admin/categories/{categoryId}` | M1 | proposed | staff:super_admin,moderator | staff role check only (cross-tenant console); no products and no sub-categories; query `version` (ADR-005); `FF_CATEGORY_DELETE` (BR-CAT-05, B-52; off) | WF-065 | Category, CategoryAttribute | yes | yes | todo |  |
| CRON-01 | GET | `/api/cron/documents-expiry` | M1 | in | cron | Authorization: Bearer CRON_SECRET; no user context | WF-034, WF-085 | Document, Notification | yes | yes | todo |  |
| CRON-02 | GET | `/api/cron/quotations-expire` | M3 | in | cron | Authorization: Bearer CRON_SECRET; no user context | WF-048, WF-018 | Quotation | yes | yes | todo |  |
| CRON-03 | GET | `/api/cron/rfqs-expire` | M3 | in | cron | Authorization: Bearer CRON_SECRET; no user context | WF-016, WF-046 | RFQ | yes | yes | todo |  |
| CRON-04 | GET | `/api/cron/orders-auto-cancel` | M4 | in | cron | Authorization: Bearer CRON_SECRET; no user context | WF-049, WF-068 | Order | yes | yes | todo |  |
| CRON-05 | GET | `/api/cron/orders-auto-confirm` | M4 | in | cron | Authorization: Bearer CRON_SECRET; no user context | WF-026, WF-068 | Order | yes | yes | todo |  |
| CRON-06 | GET | `/api/cron/clearance-eligibility` | M5 | in | cron | Authorization: Bearer CRON_SECRET; no user context | WF-071, WF-053 | Payment, Order | yes | yes | todo |  |
| CRON-07 | GET | `/api/cron/ticket-sla` | M5 | in | cron | Authorization: Bearer CRON_SECRET; no user context | WF-078, WF-081 | Ticket | yes | yes | todo |  |
| CRON-08 | GET | `/api/cron/disputes-auto-close` | M5 | in | cron | Authorization: Bearer CRON_SECRET; no user context | WF-073 | Dispute | yes | yes | todo |  |
| CATL-01 | GET | `/api/v1/catalog/home` | M2 | in | public | none (public resource) | WF-001 | Category, Product, SupplierCompany | safe | no | todo |  |
| CATL-02 | GET | `/api/v1/catalog/products` | M2 | in | public | none (public resource); approved products of active suppliers only | WF-002, WF-003, WF-004, WF-005 | Product | safe | no | todo |  |
| CATL-03 | GET | `/api/v1/catalog/products/{productId}` | M2 | in | public | none (public resource) | WF-006, WF-007 | Product, SupplierCompany | safe | no | todo |  |
| CATL-04 | GET | `/api/v1/catalog/products/{productId}/related` | M2 | in | public | none (public resource) | WF-006 | Product | safe | no | todo |  |
| CATL-05 | GET | `/api/v1/catalog/suppliers` | M2 | in | public | none (public resource) | WF-008 | SupplierCompany | safe | no | todo |  |
| CATL-06 | GET | `/api/v1/catalog/suppliers/{supplierId}` | M2 | in | public | none (public resource); contact info only per contact_visibility | WF-009 | SupplierCompany, Document | safe | no | todo |  |
| CATL-07 | GET | `/api/v1/catalog/suppliers/{supplierId}/products` | M2 | in | public | none (public resource) | WF-009 | Product | safe | no | todo |  |
| CATL-08 | GET | `/api/v1/catalog/collections/{slug}` | M2 | proposed | public | none (public resource) | WF-010 | Collection, Product | safe | no | todo |  |
| CATL-09 | GET | `/api/v1/catalog/featured-suppliers` | M2 | proposed | public | none (public resource) | WF-011 | SupplierCompany | safe | no | todo |  |
| SRCH-01 | GET | `/api/v1/search/suggest` | M2 | in | public | none (public resource) | WF-113, WF-110 | Product, SupplierCompany, Category | safe | no | todo |  |
| FX-01 | GET | `/api/v1/fx-rates` | M2 | in | public | none (public resource) | WF-110, WF-006, WF-029 | FxRate | safe | no | todo |  |
| SAVE-01 | GET | `/api/v1/me/saved-items` | M2 | in | authenticated | saved_item.user_id = caller | WF-012, WF-029 | SavedItem | safe | no | todo |  |
| SAVE-02 | POST | `/api/v1/me/saved-items` | M2 | in | authenticated | saved_item.user_id := caller | WF-012, WF-005, WF-006, WF-009 | SavedItem | yes | no | todo |  |
| SAVE-03 | DELETE | `/api/v1/me/saved-items/{savedItemId}` | M2 | in | authenticated | saved_item.user_id = caller | WF-012 | SavedItem | yes | no | todo |  |
| SAVE-04 | GET | `/api/v1/me/saved-searches` | M2 | proposed | authenticated | saved_search.user_id = caller | WF-013 | SavedSearch | safe | no | todo |  |
| SAVE-05 | POST | `/api/v1/me/saved-searches` | M2 | proposed | authenticated | saved_search.user_id := caller | WF-013, WF-003 | SavedSearch | key-optional | no | todo |  |
| SAVE-06 | PATCH | `/api/v1/me/saved-searches/{savedSearchId}` | M2 | proposed | authenticated | saved_search.user_id = caller | WF-013 | SavedSearch | yes | no | todo |  |
| SAVE-07 | DELETE | `/api/v1/me/saved-searches/{savedSearchId}` | M2 | proposed | authenticated | saved_search.user_id = caller | WF-013 | SavedSearch | yes | no | todo |  |
| RECV-01 | GET | `/api/v1/me/recently-viewed` | M2 | in | authenticated | recent_view.user_id = caller | WF-003, WF-004, WF-029 | RecentView | safe | no | todo |  |
| RECV-02 | POST | `/api/v1/me/recently-viewed` | M2 | in | authenticated | recent_view.user_id := caller | WF-006 | RecentView | yes | no | todo |  |
| BUY-01 | GET | `/api/v1/buyer/company` | M2 | in | buyer:owner,manager,viewer | caller's active buyer membership company = target buyer company | WF-029 | BuyerCompany | safe | no | todo |  |
| BUY-02 | PATCH | `/api/v1/buyer/company` | M2 | in | buyer:owner | caller's active buyer membership company = target buyer company | WF-029 | BuyerCompany | yes | yes | todo |  |
| BUY-03 | GET | `/api/v1/buyer/addresses` | M2 | in | buyer:owner,manager,viewer | address.buyer_company_id = caller's active buyer company | WF-029, WF-021 | Address | safe | no | todo |  |
| BUY-04 | POST | `/api/v1/buyer/addresses` | M2 | in | buyer:owner,manager | address.buyer_company_id := caller's active buyer company | WF-029 | Address | key-optional | yes | todo |  |
| BUY-05 | PATCH | `/api/v1/buyer/addresses/{addressId}` | M2 | in | buyer:owner,manager | address.buyer_company_id = caller's active buyer company | WF-029 | Address | yes | yes | todo |  |
| BUY-06 | DELETE | `/api/v1/buyer/addresses/{addressId}` | M2 | in | buyer:owner,manager | address.buyer_company_id = caller's active buyer company | WF-029 | Address | yes | yes | todo |  |
| BTEAM-01 | GET | `/api/v1/buyer/team` | M2 | in | buyer:owner,manager,viewer | caller's active buyer membership company = target buyer company | WF-029 | Membership, Invitation | safe | no | todo |  |
| BTEAM-02 | POST | `/api/v1/buyer/team/invitations` | M2 | in | buyer:owner | membership.company_id = caller's active buyer company; caller is owner | WF-029 | Invitation | key-optional | yes | todo |  |
| BTEAM-03 | PATCH | `/api/v1/buyer/team/members/{membershipId}` | M2 | in | buyer:owner | membership.company_id = caller's active buyer company; caller is owner | WF-029 | Membership | yes | yes | todo |  |
| BTEAM-04 | DELETE | `/api/v1/buyer/team/members/{membershipId}` | M2 | in | buyer:owner | membership.company_id = caller's active buyer company; caller is owner; last owner cannot be removed | WF-029 | Membership | yes | yes | todo |  |
| BTEAM-05 | DELETE | `/api/v1/buyer/team/invitations/{invitationId}` | M2 | in | buyer:owner | invitation.company_id = caller's active buyer company | WF-029 | Invitation | yes | yes | todo |  |
| HELP-01 | GET | `/api/v1/help/articles` | M2 | in | public | none (public resource); published articles only | WF-030 | KbArticle | safe | no | todo |  |
| HELP-02 | GET | `/api/v1/help/articles/{slug}` | M2 | in | public | none (public resource); published articles only | WF-030 | KbArticle | safe | no | todo |  |
| CONT-01 | POST | `/api/v1/contact-requests` | M2 | in | public | none (public resource) | WF-130, WF-030 | ContactRequest | key-optional | yes | todo |  |
| INQ-01 | POST | `/api/v1/buyer/inquiries` | M3 | in | buyer:owner,manager | inquiry.buyer_company_id := caller's active buyer company; supplier active | WF-006, WF-007, WF-009, WF-019 | Inquiry, Message | key-optional | yes | todo |  |
| INQ-02 | GET | `/api/v1/buyer/inquiries` | M3 | in | buyer:owner,manager,viewer | inquiry.buyer_company_id = caller's active buyer company | WF-019 | Inquiry | safe | no | todo |  |
| INQ-03 | GET | `/api/v1/buyer/inquiries/{inquiryId}` | M3 | in | buyer:owner,manager,viewer | inquiry.buyer_company_id = caller's active buyer company | WF-019 | Inquiry | safe | no | todo |  |
| INQ-04 | GET | `/api/v1/buyer/inquiries/{inquiryId}/messages` | M3 | in | buyer:owner,manager,viewer | inquiry.buyer_company_id = caller's active buyer company; internal notes never returned | WF-019 | Message | safe | no | todo |  |
| INQ-05 | POST | `/api/v1/buyer/inquiries/{inquiryId}/messages` | M3 | in | buyer:owner,manager | inquiry.buyer_company_id = caller's active buyer company | WF-019 | Message | key-optional | yes | todo |  |
| INQ-06 | POST | `/api/v1/buyer/inquiries/{inquiryId}/read` | M3 | in | buyer:owner,manager,viewer | inquiry.buyer_company_id = caller's active buyer company | WF-019 | Message | yes | no | todo |  |
| INQ-07 | POST | `/api/v1/buyer/inquiries/{inquiryId}/request-quotation` | M3 | in | buyer:owner,manager | inquiry.buyer_company_id = caller's active buyer company | WF-019 | Inquiry, Notification | guarded | yes | todo |  |
| INQ-08 | POST | `/api/v1/buyer/inquiries/{inquiryId}/convert-to-rfq` | M3 | in | buyer:owner,manager | inquiry.buyer_company_id = caller's active buyer company | WF-019, WF-014 | Inquiry, RFQ | key-optional | yes | todo |  |
| INQ-09 | POST | `/api/v1/buyer/inquiries/{inquiryId}/close` | M3 | in | buyer:owner,manager | inquiry.buyer_company_id = caller's active buyer company | WF-019 | Inquiry | guarded | yes | todo |  |
| INQ-10 | POST | `/api/v1/buyer/inquiries/{inquiryId}/report` | M3 | in | buyer:owner,manager | inquiry.buyer_company_id = caller's active buyer company | WF-019 | TradeFlag | key-optional | yes | todo |  |
| SINQ-01 | GET | `/api/v1/supplier/inquiries` | M3 | in | supplier:owner,manager,sales,logistics,viewer | inquiry.supplier_id = caller's active supplier company | WF-044 | Inquiry | safe | no | todo |  |
| SINQ-02 | GET | `/api/v1/supplier/inquiries/{inquiryId}` | M3 | in | supplier:owner,manager,sales,logistics,viewer | inquiry.supplier_id = caller's active supplier company | WF-045 | Inquiry, BuyerCompany | safe | no | todo |  |
| SINQ-03 | GET | `/api/v1/supplier/inquiries/{inquiryId}/messages` | M3 | in | supplier:owner,manager,sales,logistics,viewer | inquiry.supplier_id = caller's active supplier company | WF-045 | Message | safe | no | todo |  |
| SINQ-04 | POST | `/api/v1/supplier/inquiries/{inquiryId}/messages` | M3 | in | supplier:owner,manager,sales | inquiry.supplier_id = caller's active supplier company | WF-045 | Message, Inquiry | key-optional | yes | todo |  |
| SINQ-05 | POST | `/api/v1/supplier/inquiries/{inquiryId}/read` | M3 | in | supplier:owner,manager,sales,logistics,viewer | inquiry.supplier_id = caller's active supplier company | WF-045 | Message | yes | no | todo |  |
| SINQ-06 | POST | `/api/v1/supplier/inquiries/{inquiryId}/assign` | M3 | in | supplier:owner,manager,sales | inquiry.supplier_id = caller's active supplier company; assignee is a member of the same company | WF-045 | Inquiry | yes | yes | todo |  |
| SINQ-07 | POST | `/api/v1/supplier/inquiries/{inquiryId}/close` | M3 | in | supplier:owner,manager,sales | inquiry.supplier_id = caller's active supplier company | WF-045 | Inquiry | guarded | yes | todo |  |
| SINQ-08 | POST | `/api/v1/supplier/inquiries/{inquiryId}/convert-to-order` | M4 | in | supplier:owner,manager | inquiry.supplier_id = caller's active supplier company | WF-045, WF-026 | Order, Inquiry | key-required | yes | todo |  |
| RFQ-01 | POST | `/api/v1/buyer/rfqs` | M3 | in | buyer:owner,manager | rfq.buyer_company_id := caller's active buyer company | WF-014, WF-015 | RFQ | key-optional | yes | todo |  |
| RFQ-02 | PATCH | `/api/v1/buyer/rfqs/{rfqId}` | M3 | in | buyer:owner,manager | rfq.buyer_company_id = caller's active buyer company; Draft, or deadline extension when Published | WF-014, WF-015, WF-017 | RFQ | yes | yes | todo |  |
| RFQ-03 | POST | `/api/v1/buyer/rfqs/{rfqId}/publish` | M3 | in | buyer:owner,manager | rfq.buyer_company_id = caller's active buyer company; caller email verified | WF-015 | RFQ, Notification | guarded | yes | todo |  |
| RFQ-04 | GET | `/api/v1/buyer/rfqs` | M3 | in | buyer:owner,manager,viewer | rfq.buyer_company_id = caller's active buyer company | WF-016 | RFQ | safe | no | todo |  |
| RFQ-05 | GET | `/api/v1/buyer/rfqs/{rfqId}` | M3 | in | buyer:owner,manager,viewer | rfq.buyer_company_id = caller's active buyer company | WF-017 | RFQ | safe | no | todo |  |
| RFQ-06 | GET | `/api/v1/buyer/rfqs/{rfqId}/quotations` | M3 | in | buyer:owner,manager,viewer | rfq.buyer_company_id = caller's active buyer company | WF-017 | Quotation | safe | no | todo |  |
| RFQ-07 | GET | `/api/v1/buyer/rfqs/{rfqId}/compare` | M3 | in | buyer:owner,manager,viewer | rfq.buyer_company_id = caller's active buyer company | WF-018 | Quotation, SupplierCompany | safe | no | todo |  |
| RFQ-08 | POST | `/api/v1/buyer/rfqs/{rfqId}/close` | M3 | in | buyer:owner,manager | rfq.buyer_company_id = caller's active buyer company | WF-017 | RFQ, Quotation | guarded | yes | todo |  |
| RFQ-09 | POST | `/api/v1/buyer/rfqs/{rfqId}/cancel` | M3 | in | buyer:owner,manager | rfq.buyer_company_id = caller's active buyer company | WF-017 | RFQ, Quotation | guarded | yes | todo |  |
| RFQ-10 | DELETE | `/api/v1/buyer/rfqs/{rfqId}` | M3 | in | buyer:owner,manager | rfq.buyer_company_id = caller's active buyer company; Draft only | WF-016 | RFQ | yes | yes | todo |  |
| SRFQ-01 | GET | `/api/v1/supplier/rfqs` | M3 | in | supplier:owner,manager,sales,logistics,viewer | rfq visible to caller's supplier (status published+, visibility all_verified / exporters_only by level / invited includes supplier) | WF-046 | RFQ | safe | no | todo |  |
| SRFQ-02 | GET | `/api/v1/supplier/rfqs/{rfqId}` | M3 | in | supplier:owner,manager,sales,logistics,viewer | rfq visible to caller's supplier (status published+, visibility all_verified / exporters_only by level / invited includes supplier); buyer contact hidden | WF-046, WF-047 | RFQ | safe | no | todo |  |
| SRFQ-03 | PUT | `/api/v1/supplier/rfqs/{rfqId}/saved` | M3 | in | supplier:owner,manager,sales,logistics,viewer | rfq visible to caller's supplier (status published+, visibility all_verified / exporters_only by level / invited includes supplier) | WF-046 | SavedItem | yes | no | todo |  |
| SRFQ-04 | DELETE | `/api/v1/supplier/rfqs/{rfqId}/saved` | M3 | in | supplier:owner,manager,sales,logistics,viewer | rfq visible to caller's supplier (status published+, visibility all_verified / exporters_only by level / invited includes supplier) | WF-046 | SavedItem | yes | no | todo |  |
| SRFQ-05 | POST | `/api/v1/supplier/rfqs/{rfqId}/not-interested` | M3 | in | supplier:owner,manager,sales | rfq visible to caller's supplier (status published+, visibility all_verified / exporters_only by level / invited includes supplier) | WF-046 | RFQ | yes | no | todo |  |
| BQT-01 | GET | `/api/v1/buyer/quotations` | M3 | in | buyer:owner,manager,viewer | quotation.buyer_company_id = caller's active buyer company | WF-017, WF-019 | Quotation | safe | no | todo |  |
| BQT-02 | GET | `/api/v1/buyer/quotations/{quotationId}` | M3 | in | buyer:owner,manager,viewer | quotation.buyer_company_id = caller's active buyer company; drafts never visible | WF-017, WF-018, WF-019 | Quotation | safe | no | todo |  |
| BQT-03 | POST | `/api/v1/buyer/quotations/{quotationId}/shortlist` | M3 | in | buyer:owner,manager | quotation.buyer_company_id = caller's active buyer company | WF-017, WF-018 | Quotation, RFQ | guarded | yes | todo |  |
| BQT-04 | POST | `/api/v1/buyer/quotations/{quotationId}/request-revision` | M3 | in | buyer:owner,manager | quotation.buyer_company_id = caller's active buyer company | WF-017, WF-018, WF-019 | Quotation | guarded | yes | todo |  |
| BQT-05 | POST | `/api/v1/buyer/quotations/{quotationId}/reject` | M3 | in | buyer:owner,manager | quotation.buyer_company_id = caller's active buyer company | WF-017, WF-018 | Quotation | guarded | yes | todo |  |
| BQT-06 | POST | `/api/v1/buyer/quotations/{quotationId}/accept` | M3 | in | buyer:owner,manager | quotation.buyer_company_id = caller's active buyer company; caller email verified | WF-018, WF-019, WF-017 | Quotation, RFQ, Order | key-required | yes | todo |  |
| SQT-01 | GET | `/api/v1/supplier/quotations` | M3 | in | supplier:owner,manager,sales,finance,viewer | quotation.supplier_id = caller's active supplier company | WF-048 | Quotation | safe | no | todo |  |
| SQT-02 | POST | `/api/v1/supplier/quotations` | M3 | in | supplier:owner,manager,sales | quotation.supplier_id := caller's active supplier company; linked RFQ visible / inquiry owned | WF-047 | Quotation | key-required | yes | todo |  |
| SQT-03 | GET | `/api/v1/supplier/quotations/{quotationId}` | M3 | in | supplier:owner,manager,sales,finance,viewer | quotation.supplier_id = caller's active supplier company | WF-047, WF-048 | Quotation | safe | no | todo |  |
| SQT-04 | PATCH | `/api/v1/supplier/quotations/{quotationId}` | M3 | in | supplier:owner,manager,sales | quotation.supplier_id = caller's active supplier company; Draft only | WF-047 | Quotation | yes | yes | todo |  |
| SQT-05 | POST | `/api/v1/supplier/quotations/{quotationId}/submit` | M3 | in | supplier:owner,manager,sales | quotation.supplier_id = caller's active supplier company; supplier Verified or higher | WF-047 | Quotation, Inquiry, RFQ | guarded | yes | todo |  |
| SQT-06 | POST | `/api/v1/supplier/quotations/{quotationId}/withdraw` | M3 | in | supplier:owner,manager,sales | quotation.supplier_id = caller's active supplier company; Submitted or Revised only | WF-048 | Quotation | guarded | yes | todo |  |
| SQT-07 | POST | `/api/v1/supplier/quotations/{quotationId}/revise` | M3 | in | supplier:owner,manager,sales | quotation.supplier_id = caller's active supplier company; Revision Requested only | WF-047, WF-048 | Quotation | key-required | yes | todo |  |
| SQT-08 | DELETE | `/api/v1/supplier/quotations/{quotationId}` | M3 | in | supplier:owner,manager,sales | quotation.supplier_id = caller's active supplier company; Draft only | WF-048 | Quotation | yes | yes | todo |  |
| SQT-09 | GET | `/api/v1/supplier/quotation-templates` | M3 | in | supplier:owner,manager,sales | template.supplier_id = caller's active supplier company | WF-047 | QuotationTemplate | safe | no | todo |  |
| SQT-10 | POST | `/api/v1/supplier/quotation-templates` | M3 | in | supplier:owner,manager,sales | template.supplier_id := caller's active supplier company | WF-047 | QuotationTemplate | key-optional | yes | todo |  |
| SQT-11 | PATCH | `/api/v1/supplier/quotation-templates/{templateId}` | M3 | in | supplier:owner,manager,sales | template.supplier_id = caller's active supplier company | WF-047 | QuotationTemplate | yes | yes | todo |  |
| SQT-12 | DELETE | `/api/v1/supplier/quotation-templates/{templateId}` | M3 | in | supplier:owner,manager,sales | template.supplier_id = caller's active supplier company | WF-047 | QuotationTemplate | yes | yes | todo |  |
| ATRD-01 | GET | `/api/v1/admin/inquiries` | M3 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-067 | Inquiry | safe | no | todo |  |
| ATRD-02 | GET | `/api/v1/admin/inquiries/{inquiryId}` | M3 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-067 | Inquiry, Message | safe | no | todo |  |
| ATRD-03 | GET | `/api/v1/admin/rfqs` | M3 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-067 | RFQ | safe | no | todo |  |
| ATRD-04 | GET | `/api/v1/admin/rfqs/{rfqId}` | M3 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-067 | RFQ, Quotation | safe | no | todo |  |
| ATRD-05 | GET | `/api/v1/admin/quotations` | M3 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-067 | Quotation | safe | no | todo |  |
| ATRD-06 | GET | `/api/v1/admin/quotations/{quotationId}` | M3 | in | staff:super_admin,verification,moderator,operations,disputes,support | staff role check only (cross-tenant console) | WF-067 | Quotation | safe | no | todo |  |
| ATRD-07 | POST | `/api/v1/admin/trade/{entityType}/{entityId}/flags` | M3 | in | staff:super_admin,operations,moderator | staff role check only (cross-tenant console) | WF-067 | TradeFlag | key-optional | yes | todo |  |
| ATRD-08 | POST | `/api/v1/admin/trade/{entityType}/{entityId}/escalate` | M3 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-067 | TradeFlag | guarded | yes | todo |  |
| ATRD-09 | POST | `/api/v1/admin/trade/{entityType}/{entityId}/assign` | M3 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-067 | TradeFlag | yes | yes | todo |  |
| ATRD-10 | POST | `/api/v1/admin/trade/{entityType}/{entityId}/notes` | M3 | in | staff:super_admin,operations,moderator | staff role check only (cross-tenant console) | WF-067 | InternalNote | key-optional | yes | todo |  |
| ATRD-11 | POST | `/api/v1/admin/rfqs/{rfqId}/remove` | M3 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-067 | RFQ, Quotation | guarded | yes | todo |  |
| ORD-01 | POST | `/api/v1/buyer/orders` | M4 | tracking-only | buyer:owner,manager | order.buyer_company_id := caller's active buyer company; caller email verified | WF-007, WF-020 | Order, OrderItem | key-required | yes | todo |  |
| ORD-02 | PATCH | `/api/v1/buyer/orders/{orderId}` | M4 | tracking-only | buyer:owner,manager | order.buyer_company_id = caller's active buyer company; Draft only | WF-020, WF-021 | Order, OrderItem | yes | yes | todo |  |
| ORD-03 | POST | `/api/v1/buyer/orders/{orderId}/submit` | M4 | tracking-only | buyer:owner,manager | order.buyer_company_id = caller's active buyer company; Draft only | WF-022, WF-023 | Order | guarded | yes | todo |  |
| ORD-04 | DELETE | `/api/v1/buyer/orders/{orderId}` | M4 | tracking-only | buyer:owner,manager | order.buyer_company_id = caller's active buyer company; Draft only | WF-020 | Order | yes | yes | todo |  |
| ORD-05 | GET | `/api/v1/buyer/orders` | M4 | in | buyer:owner,manager,viewer | order.buyer_company_id = caller's active buyer company | WF-025, WF-024 | Order | safe | no | todo |  |
| ORD-06 | GET | `/api/v1/buyer/orders/{orderId}` | M4 | in | buyer:owner,manager,viewer | order.buyer_company_id = caller's active buyer company | WF-026, WF-023, WF-021, WF-022 | Order, OrderItem, Shipment, Payment | safe | no | todo |  |
| ORD-07 | POST | `/api/v1/buyer/orders/{orderId}/cancel` | M4 | in | buyer:owner,manager | order.buyer_company_id = caller's active buyer company; Draft or Pending Supplier Acceptance | WF-026 | Order | guarded | yes | todo |  |
| ORD-08 | POST | `/api/v1/buyer/orders/{orderId}/confirm-delivery` | M4 | in | buyer:owner,manager | order.buyer_company_id = caller's active buyer company; status Delivered | WF-095, WF-026, WF-027 | Order, Shipment, Payment | guarded | yes | todo |  |
| ORD-09 | GET | `/api/v1/buyer/orders/{orderId}/messages` | M4 | in | buyer:owner,manager,viewer | order.buyer_company_id = caller's active buyer company | WF-026 | Message | safe | no | todo |  |
| ORD-10 | POST | `/api/v1/buyer/orders/{orderId}/messages` | M4 | in | buyer:owner,manager | order.buyer_company_id = caller's active buyer company | WF-026 | Message | key-optional | yes | todo |  |
| ORD-11 | GET | `/api/v1/buyer/orders/{orderId}/documents` | M4 | in | buyer:owner,manager,viewer | order.buyer_company_id = caller's active buyer company; unlocked documents only | WF-026 | Document | safe | no | todo |  |
| ORD-12 | GET | `/api/v1/buyer/orders/{orderId}/documents/archive` | M4 | in | buyer:owner,manager,viewer | order.buyer_company_id = caller's active buyer company | WF-026 | Document | safe | no | todo |  |
| BDASH-01 | GET | `/api/v1/buyer/dashboard` | M4 | in | buyer:owner,manager,viewer | caller's active buyer membership company = target buyer company | WF-024 | Inquiry, RFQ, Quotation, Order, Shipment | safe | no | todo |  |
| SORD-01 | GET | `/api/v1/supplier/orders` | M4 | in | supplier:owner,manager,sales,logistics,finance,viewer | order.supplier_id = caller's active supplier company | WF-049 | Order | safe | no | todo |  |
| SORD-02 | GET | `/api/v1/supplier/orders/{orderId}` | M4 | in | supplier:owner,manager,sales,logistics,finance,viewer | order.supplier_id = caller's active supplier company; payment amounts masked for roles without finance | WF-050 | Order, OrderItem, Shipment, Payment | safe | no | todo |  |
| SORD-03 | POST | `/api/v1/supplier/orders/{orderId}/accept` | M4 | in | supplier:owner,manager | order.supplier_id = caller's active supplier company | WF-050 | Order | guarded | yes | todo |  |
| SORD-04 | POST | `/api/v1/supplier/orders/{orderId}/reject` | M4 | in | supplier:owner,manager | order.supplier_id = caller's active supplier company | WF-050 | Order | guarded | yes | todo |  |
| SORD-05 | POST | `/api/v1/supplier/orders/{orderId}/request-changes` | M4 | in | supplier:owner,manager | order.supplier_id = caller's active supplier company | WF-050 | Order, Message | no | yes | todo |  |
| SORD-06 | POST | `/api/v1/supplier/orders/{orderId}/start-processing` | M4 | in | supplier:owner,manager | order.supplier_id = caller's active supplier company | WF-050 | Order | guarded | yes | todo |  |
| SORD-07 | POST | `/api/v1/supplier/orders/{orderId}/progress-notes` | M4 | in | supplier:owner,manager,sales | order.supplier_id = caller's active supplier company | WF-050 | Order, ShipmentEvent | key-optional | yes | todo |  |
| SORD-08 | POST | `/api/v1/supplier/orders/{orderId}/documents` | M4 | in | supplier:owner,manager,sales,logistics | order.supplier_id = caller's active supplier company | WF-050 | Document, Upload | key-optional | yes | todo |  |
| SORD-09 | POST | `/api/v1/supplier/orders/{orderId}/mark-ready` | M4 | in | supplier:owner,manager,logistics | order.supplier_id = caller's active supplier company | WF-050, WF-051 | Order | guarded | yes | todo |  |
| SORD-10 | POST | `/api/v1/supplier/orders/{orderId}/remind-buyer` | M4 | in | supplier:owner,manager,sales | order.supplier_id = caller's active supplier company; Delivered >= 3 days | WF-050 | Notification | no | yes | todo |  |
| SORD-11 | GET | `/api/v1/supplier/orders/{orderId}/messages` | M4 | in | supplier:owner,manager,sales,logistics,finance,viewer | order.supplier_id = caller's active supplier company | WF-050 | Message | safe | no | todo |  |
| SORD-12 | POST | `/api/v1/supplier/orders/{orderId}/messages` | M4 | in | supplier:owner,manager,sales,logistics | order.supplier_id = caller's active supplier company | WF-050 | Message | key-optional | yes | todo |  |
| BSHP-01 | GET | `/api/v1/buyer/shipments/{shipmentId}` | M4 | in | buyer:owner,manager,viewer | shipment.order.buyer_company_id = caller's active buyer company | WF-027 | Shipment, ShipmentEvent | safe | no | todo |  |
| BSHP-02 | POST | `/api/v1/buyer/shipments/{shipmentId}/remind-supplier` | M4 | in | buyer:owner,manager | shipment.order.buyer_company_id = caller's active buyer company | WF-027 | Notification | no | yes | todo |  |
| CARR-01 | GET | `/api/v1/carriers` | M4 | manual | authenticated | none (public resource) | WF-052, WF-027 | Carrier | safe | no | todo |  |
| SSHP-01 | GET | `/api/v1/supplier/shipments` | M4 | in | supplier:owner,manager,sales,logistics,finance,viewer | shipment.order.supplier_id = caller's active supplier company | WF-051 | Shipment | safe | no | todo |  |
| SSHP-02 | POST | `/api/v1/supplier/orders/{orderId}/shipments` | M4 | manual | supplier:owner,manager,logistics | order.supplier_id = caller's active supplier company; order Ready for Shipment | WF-050, WF-051, WF-052 | Shipment | key-required | yes | todo |  |
| SSHP-03 | GET | `/api/v1/supplier/shipments/{shipmentId}` | M4 | manual | supplier:owner,manager,sales,logistics,finance,viewer | shipment.order.supplier_id = caller's active supplier company | WF-052 | Shipment, ShipmentEvent | safe | no | todo |  |
| SSHP-04 | PATCH | `/api/v1/supplier/shipments/{shipmentId}` | M4 | manual | supplier:owner,manager,logistics | shipment.order.supplier_id = caller's active supplier company | WF-052 | Shipment | yes | yes | todo |  |
| SSHP-05 | POST | `/api/v1/supplier/shipments/{shipmentId}/events` | M4 | manual | supplier:owner,manager,logistics | shipment.order.supplier_id = caller's active supplier company | WF-052 | ShipmentEvent, Shipment, Order | key-optional | yes | todo |  |
| SSHP-06 | POST | `/api/v1/supplier/shipments/{shipmentId}/delay` | M4 | manual | supplier:owner,manager,logistics | shipment.order.supplier_id = caller's active supplier company | WF-052 | Shipment | no | yes | todo |  |
| SSHP-07 | POST | `/api/v1/supplier/shipments/{shipmentId}/documents` | M4 | manual | supplier:owner,manager,logistics | shipment.order.supplier_id = caller's active supplier company | WF-052 | Document, Upload | key-optional | yes | todo |  |
| AORD-01 | GET | `/api/v1/admin/orders` | M4 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console); amounts masked per spec 12 | WF-068 | Order | safe | no | todo |  |
| AORD-02 | GET | `/api/v1/admin/orders/{orderId}` | M4 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console); amounts masked per spec 12 | WF-069 | Order, Shipment, Payment, Dispute, Ticket | safe | no | todo |  |
| AORD-03 | GET | `/api/v1/admin/orders/lifecycle` | M4 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-091 | Order | safe | no | todo |  |
| AORD-04 | POST | `/api/v1/admin/orders/{orderId}/force-status` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-069 | Order | guarded | yes | todo |  |
| AORD-05 | POST | `/api/v1/admin/orders/{orderId}/extend-deadline` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-069 | Order | no | yes | todo |  |
| AORD-06 | POST | `/api/v1/admin/orders/{orderId}/hold` | M4 | in | staff:super_admin,operations,disputes | staff role check only (cross-tenant console) | WF-069 | Order | guarded | yes | todo |  |
| AORD-07 | POST | `/api/v1/admin/orders/{orderId}/release-hold` | M4 | in | staff:super_admin,operations,disputes | staff role check only (cross-tenant console) | WF-069 | Order | guarded | yes | todo |  |
| AORD-08 | POST | `/api/v1/admin/orders/{orderId}/cancel` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-069 | Order | guarded | yes | todo |  |
| AORD-09 | POST | `/api/v1/admin/orders/{orderId}/unlock-documents` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-069 | Document | guarded | yes | todo |  |
| AORD-10 | POST | `/api/v1/admin/orders/{orderId}/flags` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-068, WF-069 | Order | key-optional | yes | todo |  |
| AORD-11 | POST | `/api/v1/admin/orders/{orderId}/notes` | M4 | in | staff:super_admin,operations,disputes | staff role check only (cross-tenant console) | WF-069 | InternalNote | key-optional | yes | todo |  |
| ASHP-01 | GET | `/api/v1/admin/shipments` | M4 | in | staff:super_admin,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-070 | Shipment | safe | no | todo |  |
| ASHP-02 | GET | `/api/v1/admin/shipments/{shipmentId}` | M4 | in | staff:super_admin,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-098, WF-070 | Shipment, ShipmentEvent, ShipmentException | safe | no | todo |  |
| ASHP-03 | POST | `/api/v1/admin/shipments/{shipmentId}/nudge` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-070, WF-098 | Notification | no | yes | todo |  |
| ASHP-04 | POST | `/api/v1/admin/shipments/{shipmentId}/notes` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-098 | InternalNote | key-optional | yes | todo |  |
| ASHP-05 | POST | `/api/v1/admin/shipments/{shipmentId}/mark-delivered` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-098, WF-070 | Shipment, Order | guarded | yes | todo |  |
| ASHP-06 | POST | `/api/v1/admin/shipments/{shipmentId}/exceptions` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-098 | ShipmentException | key-optional | yes | todo |  |
| ASHP-07 | PATCH | `/api/v1/admin/shipments/{shipmentId}/exceptions/{exceptionId}` | M4 | in | staff:super_admin,operations | staff role check only (cross-tenant console) | WF-098 | ShipmentException | yes | yes | todo |  |
| PAY-01 | GET | `/api/v1/admin/finance/dashboard` | M5 | in | staff:super_admin,finance,disputes | staff role check only (cross-tenant console) | WF-099, WF-071 | Payment, Settlement | safe | no | todo |  |
| PAY-02 | GET | `/api/v1/admin/finance/payments` | M5 | in | staff:super_admin,finance,disputes | staff role check only (cross-tenant console) | WF-071 | Payment | safe | no | todo |  |
| PAY-03 | POST | `/api/v1/admin/finance/payments/{paymentId}/record-received` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-071 | Payment | guarded | yes | todo |  |
| PAY-04 | GET | `/api/v1/admin/finance/clearance-queue` | M5 | in | staff:super_admin,finance,disputes | staff role check only (cross-tenant console) | WF-071, WF-099 | Payment | safe | no | todo |  |
| PAY-05 | POST | `/api/v1/admin/finance/payments/{paymentId}/clear` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console); eligible and no open dispute | WF-071 | Payment, Order | guarded | yes | todo |  |
| PAY-06 | POST | `/api/v1/admin/finance/payments/{paymentId}/hold` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-071 | Payment | guarded | yes | todo |  |
| PAY-07 | POST | `/api/v1/admin/finance/payments/{paymentId}/release` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-071 | Payment | guarded | yes | todo |  |
| PAY-08 | POST | `/api/v1/admin/finance/payments/{paymentId}/record-refund` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console); linked resolved dispute (D-06) | WF-071, WF-108 | Payment, Dispute | key-required | yes | todo |  |
| STL-01 | GET | `/api/v1/admin/finance/settlements` | M5 | in | staff:super_admin,finance,disputes | staff role check only (cross-tenant console) | WF-102, WF-071 | Settlement | safe | no | todo |  |
| STL-02 | POST | `/api/v1/admin/finance/settlements` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-071, WF-102 | Settlement, Payment | key-required | yes | todo |  |
| STL-03 | GET | `/api/v1/admin/finance/settlements/{settlementId}` | M5 | in | staff:super_admin,finance,disputes | staff role check only (cross-tenant console) | WF-102 | Settlement, SettlementApproval | safe | no | todo |  |
| STL-04 | POST | `/api/v1/admin/finance/settlements/{settlementId}/approve` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console); > USD 50,000 needs a second, different Finance approver | WF-102, WF-071 | Settlement, SettlementApproval | guarded | yes | todo |  |
| STL-05 | POST | `/api/v1/admin/finance/settlements/{settlementId}/mark-paid` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-102, WF-071 | Settlement, Payment | guarded | yes | todo |  |
| STL-06 | POST | `/api/v1/admin/finance/settlements/{settlementId}/mark-failed` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-102, WF-071 | Settlement | guarded | yes | todo |  |
| STL-07 | POST | `/api/v1/admin/finance/settlements/{settlementId}/retry` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-102, WF-071 | Settlement | guarded | yes | todo |  |
| STL-08 | POST | `/api/v1/admin/finance/settlements/{settlementId}/reconcile` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-102 | Settlement | yes | yes | todo |  |
| STL-09 | GET | `/api/v1/admin/finance/exceptions` | M5 | in | staff:super_admin,finance,disputes | staff role check only (cross-tenant console) | WF-071, WF-099 | Payment, Settlement | safe | no | todo |  |
| STL-10 | GET | `/api/v1/admin/finance/reports/export` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-071, WF-099 | Settlement, Payment, Invoice | safe | yes (export) | todo |  |
| INV-01 | GET | `/api/v1/admin/finance/invoices` | M5 | in | staff:super_admin,finance,disputes | staff role check only (cross-tenant console) | WF-100 | Invoice | safe | no | todo |  |
| INV-02 | GET | `/api/v1/admin/finance/invoices/{invoiceId}` | M5 | in | staff:super_admin,finance,disputes | staff role check only (cross-tenant console) | WF-101 | Invoice | safe | no | todo |  |
| INV-03 | GET | `/api/v1/admin/finance/invoices/{invoiceId}/pdf` | M5 | in | staff:super_admin,finance,disputes | staff role check only (cross-tenant console) | WF-101 | Invoice | safe | no | todo |  |
| INV-04 | POST | `/api/v1/admin/finance/invoices` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-100, WF-101 | Invoice | key-required | yes | todo |  |
| INV-05 | GET | `/api/v1/buyer/invoices` | M5 | in | buyer:owner,manager,viewer | invoice.order.buyer_company_id = caller's active buyer company | WF-028 | Invoice, Payment | safe | no | todo |  |
| INV-06 | GET | `/api/v1/buyer/invoices/{invoiceId}/pdf` | M5 | in | buyer:owner,manager,viewer | invoice.order.buyer_company_id = caller's active buyer company | WF-028 | Invoice | safe | no | todo |  |
| INV-07 | GET | `/api/v1/supplier/invoices` | M5 | in | supplier:owner,manager,finance | invoice.order.supplier_id = caller's active supplier company | WF-053 | Invoice | safe | no | todo |  |
| INV-08 | GET | `/api/v1/supplier/invoices/{invoiceId}/pdf` | M5 | in | supplier:owner,manager,finance | invoice.order.supplier_id = caller's active supplier company | WF-053 | Invoice | safe | no | todo |  |
| SFIN-01 | GET | `/api/v1/supplier/finance/summary` | M5 | in | supplier:owner,manager,finance | caller's active supplier membership company = target supplier company | WF-053 | Payment, Settlement | safe | no | todo |  |
| SFIN-02 | GET | `/api/v1/supplier/finance/payments` | M5 | in | supplier:owner,manager,finance | payment.order.supplier_id = caller's active supplier company | WF-053, WF-054 | Payment | safe | no | todo |  |
| SFIN-03 | GET | `/api/v1/supplier/finance/settlements` | M5 | tracking-only | supplier:owner,manager,finance | settlement.supplier_id = caller's active supplier company | WF-053, WF-054 | Settlement | safe | no | todo |  |
| SFIN-04 | GET | `/api/v1/supplier/finance/settlements/{settlementId}` | M5 | in | supplier:owner,manager,finance | settlement.supplier_id = caller's active supplier company | WF-053 | Settlement | safe | no | todo |  |
| FX-02 | GET | `/api/v1/admin/settings/fx-rates` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-103 | FxRate | safe | no | todo |  |
| FX-03 | PUT | `/api/v1/admin/settings/fx-rates/{pair}` | M5 | in | staff:super_admin,finance | staff role check only (cross-tenant console) | WF-103 | FxRate | yes | yes | todo |  |
| DSP-01 | POST | `/api/v1/buyer/orders/{orderId}/disputes` | M5 | in | buyer:owner,manager | order.buyer_company_id = caller's active buyer company | WF-105, WF-026 | Dispute, Evidence | key-optional | yes | todo |  |
| DSP-02 | POST | `/api/v1/supplier/orders/{orderId}/disputes` | M5 | in | supplier:owner,manager,sales,logistics | order.supplier_id = caller's active supplier company | WF-105, WF-050 | Dispute, Evidence | key-optional | yes | todo |  |
| DSP-03 | GET | `/api/v1/buyer/disputes/{disputeId}` | M5 | in | buyer:owner,manager,viewer | dispute.order.buyer_company_id = caller's active buyer company | WF-026, WF-105, WF-109 | Dispute, Evidence, Message | safe | no | todo |  |
| DSP-04 | GET | `/api/v1/supplier/disputes/{disputeId}` | M5 | in | supplier:owner,manager,sales,logistics,finance | dispute.order.supplier_id = caller's active supplier company | WF-050, WF-105, WF-109 | Dispute, Evidence, Message | safe | no | todo |  |
| DSP-05 | POST | `/api/v1/buyer/disputes/{disputeId}/messages` | M5 | in | buyer:owner,manager | dispute.order.buyer_company_id = caller's active buyer company | WF-026, WF-105 | Message | key-optional | yes | todo |  |
| DSP-06 | POST | `/api/v1/supplier/disputes/{disputeId}/messages` | M5 | in | supplier:owner,manager,sales,logistics | dispute.order.supplier_id = caller's active supplier company | WF-050, WF-105 | Message | key-optional | yes | todo |  |
| DSP-07 | POST | `/api/v1/buyer/disputes/{disputeId}/evidence` | M5 | in | buyer:owner,manager | dispute.order.buyer_company_id = caller's active buyer company | WF-105 | Evidence, Upload | key-optional | yes | todo |  |
| DSP-08 | POST | `/api/v1/supplier/disputes/{disputeId}/evidence` | M5 | in | supplier:owner,manager,sales,logistics | dispute.order.supplier_id = caller's active supplier company | WF-105 | Evidence, Upload | key-optional | yes | todo |  |
| ADSP-01 | GET | `/api/v1/admin/disputes` | M5 | in | staff:super_admin,disputes,operations,finance,support | staff role check only (cross-tenant console) | WF-072, WF-106 | Dispute | safe | no | todo |  |
| ADSP-02 | GET | `/api/v1/admin/disputes/{disputeId}` | M5 | in | staff:super_admin,disputes,operations,finance,support | staff role check only (cross-tenant console) | WF-073, WF-107, WF-108 | Dispute, Evidence, Order | safe | no | todo |  |
| ADSP-03 | POST | `/api/v1/admin/disputes/{disputeId}/assign` | M5 | in | staff:super_admin,disputes | staff role check only (cross-tenant console) | WF-073, WF-107 | Dispute | yes | yes | todo |  |
| ADSP-04 | POST | `/api/v1/admin/disputes/{disputeId}/start-investigation` | M5 | in | staff:super_admin,disputes | staff role check only (cross-tenant console) | WF-073, WF-107 | Dispute | guarded | yes | todo |  |
| ADSP-05 | POST | `/api/v1/admin/disputes/{disputeId}/request-info` | M5 | in | staff:super_admin,disputes | staff role check only (cross-tenant console) | WF-073, WF-108 | Dispute, Message | guarded | yes | todo |  |
| ADSP-06 | POST | `/api/v1/admin/disputes/{disputeId}/resume` | M5 | in | staff:super_admin,disputes | staff role check only (cross-tenant console) | WF-073, WF-108 | Dispute | guarded | yes | todo |  |
| ADSP-07 | POST | `/api/v1/admin/disputes/{disputeId}/escalate` | M5 | in | staff:super_admin,disputes | staff role check only (cross-tenant console) | WF-073 | Dispute | no | yes | todo |  |
| ADSP-08 | POST | `/api/v1/admin/disputes/{disputeId}/resolve` | M5 | in | staff:super_admin,disputes | staff role check only (cross-tenant console) | WF-108, WF-109 | Dispute, Payment, Notification | guarded | yes | todo |  |
| ADSP-09 | POST | `/api/v1/admin/disputes/{disputeId}/close` | M5 | in | staff:super_admin,disputes | staff role check only (cross-tenant console) | WF-073, WF-107 | Dispute | guarded | yes | todo |  |
| ADSP-10 | GET | `/api/v1/admin/disputes/{disputeId}/messages` | M5 | in | staff:super_admin,disputes,operations,finance,support | staff role check only (cross-tenant console) | WF-108 | Message | safe | no | todo |  |
| ADSP-11 | POST | `/api/v1/admin/disputes/{disputeId}/messages` | M5 | in | staff:super_admin,disputes | staff role check only (cross-tenant console) | WF-108 | Message | key-optional | yes | todo |  |
| ADSP-12 | POST | `/api/v1/admin/disputes/{disputeId}/evidence` | M5 | in | staff:super_admin,disputes | staff role check only (cross-tenant console) | WF-108 | Evidence, Upload | key-optional | yes | todo |  |
| NTPL-01 | GET | `/api/v1/admin/settings/notification-templates` | M5 | in | staff:super_admin | staff role check only (cross-tenant console) | WF-109 | NotificationTemplate | safe | no | todo |  |
| NTPL-02 | PATCH | `/api/v1/admin/settings/notification-templates/{templateId}` | M5 | in | staff:super_admin | staff role check only (cross-tenant console) | WF-109 | NotificationTemplate | yes | yes | todo |  |
| TKT-01 | GET | `/api/v1/support/dashboard` | M5 | in | staff:super_admin,support | staff role check only (cross-tenant console) | WF-077 | Ticket | safe | no | todo |  |
| TKT-02 | GET | `/api/v1/support/tickets` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console); non-support roles see own-category tickets only | WF-078, WF-080 | Ticket | safe | no | todo |  |
| TKT-03 | POST | `/api/v1/support/tickets` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-078 | Ticket | key-optional | yes | todo |  |
| TKT-04 | GET | `/api/v1/support/tickets/{ticketId}` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console); finance amounts masked for support | WF-079 | Ticket, TicketMessage | safe | no | todo |  |
| TKT-05 | PATCH | `/api/v1/support/tickets/{ticketId}` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-079 | Ticket | yes | yes | todo |  |
| TKT-06 | POST | `/api/v1/support/tickets/{ticketId}/assign` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-079, WF-080 | Ticket | yes | yes | todo |  |
| TKT-07 | POST | `/api/v1/support/tickets/{ticketId}/status` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-079 | Ticket | guarded | yes | todo |  |
| TKT-08 | GET | `/api/v1/support/tickets/{ticketId}/messages` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-079 | TicketMessage | safe | no | todo |  |
| TKT-09 | POST | `/api/v1/support/tickets/{ticketId}/messages` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-079 | TicketMessage | key-optional | yes | todo |  |
| TKT-10 | POST | `/api/v1/support/tickets/{ticketId}/escalate` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-079 | Ticket | no | yes | todo |  |
| TKT-11 | POST | `/api/v1/support/tickets/{ticketId}/merge` | M5 | in | staff:super_admin,support | staff role check only (cross-tenant console) | WF-079, WF-080 | Ticket | guarded | yes | todo |  |
| TKT-12 | POST | `/api/v1/support/tickets/{ticketId}/reopen` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console) | WF-079 | Ticket | guarded | yes | todo |  |
| TKT-13 | POST | `/api/v1/support/tickets/bulk` | M5 | in | staff:super_admin,support | staff role check only (cross-tenant console) | WF-078, WF-080 | Ticket | guarded | yes | todo |  |
| TKT-14 | GET | `/api/v1/support/lookup` | M5 | in | staff:super_admin,support | staff role check only (cross-tenant console) | WF-079, WF-078 | User, BuyerCompany, SupplierCompany, Order, RFQ, Inquiry, Shipment, Ticket | safe | no | todo |  |
| RTKT-01 | GET | `/api/v1/me/tickets` | M2 | in | authenticated | ticket.requester_user_id = caller | WF-030, WF-055 | Ticket | safe | no | todo |  |
| RTKT-02 | POST | `/api/v1/me/tickets` | M2 | in | authenticated | ticket.requester_user_id := caller; related order must be readable by caller | WF-030 | Ticket | key-optional | yes | todo |  |
| RTKT-03 | GET | `/api/v1/me/tickets/{ticketId}` | M2 | in | authenticated | ticket.requester_user_id = caller; internal notes never returned | WF-030 | Ticket, TicketMessage | safe | no | todo |  |
| RTKT-04 | POST | `/api/v1/me/tickets/{ticketId}/messages` | M2 | in | authenticated | ticket.requester_user_id = caller | WF-030 | TicketMessage, Ticket | key-optional | yes | todo |  |
| SLA-01 | GET | `/api/v1/support/sla/dashboard` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-081 | Ticket, SlaPolicy | safe | no | todo |  |
| SLA-02 | GET | `/api/v1/support/sla/policies` | M5 | in | staff:super_admin,support | staff role check only (cross-tenant console) | WF-081, WF-079 | SlaPolicy | safe | no | todo |  |
| SLA-03 | PUT | `/api/v1/support/sla/policies/{priority}` | M5 | proposed | staff:super_admin | staff role check only (cross-tenant console) | WF-081 | SlaPolicy | yes | yes | todo |  |
| SLA-04 | GET | `/api/v1/support/sla/escalation-rules` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-081 | EscalationRule | safe | no | todo |  |
| SLA-05 | POST | `/api/v1/support/sla/escalation-rules` | M5 | proposed | staff:super_admin | staff role check only (cross-tenant console) | WF-081 | EscalationRule | key-optional | yes | todo |  |
| SLA-06 | PATCH | `/api/v1/support/sla/escalation-rules/{ruleId}` | M5 | proposed | staff:super_admin | staff role check only (cross-tenant console) | WF-081 | EscalationRule | yes | yes | todo |  |
| SLA-07 | DELETE | `/api/v1/support/sla/escalation-rules/{ruleId}` | M5 | proposed | staff:super_admin | staff role check only (cross-tenant console) | WF-081 | EscalationRule | yes | yes | todo |  |
| SSET-01 | GET | `/api/v1/support/settings/team` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-084 | StaffRole, SupportAgentProfile | safe | no | todo |  |
| SSET-02 | PATCH | `/api/v1/support/settings/team/{userId}` | M5 | proposed | staff:super_admin | staff role check only (cross-tenant console) | WF-084 | SupportAgentProfile | yes | yes | todo |  |
| SSET-03 | GET | `/api/v1/support/settings` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-084 | SystemSetting | safe | no | todo |  |
| SSET-04 | PUT | `/api/v1/support/settings` | M5 | proposed | staff:super_admin | staff role check only (cross-tenant console) | WF-084 | SystemSetting | yes | yes | todo |  |
| KB-01 | GET | `/api/v1/support/kb/articles` | M5 | in | staff:super_admin,support | staff role check only (cross-tenant console) | WF-082 | KbArticle | safe | no | todo |  |
| KB-02 | GET | `/api/v1/support/kb/articles/{articleId}` | M5 | in | staff:super_admin,support | staff role check only (cross-tenant console) | WF-082, WF-083 | KbArticle | safe | no | todo |  |
| KB-03 | POST | `/api/v1/support/kb/articles` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-083 | KbArticle | key-optional | yes | todo |  |
| KB-04 | PATCH | `/api/v1/support/kb/articles/{articleId}` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-083 | KbArticle | yes | yes | todo |  |
| KB-05 | POST | `/api/v1/support/kb/articles/{articleId}/publish` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-083 | KbArticle | guarded | yes | todo |  |
| KB-06 | POST | `/api/v1/support/kb/articles/{articleId}/archive` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-083 | KbArticle | guarded | yes | todo |  |
| KB-07 | GET | `/api/v1/support/kb/suggestions` | M5 | in | staff:super_admin,support | staff role check only (cross-tenant console) | WF-079 | KbArticle | safe | no | todo |  |
| KB-08 | GET | `/api/v1/support/canned-responses` | M5 | in | staff:super_admin,support | staff role check only (cross-tenant console) | WF-079, WF-083 | CannedResponse | safe | no | todo |  |
| KB-09 | POST | `/api/v1/support/canned-responses` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-083 | CannedResponse | key-optional | yes | todo |  |
| KB-10 | PATCH | `/api/v1/support/canned-responses/{responseId}` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-083 | CannedResponse | yes | yes | todo |  |
| KB-11 | DELETE | `/api/v1/support/canned-responses/{responseId}` | M5 | proposed | staff:super_admin,support | staff role check only (cross-tenant console) | WF-083 | CannedResponse | yes | yes | todo |  |
| ADASH-01 | GET | `/api/v1/admin/dashboard` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes,support | staff role check only (cross-tenant console); finance amounts masked per spec 12 | WF-058 | User, SupplierCompany, Product, RFQ, Order, Shipment, Ticket, Dispute, Payment, AuditLog | safe | no | todo |  |
| AUD-01 | GET | `/api/v1/admin/audit-logs` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes | staff role check only (cross-tenant console); verification/moderator limited to own-area entity types | WF-074, WF-088 | AuditLog | safe | no | todo |  |
| AUD-02 | GET | `/api/v1/admin/audit-logs/{auditLogId}` | M5 | in | staff:super_admin,verification,moderator,operations,finance,disputes | staff role check only (cross-tenant console); own-area restriction as AUD-01 | WF-074 | AuditLog | safe | no | todo |  |
| AUD-03 | GET | `/api/v1/admin/audit-logs/export` | M5 | in | staff:super_admin | staff role check only (cross-tenant console) | WF-074 | AuditLog | safe | yes (export) | todo |  |
| SET-01 | GET | `/api/v1/admin/settings/{section}` | M5 | in | staff:super_admin,verification,moderator,operations,finance | staff role check only (cross-tenant console); section-level role per spec 12 (verification: verification; moderator: categories; operations: orders; finance: marketplace) | WF-075, WF-090, WF-091 | SystemSetting | safe | no | todo |  |
| SET-02 | PUT | `/api/v1/admin/settings/{section}` | M5 | in | staff:super_admin,verification,moderator,operations,finance | staff role check only (cross-tenant console); section-level role per spec 12; language locked to English (D-04) | WF-075 | SystemSetting | yes | yes | todo |  |
| IMP-01 | POST | `/api/v1/admin/impersonation` | M1 | in | staff:super_admin,support | staff role check only (cross-tenant console); target not staff and active; one active session per staff user; read-only overlay, 30 min | WF-060 | ImpersonationSession | no | yes | todo |  |
| IMP-02 | GET | `/api/v1/admin/impersonation` | M1 | in | staff:super_admin,support | impersonation.staff_user_id = caller | WF-060, WF-115 | ImpersonationSession | safe | no | todo |  |
| IMP-03 | DELETE | `/api/v1/admin/impersonation` | M1 | in | staff:super_admin,support | impersonation.staff_user_id = caller | WF-060 | ImpersonationSession | yes | yes | todo |  |
| TSUP-01 | GET | `/api/test-support/outbox/latest` | M1 | test-only | test-support | X-Test-Support-Secret = TEST_SUPPORT_SECRET and APP_ENV ∈ {test, staging}, else 404 (never in production); example.test addresses only | — (T1-01) | EmailOutbox | safe | yes (access) | todo |  |
| TSUP-02 | GET | `/api/test-support/otp/latest` | M1 | test-only | test-support | X-Test-Support-Secret = TEST_SUPPORT_SECRET and APP_ENV ∈ {test, staging}, else 404 (never in production); example.test addresses only | — (T1-01) | EmailOutbox | safe | yes (access) | todo |  |
| TSUP-03 | POST | `/api/test-support/fixtures` | M1 | test-only | test-support | X-Test-Support-Secret = TEST_SUPPORT_SECRET and APP_ENV ∈ {test, staging}, else 404 (never in production); writes example.test fixture records of one namespace | — (T1-01) | User, BuyerCompany, SupplierCompany, Membership, StaffRole, VerificationCase | no | yes | todo |  |
| TSUP-04 | POST | `/api/test-support/fixtures/reset` | M1 | test-only | test-support | X-Test-Support-Secret = TEST_SUPPORT_SECRET and APP_ENV ∈ {test, staging}, else 404 (never in production); namespace fixture records only (audit rows kept) | — (T1-01) | User, BuyerCompany, SupplierCompany, Membership, Invitation, Product, VerificationCase, Document, Upload, EmailOutbox | yes | yes | todo |  |
| TSUP-05 | POST | `/api/test-support/staff-totp` | M1 | test-only | test-support | X-Test-Support-Secret = TEST_SUPPORT_SECRET and APP_ENV ∈ {test, staging}, else 404 (never in production); target is a staff user with an example.test address | — (T1-01) | User, TwoFactor | no | yes | todo |  |

## Entities referenced that are not in spec 09 (for database-engineer)
Upload, Invitation, SupplierBankAccount (encrypted, D-25 J4), FlagRule (D-09), InternalNote, ProductImport (D-10), ModerationAppeal (D-10), HsCode (D-10), SavedSearch (D-10), Collection (D-10), Address, KbArticle, ContactRequest, FxRate (D-07), QuotationTemplate, TradeFlag, Carrier (D-02), ShipmentException, SettlementApproval, NotificationPreference, NotificationTemplate, SlaPolicy, EscalationRule (D-10), CannedResponse, SupportAgentProfile (D-10), SystemSetting, ImpersonationSession. Session is owned by Better Auth.


**Milestone moves (CTO, 29 Nov 2026):** IMP-01..03 → M1 (WF-060 needs impersonation); NPREF-01/02 and RTKT-01..04 → M2 (WF-029 notifications tab and WF-030 `/buyer/support`). The ticket entity and requester-side ticket flow therefore ship in M2; the support-agent console stays M5. HELP-01/02 (M2) read published `KbArticle` rows seeded in M2.

## Contract notes (M0, 29 Nov 2026)
- **AUTH-01**: a duplicate email answers 200 with `token: null` and a synthetic user; no account is created or changed, no code is sent and no audit row is written (anti-enumeration, BR-AUTH-06).
- **AUTH-02**: the staff console forms send `portal: "staff"`; an account without a staff role is refused before the password check with the same 401 `INVALID_EMAIL_OR_PASSWORD` an unknown email gets (no session, no 2FA challenge, not counted towards the lock) and an audit row `staff.sign_in.refused` (BR-AUTH-14). Staff without TOTP get a restricted session; ME-01 and every /api/v1 call then return 403 `two_factor_required` with `details.twoFactorEnrolled`.
- **AUTH-07**: `redirectTo` is whitelisted to `/auth/reset` or `/auth/reset?portal=admin|support`; the portal is carried through the e-mailed link so staff return to their console sign-in.
- **ME-02**: audited (`session.workspace_switched`).
- **CFG-01**: `auth.passwordMinLength` and `auth.otpExpiryMinutes` expose the active policy to the auth screens.
- **UPL-07 / UPL-08**: local storage driver only (development and test; 404 in production), authorised by HMAC tokens, not cookies. **UPL-09**: public files only, cached for a day at the edge.

## Contract notes (M1, 30 Nov 2026)
- **SUP-06 is not an endpoint** (CTO decision 2). WF-036 "Submit profile for review" calls **VER-05**, which is Owner only (`supplier.verification.submit`).
- **ADR-005 optimistic concurrency.** SupplierCompany, Product and Category responses carry `version`. SONB-03, SUP-02, PRD-04, ACAT-03, ACAT-07 and MOD-06 bodies require it; ACAT-08 takes it as a query parameter. A stale value answers 409 `CONFLICT` with `details.reason = stale_version` and `details.currentVersion`.
- **Role fixes (spec 12 wins):** VER-05 → owner; PRD-06/07/08/11 and PRD-12..15 → owner, manager (`supplier.products.manage`); SUP-02 legal fields need `supplier.company.legal.manage` (Owner; Manager gets 403 `missing_permission`); AUSR-07 → super_admin (`admin.users.export`); ASUP-01/02/06/08 add moderator (`admin.suppliers.view`); ASUP-07 → super_admin, verification (`admin.suppliers.decide`). Also FLAG-01 → super_admin, verification: spec 12 puts the flag-rules editor in `admin.settings.verification`, which Moderator does not hold.
- **Invite acceptance (CTO decision 4, M-8).** `/auth/invite/[token]` calls TEAM-08 (lookup, public), then TEAM-09 (create the account and accept, public) or AUTH-02 + TEAM-06 (existing account). One flow serves supplier, buyer and staff invitations. No session is created by TEAM-09; staff then sign in on the staff portal and enrol TOTP (AUTH-09, WF-057). Resend: TEAM-07 (team) and AUSR-13 (staff); list and revoke staff invitations: AUSR-11 and AUSR-12.
- **Flag hits.** FLAG-06 resolves a hit (`dismissed` / `actioned`) and never changes the target. FlagRule gains `action` (flag, hold, warn); `warn` and FLAG-05 dry run are behind `FF_FLAG_RULE_EXTRAS`.
- **VCASE-13** is the cross-supplier audit trail for WF-088 at `/admin/verification/audit`; VCASE-11 stays the per-case history tab. Both exports (ASUP-09, VCASE-14) are behind `FF_EXTRA_EXPORTS` (off). ASUP-09 reuses `admin.users.export` because spec 12 has no supplier export key.
- **Behaviour flags.** Endpoints that are always served but change with a proposed flag list them in OpenAPI `x-behaviour-flags`: VER-05 (FF_VERIFICATION_SUBMIT_CHECK, FF_VERIFICATION_NEW_CASE), VCASE-07 (FF_VERIFICATION_PARTIAL_APPROVE), PRD-04 (FF_PRODUCT_REVISION_REPLACE), MOD-01 (FF_MODERATION_PRIORITY), PRD-02/PRD-04/ACAT-03 (FF_CATEGORY_HIDDEN_RULES), PRD-05 (FF_UNVERIFIED_SUPPLIER_LISTING), PRD-07 (FF_PRODUCT_LIFECYCLE_EXT), FLAG-02/03 (FF_FLAG_RULE_EXTRAS), VER-01 (FF_BANK_CERT_REQUIRED), CRON-01 (FF_AUTO_DOWNGRADE).
- **TSUP-01..05 (T1-01)** live outside `/api/v1` under `/api/test-support/*`. They are tagged `x-internal` and `x-non-production`, and they act only on `example.test` addresses. They answer 404 unless `APP_ENV` is test or staging **and** `X-Test-Support-Secret` matches `TEST_SUPPORT_SECRET`. A wrong secret also gets 404, never 401 or 403. They are never available in production.
