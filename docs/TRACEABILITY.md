# Requirements traceability matrix

One row per WF-ID: Requirement → Feature → Wireframe → Route → API → Entity → Permission → Test → Status → Evidence.

Owner: product-analyst (link columns), qa/CTO (Status and Evidence, only after tests ran). `scripts/trace-check.mjs` requires `Status = Done`, non-empty Evidence, and a test tagged `@WF-xxx` for every in-scope screen in a milestone. Use `Done` only per the definition of done in CLAUDE.md.

| WF-ID | Features | Route | API IDs | Entities | Roles | Tests | Status | Evidence |
|---|---|---|---|---|---|---|---|---|
| WF-001 |  |  |  |  |  |  | todo |  |
| WF-002 |  |  |  |  |  |  | todo |  |
| WF-003 |  |  |  |  |  |  | todo |  |
| WF-004 |  |  |  |  |  |  | todo |  |
| WF-005 |  |  |  |  |  |  | todo |  |
| WF-006 |  |  |  |  |  |  | todo |  |
| WF-007 |  |  |  |  |  |  | todo |  |
| WF-008 |  |  |  |  |  |  | todo |  |
| WF-009 |  |  |  |  |  |  | todo |  |
| WF-010 |  |  |  |  |  |  | todo |  |
| WF-011 |  |  |  |  |  |  | todo |  |
| WF-012 |  |  |  |  |  |  | todo |  |
| WF-013 |  |  |  |  |  |  | todo |  |
| WF-014 |  |  |  |  |  |  | todo |  |
| WF-015 |  |  |  |  |  |  | todo |  |
| WF-016 |  |  |  |  |  |  | todo |  |
| WF-017 |  |  |  |  |  |  | todo |  |
| WF-018 |  |  |  |  |  |  | todo |  |
| WF-019 |  |  |  |  |  |  | todo |  |
| WF-020 |  |  |  |  |  |  | todo |  |
| WF-021 |  |  |  |  |  |  | todo |  |
| WF-022 |  |  |  |  |  |  | todo |  |
| WF-023 |  |  |  |  |  |  | todo |  |
| WF-024 |  |  |  |  |  |  | todo |  |
| WF-025 |  |  |  |  |  |  | todo |  |
| WF-026 |  |  |  |  |  |  | todo |  |
| WF-027 |  |  |  |  |  |  | todo |  |
| WF-028 |  |  |  |  |  |  | todo |  |
| WF-029 |  |  |  |  |  |  | todo |  |
| WF-030 |  |  |  |  |  |  | todo |  |
| WF-031 | F-SUP-01, F-SUP-02 | /auth/sign-up?type=supplier → /auth/verify-email → /onboarding/supplier (step 1) | AUTH-01, AUTH-05, AUTH-06, SONB-01, SONB-02, SONB-03, CAT-01 | User, SupplierCompany, Membership, VerificationCase, AuditLog | public → supplier:owner | e2e/supplier/registration.spec.ts ("register in three steps, upload documents and submit for verification", "Save & Exit keeps progress…", "server errors keep the form and show a reference", "signed-out visitors are sent to sign-in", "a supplier team member who is not the Owner can't open the registration", "an Owner whose registration is finished goes to the Verification Center"); e2e/auth/sign-up.spec.ts (supplier path lands on step 1); tests/api/supplier-onboarding.api.test.ts (SONB-01..03, API only) | in_progress | 87ccf0b + ad604b4: local `pnpm e2e e2e/supplier` 135 passed (5 widths); full `pnpm e2e` 852 passed / 0 failed / 33 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-032 | F-SUP-03 | /onboarding/supplier (step 2) | SONB-02, SONB-03, SUP-03, SUP-04, VER-02, UPL-01, UPL-02 | SupplierCompany, SupplierBankAccount, Document, FileObject, AuditLog | supplier:owner (bank account: owner, finance per D-25 J4) | e2e/supplier/registration.spec.ts ("register in three steps…": legal fields, document uploads VER-02, encrypted bank last 4, D-25 J5 type check; "Save & Exit … stale save shows the conflict banner"); tests/api/supplier-onboarding.api.test.ts (SONB-02/03); tests/api/supplier-company.api.test.ts (SUP-03/04) (API only) | in_progress | 87ccf0b + ad604b4: local `pnpm e2e e2e/supplier` 135 passed (5 widths); full `pnpm e2e` 852 passed / 0 failed / 33 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-033 | F-SUP-04 | /onboarding/supplier (step 3) | SONB-02, SONB-03, SONB-04, TEAM-02, UPL-01, UPL-02 | SupplierCompany, TeamInvite, VerificationCase, FileObject, AuditLog | supplier:owner | e2e/supplier/registration.spec.ts ("register in three steps…": factory, factory evidence upload, TEAM-02 invite, three consents SONB-04, Submit for Verification VER-05); tests/api/supplier-onboarding.api.test.ts (SONB-02..04); tests/api/supplier-team.api.test.ts (TEAM-02) (API only) | in_progress | 87ccf0b + ad604b4: local `pnpm e2e e2e/supplier` 135 passed (5 widths); full `pnpm e2e` 852 passed / 0 failed / 33 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-034 | F-VER-01, F-VER-03, F-VER-04 | /supplier/verification | VER-01, VER-02, VER-03, VER-04, VER-05, VPOL-01, UPL-01, UPL-02, UPL-05, CRON-01 | VerificationCase, Document, FileObject, Notification, AuditLog | supplier:all (view); owner, manager (documents); owner (submit) | e2e/supplier/verification.spec.ts ("a submitted case: status, locked documents, history", "a rejected case shows the decision and the reviewer notes", "a verified supplier keeps its level; viewers see the read-only center", "a buyer without a supplier company is offered supplier registration", "loading skeleton, then an error with reference and Try Again", "the Owner uploads documents and submits for review", "role boundaries: Manager uploads but can't submit; Sales only views") | in_progress | 87ccf0b + ad604b4: local `pnpm e2e e2e/supplier` 135 passed (5 widths); full `pnpm e2e` 852 passed / 0 failed / 33 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-035 | F-SUP-05, F-MISC-02 | /supplier | SUP-01, SUP-05, NTF-01 | SupplierCompany, Product, VerificationCase, Document, Inquiry, Rfq, Quotation, Order, Shipment, Settlement | supplier:all (finance tiles masked without finance access) | e2e/supplier/dashboard.spec.ts ("the Owner sees KPIs, verification status, tasks and activity from SUP-05", "finance figures are masked for roles without finance access", "an unfinished registration is the first thing the Owner sees", "error state with reference and Try Again", "buyers and signed-out visitors don't reach the supplier dashboard"); e2e/shell/portal-shell.spec.ts; tests/api/supplier-company.api.test.ts (SUP-01, SUP-05, API only) | in_progress | 87ccf0b + ad604b4: local `pnpm e2e e2e/supplier` 135 passed (5 widths); full `pnpm e2e` 852 passed / 0 failed / 33 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-036 | F-SUP-06 | /supplier/company | SUP-01, SUP-02, VER-02, VER-03, UPL-01, UPL-02, UPL-09 | SupplierCompany, Document, VerificationCase, FileObject, AuditLog | supplier:all (view); owner, manager (edit); owner (legal fields, submit for review) | e2e/supplier/company-profile.spec.ts ("viewers see the profile read-only", "a Manager edits the profile but not the legal details", "legal details are locked while verification is in review", "the Owner saves changes (SUP-02), sees validation and the stale-version banner", "the Owner changes a licence number (legal field) and a Sales member can't save at all"); tests/api/supplier-company.api.test.ts (SUP-01, SUP-02, API only) | in_progress | 87ccf0b + ad604b4: local `pnpm e2e e2e/supplier` 135 passed (5 widths); full `pnpm e2e` 852 passed / 0 failed / 33 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-037 | F-SUP-07 | /supplier/settings/team | TEAM-01, TEAM-02, TEAM-03, TEAM-04, TEAM-05, TEAM-06 | Membership, TeamInvite, User, AuditLog | supplier:owner; invitee: authenticated | tests/api/supplier-team.api.test.ts (TEAM-01..05, TEAM-07); tests/api/invitations.api.test.ts (TEAM-06, TEAM-08, TEAM-09) (API only) | todo |  |
| WF-038 | F-PROD-01 | /supplier/products | PRD-01, PRD-05, PRD-06, PRD-07, PRD-08, PRD-09, PRD-10, PRD-11 | Product, ProductRevision, AuditLog | supplier:all (view); owner, manager, sales (write); owner, manager (archive, delete, bulk) |  | todo |  |
| WF-039 | F-PROD-02 | /supplier/products/:id | PRD-03, PRD-06, PRD-09, PRD-10 | Product, ProductRevision, ProductImage, AuditLog | supplier:all (view); owner, manager, sales (duplicate); owner, manager (archive) |  | todo |  |
| WF-040 | F-PROD-03 | /supplier/products/new | CAT-01, CAT-02, PRD-02, PRD-04, PRD-05, HS-06, UPL-01, UPL-02 | Product, ProductImage, Category, CategoryAttribute, HsCode, FileObject, FlagRule, AuditLog | supplier:owner, manager, sales |  | todo |  |
| WF-041 | F-PROD-04 | /supplier/products/:id/edit | CAT-02, PRD-03, PRD-04, PRD-05, HS-06, UPL-01, UPL-02 | Product, ProductRevision, ProductImage, FileObject, AuditLog | supplier:owner, manager, sales |  | todo |  |
| WF-042 | F-PROD-05 | /supplier/products/import | PRD-12, PRD-13, PRD-14, PRD-15, UPL-01, UPL-02 | ProductImport, Product, FileObject, AuditLog | supplier:owner, manager (supplier.products.manage); flag FF_PRODUCT_CSV_IMPORT (D-10) |  | todo |  |
| WF-043 | F-PROD-06 | /supplier/products/:id (appeal) | PRD-03, PRD-10, PRD-16, MOD-08, MOD-09, UPL-01, UPL-02 | ModerationAppeal, Product, ProductRevision, FileObject, AuditLog | supplier:owner, manager, sales (appeal); staff:super_admin, moderator (decide); flag FF_MODERATION_APPEALS (D-10) |  | todo |  |
| WF-044 |  |  |  |  |  |  | todo |  |
| WF-045 |  |  |  |  |  |  | todo |  |
| WF-046 |  |  |  |  |  |  | todo |  |
| WF-047 |  |  |  |  |  |  | todo |  |
| WF-048 |  |  |  |  |  |  | todo |  |
| WF-049 |  |  |  |  |  |  | todo |  |
| WF-050 |  |  |  |  |  |  | todo |  |
| WF-051 |  |  |  |  |  |  | todo |  |
| WF-052 |  |  |  |  |  |  | todo |  |
| WF-053 |  |  |  |  |  |  | todo |  |
| WF-054 |  |  |  |  |  |  | todo |  |
| WF-055 |  |  |  |  |  |  | todo |  |
| WF-056 | F-AUTH-05, F-AUTH-08, F-AUTH-09 | /admin/sign-in; /auth/forgot?portal=admin | AUTH-02, AUTH-04, AUTH-07, AUTH-08, ME-01 | User, Session, StaffRoleAssignment, AuditLog | public → staff (all 7 roles); buyer/supplier refused | e2e/auth/staff.spec.ts ("admin sign-in screen", "first staff sign-in enrols TOTP", "a buyer account is refused"); e2e/auth/staff-recovery.spec.ts ("admin: Forgot password → … back to /admin/sign-in", "a buyer gets the generic error, no session cookie …"); e2e/security/console-boundaries.spec.ts ("visitors are sent to each console's own sign-in"); tests/api/permission-boundaries.api.test.ts; e2e/auth/staff-idle-timeout.spec.ts; tests/api/security-staff-2fa.api.test.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-057 | F-AUTH-06, F-AUTH-08 | /admin/sign-in?step=two-factor | AUTH-09, AUTH-10, AUTH-11, ME-01 | User, Session, TwoFactor, AuditLog | staff (all 7 roles) | e2e/auth/staff.spec.ts ("first staff sign-in enrols TOTP", "a later staff sign-in asks for the code"); e2e/security/console-boundaries.spec.ts ("a password-only staff session is held at the 2FA step"); tests/api/staff-2fa.api.test.ts; tests/api/permission-boundaries.api.test.ts ("staff without TOTP in this session"); e2e/auth/staff-idle-timeout.spec.ts; tests/api/security-staff-2fa.api.test.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-058 |  |  |  |  |  |  | todo |  |
| WF-059 | F-ADM-01, F-ADM-04 | /admin/users | AUSR-01, AUSR-03, AUSR-07, AUSR-08, AUSR-09, TEAM-06 | User, Membership, StaffRoleAssignment, TeamInvite (staff invite), Session, AuditLog | staff:all 7 (view); super_admin, operations (suspend); super_admin (export, invite staff) |  | todo |  |
| WF-060 | F-ADM-02, F-ADM-03 | /admin/users/:id | AUSR-02, AUSR-03, AUSR-04, AUSR-05, AUSR-06, IMP-01, IMP-02, IMP-03 | User, Membership, Session, StaffRoleAssignment, ImpersonationSession, AuditLog | staff:all 7 (view); super_admin, operations (suspend, reset); support (reset link only); super_admin (staff roles); super_admin, support (impersonate) |  | todo |  |
| WF-061 | F-ADM-05 | /admin/suppliers | ASUP-01, ASUP-02, ASUP-03, ASUP-04, ASUP-05, ASUP-06, ASUP-07, ASUP-08, VCASE-06, VCASE-07, VCASE-08 | SupplierCompany, VerificationCase, Product, InternalNote, SupplierFlag, AuditLog | staff:all 7 (view, Moderator per B-27); super_admin, verification (decide) |  | todo |  |
| WF-062 | F-ADM-07 | /admin/verification/:caseId | VCASE-02, VCASE-03, VCASE-04, VCASE-05, VCASE-06, VCASE-07, VCASE-08, VCASE-09, VCASE-11, AUSR-01 (reviewer picker), UPL-05 | VerificationCase, Document, SupplierCompany, FileObject, AuditLog | staff:super_admin, verification, moderator, operations, disputes, support (view); super_admin, verification (review) | e2e/verification/console.spec.ts; e2e/verification/boundaries.spec.ts (triage viewer + start review + request info, escalate, seeded states, role boundaries) | in_progress | 5556ed4 + 6c98b53 + b7778c2: local Playwright `e2e/verification` + `e2e/shell/workspace-home.spec.ts` 56 passed / 0 failed / 64 skipped (run-once tests at other widths), and `e2e/verification e2e/shell e2e/security` 339 passed / 0 failed / 91 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-063 | F-ADM-11, F-ADM-35 | /admin/moderation | MOD-01, MOD-08 | Product, ProductRevision, ModerationAppeal, FlagRule, flag hits (see scope.md schema gaps) | staff:super_admin, verification, moderator, operations, disputes, support (view) |  | todo |  |
| WF-064 | F-ADM-12 | /admin/moderation/:productId | MOD-02, MOD-03, MOD-04, MOD-05, MOD-06, MOD-07, MOD-09, UPL-05 | Product, ProductRevision, Category, ModerationAppeal, FlagRule, AuditLog | staff:view roles as WF-063; super_admin, moderator (decide) |  | todo |  |
| WF-065 | F-ADM-13, F-ADM-36 | /admin/categories | ACAT-01, ACAT-02, ACAT-03, ACAT-04, ACAT-05, ACAT-06, ACAT-07, CAT-01, UPL-01, UPL-02 | Category, CategoryAttribute, Product, AuditLog | staff:super_admin, moderator |  | todo |  |
| WF-066 | F-ADM-14 | /admin/categories/hs-codes | HS-01, HS-02, HS-03, HS-04, HS-05, HS-06 | HsCode, CategoryHsCode, Category, AuditLog | staff:super_admin, moderator; flag FF_HS_CODE_MAPPING (D-10) |  | todo |  |
| WF-067 |  |  |  |  |  |  | todo |  |
| WF-068 |  |  |  |  |  |  | todo |  |
| WF-069 |  |  |  |  |  |  | todo |  |
| WF-070 |  |  |  |  |  |  | todo |  |
| WF-071 |  |  |  |  |  |  | todo |  |
| WF-072 |  |  |  |  |  |  | todo |  |
| WF-073 |  |  |  |  |  |  | todo |  |
| WF-074 |  |  |  |  |  |  | todo |  |
| WF-075 |  |  |  |  |  |  | todo |  |
| WF-076 | F-AUTH-07 | /support/sign-in; /auth/forgot?portal=support | AUTH-02, AUTH-07, AUTH-08, AUTH-09, AUTH-10, AUTH-11, ME-01 | User, Session, StaffRoleAssignment, AuditLog | public → staff (console.support.access) | e2e/auth/staff.spec.ts ("support agent signs in with password + TOTP"); e2e/auth/staff-recovery.spec.ts ("support: Forgot password → … back to /support/sign-in"); e2e/security/console-boundaries.spec.ts ("a 2FA-verified support agent is denied the buyer and supplier portals") | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-077 |  |  |  |  |  |  | todo |  |
| WF-078 |  |  |  |  |  |  | todo |  |
| WF-079 |  |  |  |  |  |  | todo |  |
| WF-080 |  |  |  |  |  |  | todo |  |
| WF-081 |  |  |  |  |  |  | todo |  |
| WF-082 |  |  |  |  |  |  | todo |  |
| WF-083 |  |  |  |  |  |  | todo |  |
| WF-084 |  |  |  |  |  |  | todo |  |
| WF-085 | F-ADM-06 | /admin/verification | VCASE-01, VCASE-02, VCASE-12, CRON-01 | VerificationCase, Document, SupplierCompany | staff:super_admin, verification, moderator, operations, disputes, support | e2e/verification/console.spec.ts; e2e/verification/boundaries.spec.ts ("@WF-085 KPIs, queue tabs…", role boundaries) | in_progress | 5556ed4 + 6c98b53 + b7778c2: local Playwright `e2e/verification` + `e2e/shell/workspace-home.spec.ts` 56 passed / 0 failed / 64 skipped (run-once tests at other widths), and `e2e/verification e2e/shell e2e/security` 339 passed / 0 failed / 91 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-086 | F-ADM-07 | /admin/verification/:caseId/review (compliance view) | VCASE-03, VCASE-04, VCASE-05, VCASE-06, VCASE-07, VCASE-08, VCASE-09, VCASE-10, ASUP-05, UPL-05 | VerificationCase, Document (review_data), InternalNote, SupplierCompany, AuditLog | staff:view roles as WF-062; super_admin, verification (review) | e2e/verification/console.spec.ts; e2e/verification/boundaries.spec.ts (approve, reject with reason + note, legal-field re-review applies pending changes, role boundaries) | in_progress | 5556ed4 + 6c98b53 + b7778c2: local Playwright `e2e/verification` + `e2e/shell/workspace-home.spec.ts` 56 passed / 0 failed / 64 skipped (run-once tests at other widths), and `e2e/verification e2e/shell e2e/security` 339 passed / 0 failed / 91 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-087 | F-VER-02 | /supplier/verification/resubmit | VER-01, VER-03, VER-05, UPL-01, UPL-02 | Document, VerificationCase, FileObject, AuditLog | supplier:owner, manager (documents); owner (resubmit) | e2e/supplier/verification.spec.ts ("info requested: resubmit the corrected document with a note", "nothing to resubmit unless the team asked for information", "a session that ended shows sign-in again…") | in_progress | 87ccf0b + ad604b4: local `pnpm e2e e2e/supplier` 135 passed (5 widths); full `pnpm e2e` 852 passed / 0 failed / 33 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-088 | F-ADM-08, F-MISC-01 | /admin/verification/audit (cross-supplier trail, CTO decision 1); per-case history on /admin/verification/:caseId/review | VCASE-13, VCASE-14 (FF_EXTRA_EXPORTS, off), VCASE-11, AUSR-01 (reviewer filter) | AuditLog, VerificationCase | staff:super_admin, verification, moderator, operations, disputes, support (audit own area) | e2e/verification/console.spec.ts; e2e/verification/boundaries.spec.ts ("@WF-088 cross-supplier trail with search, event, reviewer and date filters", role boundaries) | in_progress | 5556ed4 + 6c98b53 + b7778c2: local Playwright `e2e/verification` + `e2e/shell/workspace-home.spec.ts` 56 passed / 0 failed / 64 skipped (run-once tests at other widths), and `e2e/verification e2e/shell e2e/security` 339 passed / 0 failed / 91 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-089 | F-ADM-09 | /legal/verification-criteria | VPOL-01 | SystemSetting | public | e2e/supplier/verification-criteria.spec.ts ("levels and required documents come from VPOL-01; the page is read-only"); tests/api/verification-criteria-category.api.test.ts (VPOL-01, API only) | in_progress | 87ccf0b + ad604b4: local `pnpm e2e e2e/supplier` 135 passed (5 widths); full `pnpm e2e` 852 passed / 0 failed / 33 skipped, 29 Nov 2026 (frontend-engineer run; awaiting qa + verify.sh) |
| WF-090 | F-ADM-10, F-ADM-34 | /admin/settings/verification | FLAG-01, FLAG-02, FLAG-03, FLAG-04 | FlagRule, SupplierFlag (flag hits), AuditLog | staff:super_admin, verification, moderator (view); super_admin, verification (edit) |  | todo |  |
| WF-091 |  |  |  |  |  |  | todo |  |
| WF-092 |  |  |  |  |  |  | todo |  |
| WF-093 |  |  |  |  |  |  | todo |  |
| WF-094 |  |  |  |  |  |  | todo |  |
| WF-095 |  |  |  |  |  |  | todo |  |
| WF-096 |  |  |  |  |  |  | todo |  |
| WF-097 |  |  |  |  |  |  | todo |  |
| WF-098 |  |  |  |  |  |  | todo |  |
| WF-099 |  |  |  |  |  |  | todo |  |
| WF-100 |  |  |  |  |  |  | todo |  |
| WF-101 |  |  |  |  |  |  | todo |  |
| WF-102 |  |  |  |  |  |  | todo |  |
| WF-103 |  |  |  |  |  |  | todo |  |
| WF-104 |  |  |  |  |  |  | todo |  |
| WF-105 |  |  |  |  |  |  | todo |  |
| WF-106 |  |  |  |  |  |  | todo |  |
| WF-107 |  |  |  |  |  |  | todo |  |
| WF-108 |  |  |  |  |  |  | todo |  |
| WF-109 |  |  |  |  |  |  | todo |  |
| WF-110 | F-SHELL-01, F-SHELL-05 | marketplace header; portal/console top bar (/buyer, /supplier, /admin, /support) | CAT-01, CFG-01, ME-01, NTF-02, AUTH-04 | Category, SystemSetting, User, Membership, Notification | public, buyer, supplier, staff | e2e/shell/header.spec.ts; e2e/shell/portal-shell.spec.ts; e2e/shell/console-shell.spec.ts ("super admin: admin shell with spec 03 groups"); e2e/shell/search.spec.ts; e2e/shell/review-a11y-ux.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-111 | F-SHELL-02 | mobile header + buyer bottom nav (<768px); portal drawer | CAT-01, ME-01 | Category, Membership | public, buyer, supplier, staff | e2e/shell/mobile-nav.spec.ts; e2e/shell/portal-shell.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-112 | F-SHELL-03 | mega menu (marketplace header) | CAT-01 | Category | public | e2e/shell/mega-menu.spec.ts ("lists the seeded categories", "is keyboard operable") | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-113 | F-SHELL-04 | search overlay → /search?q=&type= | — (client; recent searches in localStorage) | — | public | e2e/shell/search.spec.ts | in_progress | M0 delivered the overlay shell (open/close, scope, recent searches; e2e/shell/search.spec.ts at 6e148b9). Results + /search land in M2 (D-27). |
| WF-114 | F-SHELL-08, F-PLAT-04 | notifications panel (all shells); centre link /buyer/notifications is M5 (F-NOT-01) | NTF-01, NTF-02, NTF-03, NTF-04 | Notification | authenticated (own notifications only) | e2e/shell/notifications.spec.ts; e2e/shell/notifications-states.spec.ts ("empty state", "error state … Try Again", "opening an unread notification marks it read"); tests/api/notifications.api.test.ts; tests/api/permission-boundaries.api.test.ts ("notifications: another user cannot …") | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-115 | F-SHELL-06, F-AUTH-09, F-AUTH-10 | account menu + workspace switcher; permission-denied state | ME-01, ME-02, AUTH-03 | User, Membership, Session, AuditLog | authenticated (D-13 role-aware) | e2e/shell/account-menu.spec.ts; e2e/shell/console-shell.spec.ts; e2e/security/console-boundaries.spec.ts ("a buyer sees Permission Denied on /admin and /support", "the impersonation endpoints do not exist"); tests/api/me-onboarding.api.test.ts; e2e/shell/review-a11y-ux.spec.ts; e2e/shell/workspace-home.spec.ts (T1-00 role-specific console home, every staff role) | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273); T1-00 27204fa + b7778c2: e2e/shell/workspace-home.spec.ts 8 passed (chromium-1280) and e2e/shell + e2e/security regression green, 29 Nov 2026 (frontend-engineer run; awaiting qa re-test T1-32) |
| WF-116 | F-SHELL-07 | marketplace footer (+ /help, /legal/:doc) | — | — | public | e2e/shell/system-pages.spec.ts ("@WF-116 spec 03 columns, trust badges …"); e2e/shell/help-legal.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-117 | F-UI-01, F-PLAT-12 | /__styleguide/components#wf-117 | — | — | public (dev/staging only) | e2e/design-system/feedback.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-118 | F-UI-02, F-PLAT-12 | /__styleguide/components#wf-118 | — | — | public (dev/staging only) | e2e/design-system/overlays.spec.ts (@WF-118) | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-119 | F-UI-03, F-PLAT-12 | /__styleguide/components#wf-119 | — | — | public (dev/staging only) | e2e/design-system/overlays.spec.ts (@WF-119) | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-120 | F-UI-04, F-PLAT-03 | /__styleguide/components#wf-120 (component) + upload API | UPL-01, UPL-02, UPL-03, UPL-04, UPL-05, UPL-06 | FileObject (Upload), AuditLog | authenticated (owner or same company) | e2e/design-system/upload.spec.ts; e2e/security/console-boundaries.spec.ts ("UPL-01..06 from the browser"); tests/api/uploads.api.test.ts; tests/api/permission-boundaries.api.test.ts ("uploads: …", "an upload client token only authorises its own upload"); tests/api/uploads-permissions.api.test.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-121 | F-UI-06 | /__styleguide/components#wf-121 | — | — | public (dev/staging only) | e2e/design-system/overlays.spec.ts (@WF-121) | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-122 | F-UI-07 | not-found (marketplace and in-portal) (+ /help, /legal/:doc unknown → 404) | — | — | all | e2e/shell/system-pages.spec.ts ("@WF-122 unknown routes return 404"); e2e/shell/portal-shell.spec.ts ("unknown portal paths stay inside the guarded portal"); e2e/shell/help-legal.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-123 | F-UI-08 | error boundary (/__test/error, local only) | HLTH-01 | — | all | e2e/shell/system-pages.spec.ts ("@WF-123 a failing route shows the 500 page") | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-124 | F-UI-09 | /maintenance + banner | CFG-01, HLTH-01 | SystemSetting | public | e2e/shell/system-pages.spec.ts ("@WF-124 /maintenance and the banner follow …"); e2e/shell/maintenance-responsive.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-125 | F-DS-01 | /__styleguide | — | — | public (dev/staging only) | e2e/design-system/tokens.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-126 | F-DS-02 | /__styleguide/components | — | — | public (dev/staging only) | e2e/design-system/components.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-127 | F-DS-03 | /__styleguide/tables | — | — | public (dev/staging only) | e2e/design-system/tables.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-128 | F-DS-04 | /__styleguide/skeletons | — | — | public (dev/staging only) | e2e/design-system/skeletons.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-129 |  |  |  |  |  |  | todo |  |
| WF-130 |  |  |  |  |  |  | todo |  |
| WF-131 | F-AUTH-01, F-AUTH-03 | /auth/sign-in, /auth/forgot, /auth/reset/:token | AUTH-02, AUTH-04, AUTH-07, AUTH-08, ME-01 | User, Session, AuditLog | public | e2e/auth/sign-in.spec.ts; tests/api/auth.api.test.ts; e2e/shell/review-a11y-ux.spec.ts; tests/api/security-auth-allowlist.api.test.ts; tests/api/security-lockout.api.test.ts; tests/api/security-otp-resend.api.test.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
| WF-132 | F-AUTH-02, F-AUTH-04 | /auth/sign-up?type=buyer → /auth/verify-email → /onboarding/buyer | AUTH-01, AUTH-05, AUTH-06, CFG-01, ONB-01 | User, Session, BuyerCompany, Membership, AuditLog | public → buyer:owner | e2e/auth/sign-up.spec.ts; e2e/auth/staff-recovery.spec.ts ("the verify-email screen states the code expiry"); tests/api/auth.api.test.ts; tests/api/me-onboarding.api.test.ts; tests/api/security-otp-resend.api.test.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
