# Task tracker
Owner: project-manager (CTO maintains during M0).

| Task ID | Milestone | Title | Owner agent | IDs (WF/API/entity) | Depends on | Status | Evidence |
|---|---|---|---|---|---|---|---|
| T0-01 | M0 | Monorepo scaffold, toolchain, local PG, CI, verify.config | devops-engineer | /api/health | — | done | 8d2f478..bc58105 |
| T0-02 | M0 | Feature inventory, business rules, roles, workflows | product-analyst | all | — | done | 6526b51 |
| T0-03 | M0 | API inventory + OpenAPI 3.1 (M0/M1 detailed) | api-architect | all API IDs | — | done | 5ff6824, c72f301 |
| T0-04 | M0 | Schema: identity, companies, memberships, staff roles, audit log, notifications, uploads, email outbox, id counters; spec-11 seed | database-engineer | User, BuyerCompany, SupplierCompany, Membership, StaffRole, AuditLog, Notification | T0-01 | done | d0f84c2 |
| T0-05 | M0 | Tokens → Tailwind theme (ADR-DS-001), shared components, styleguide | design-system-engineer | WF-117–121, WF-125–128 | T0-01 | done | fa078fd |
| T0-06 | M0 | Shells: header, mobile nav, mega menu, search overlay, notifications panel, account/workspace switcher, footer, portal/console sidebars | frontend-engineer | WF-110–116 | T0-05, T0-08 | done | 7469cbc, 9ede5e2 |
| T0-07 | M0 | 404 / 500 / maintenance pages | frontend-engineer | WF-122–124 | T0-05 | done | PR #5 |
| T0-08 | M0 | Auth: Better Auth, email verification, staff TOTP mandatory, 30-min staff idle timeout, role model, server guards, audit | backend-engineer | AUTH-*, ME-*, WF-131/132/056/057/076 | T0-03, T0-04 | done | 4df3961 |
| T0-09 | M0 | Auth screens: sign in/up, buyer onboarding, admin login + 2FA, support login | frontend-engineer | WF-131, WF-132, WF-056, WF-057, WF-076 | T0-08 | done | PR #5 |
| T0-10 | M0 | Playwright tests tagged @WF for all 24 M0 screens + permission boundaries | qa | M0 WF-IDs | T0-06..09 | done | c251b8d |
| T0-11 | M0 | Review panel (reviewer, qa, ux-reviewer, accessibility) | reviewers | — | T0-10 | done | docs/reviews/M0 (BLOCKING=0) |
| T0-12 | M0 | Docs sync | tech-writer | — | T0-11 | done | 6db98ec |
| T0-13 | M0 | verify.sh M0, PR to develop, merge-milestone | CTO | — | T0-12 | done | 2ce13e9 (PR #5 merged) |
| T0-14 | M0 | Vercel preview deploy + `/api/health` db ok | devops-engineer | — | B-01 | done | 2ce13e9 staging READY, /api/health db ok |
| T1-00 | M1 | Role-specific workspace home (UX R2 N1): switcher and denial CTA go to the first console nav item the role can see | frontend-engineer | WF-115 | M1 admin pages | todo | |
| T1-01 | M1 | Remote e2e harness: test-support API (test/staging only, secret header) for OTP/outbox and fixtures so the full suite runs against staging (needed for M6) | backend-engineer + qa | — | — | todo | |
