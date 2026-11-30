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
| WF-031 |  |  |  |  |  |  | todo |  |
| WF-032 |  |  |  |  |  |  | todo |  |
| WF-033 |  |  |  |  |  |  | todo |  |
| WF-034 |  |  |  |  |  |  | todo |  |
| WF-035 |  |  |  |  |  |  | todo |  |
| WF-036 |  |  |  |  |  |  | todo |  |
| WF-037 |  |  |  |  |  |  | todo |  |
| WF-038 |  |  |  |  |  |  | todo |  |
| WF-039 |  |  |  |  |  |  | todo |  |
| WF-040 |  |  |  |  |  |  | todo |  |
| WF-041 |  |  |  |  |  |  | todo |  |
| WF-042 |  |  |  |  |  |  | todo |  |
| WF-043 |  |  |  |  |  |  | todo |  |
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
| WF-059 |  |  |  |  |  |  | todo |  |
| WF-060 |  |  |  |  |  |  | todo |  |
| WF-061 |  |  |  |  |  |  | todo |  |
| WF-062 |  |  |  |  |  |  | todo |  |
| WF-063 |  |  |  |  |  |  | todo |  |
| WF-064 |  |  |  |  |  |  | todo |  |
| WF-065 |  |  |  |  |  |  | todo |  |
| WF-066 |  |  |  |  |  |  | todo |  |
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
| WF-085 |  |  |  |  |  |  | todo |  |
| WF-086 |  |  |  |  |  |  | todo |  |
| WF-087 |  |  |  |  |  |  | todo |  |
| WF-088 |  |  |  |  |  |  | todo |  |
| WF-089 |  |  |  |  |  |  | todo |  |
| WF-090 |  |  |  |  |  |  | todo |  |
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
| WF-115 | F-SHELL-06, F-AUTH-09, F-AUTH-10 | account menu + workspace switcher; permission-denied state | ME-01, ME-02, AUTH-03 | User, Membership, Session, AuditLog | authenticated (D-13 role-aware) | e2e/shell/account-menu.spec.ts; e2e/shell/console-shell.spec.ts; e2e/security/console-boundaries.spec.ts ("a buyer sees Permission Denied on /admin and /support", "the impersonation endpoints do not exist"); tests/api/me-onboarding.api.test.ts; e2e/shell/review-a11y-ux.spec.ts | Done | 9ede5e2 `./scripts/verify.sh M0` PASS 29 Nov 2026 (e2e 617 passed / 0 failed / 33 skipped; api 129; unit 273) |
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
