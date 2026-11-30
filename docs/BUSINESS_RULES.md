# Business rules

Owner: product-analyst. Written 29 Nov 2026 on `m0-foundations`.

Only `approved` rules may be enforced in code. A rule is `approved` only when its source is `docs/spec/00–13`, a `CLAUDE.md` fixed rule, or a founder ruling / ADR in `docs/DECISIONS.md` (D-25 makes J1–J5 approved). Rules that come only from a wireframe, or that fill a gap in the spec, are `proposed`. Each proposed rule has a `docs/BLOCKERS.md` row and a flag that stays **off** until the founder approves it. D-10 screens are the exception: their flags default on in staging (D-10). `rejected` rows record wireframe behaviour that a ruling or a higher source overrides, so that nobody builds it.

**Enforced in:**
- `server` means the API/service layer, inside the same transaction as the write.
- `job` means a scheduled job that uses the injectable clock.
- `db` means a constraint.
- `UI` means presentation only, and is never the only enforcement.

State-machine transitions are listed in full in `docs/WORKFLOWS.md`. The rules below reference them rather than repeat them.

| BR-ID | Rule | Source | Status (approved/proposed/rejected) | Enforced in | Tests | Flag |
|---|---|---|---|---|---|---|
| BR-GEN-01 | Status names, API enums, UI labels and badge colours match spec 08 exactly; transitions not listed in WORKFLOWS.md are rejected with 409 | 08 intro, 13 DoD, CLAUDE.md | approved | server, UI | todo | — |
| BR-GEN-02 | Every entity has `id` (uuid) and an immutable unique `public_id` with prefix ORD-, RFQ-, INQ-, QT-, SHP-, TKT-, DSP-, SUP-, BUY-, PRD-, INV-, STL- | 00 Conventions, 09, CLAUDE.md | approved | db, server | todo | — |
| BR-GEN-03 | Money is stored as integer minor units (`amount_minor bigint`) + ISO 4217 `currency`; no floating point | 00, 09, CLAUDE.md | approved | db, server | todo | — |
| BR-GEN-04 | Currencies: USD (default display) and BDT; user chooses display currency; orders store `fx_rate_to_usd`; invoices keep their own currency; FX rates are display/reporting only | 01 In scope, 04 §13, 09 Order, D-07 | approved | server, UI | todo | — |
| BR-GEN-05 | Dates display as `24 Nov 2026`; stored as UTC ISO 8601 | 00 Conventions, CLAUDE.md | approved | UI, db | todo | — |
| BR-GEN-06 | Every state change on an order, RFQ, quotation, verification, dispute, ticket or settlement writes an AuditLog row in the same transaction | CLAUDE.md, 06 §13 | approved | server | todo | — |
| BR-GEN-07 | Every write action is audit-logged with actor, actor role, action, entity type/ID, before, after, IP, user agent | 12 intro, 06 intro, 06 §13, 09 AuditLog | approved | server | todo | — |
| BR-GEN-08 | AuditLog is append-only and immutable: no update or delete path exists | 06 §13, 09 | approved | db, server | todo | — |
| BR-GEN-09 | Every endpoint checks a permission key and a resource-ownership rule on the server (ROLES_AND_PERMISSIONS) | CLAUDE.md, 12 intro | approved | server | todo | — |
| BR-GEN-10 | The UI hides or disables controls the user may not use; a disabled control has a tooltip giving the reason | 12 intro, 10 §1 | approved | UI | todo | — |
| BR-GEN-11 | All inputs are validated at the API boundary with Zod schemas shared with the frontend | CLAUDE.md, ADR-001 | approved | server, UI | todo | — |
| BR-GEN-12 | Edits carry a version; a stale version returns 409 and the UI shows "This … was updated by … Reload to see changes." | 10 §5 | approved | server, UI | todo | — |
| BR-GEN-13 | RFQ, product and quotation drafts autosave every 10 s and on blur ("Saved · 10:42") | 10 §5 | approved | UI, server | todo | — |
| BR-GEN-14 | Destructive or irreversible actions need a confirm dialog that names the object and consequence | 10 §1 | approved | UI | todo | — |
| BR-GEN-15 | Every displayed ID links to its detail page in the viewer's own app; notifications deep-link to the object and tab | 03 Cross-linking | approved | UI | todo | — |
| BR-GEN-16 | English is the only UI language; language selector disabled "English only at launch" | 01 Out of scope, D-04 | approved | UI | todo | — |
| BR-GEN-17 | Search uses Postgres FTS + pg_trgm with typo tolerance and synonym lists (e.g. hessian = jute, tee = t-shirt); facets match 04 §2 filters | 09 Search, ADR-001, 04 §2 | approved | server | todo | — |
| BR-GEN-18 | Copyright year is computed (current year) | D-23 | approved | UI | todo | — |
| BR-GEN-19 | Proposed features run behind named flags: D-10 flags default on in staging, all other proposed flags default off | CLAUDE.md, D-10 | approved | server, UI | todo | — |
| BR-GEN-21 | Exception to BR-GEN-07: marking notifications read (NTF-03, NTF-04) is not audit-logged, because read state is per-user UI state, not a business state change (review M0 N2). Until approved, BR-GEN-07 applies and both write `notification.read` / `notification.read_all` audit rows | Review M0 N2; BR-GEN-07 says "every write action", so the exception needs a ruling | proposed | server | tests/api/notifications-workspace.api.test.ts (audit rows written while proposed) | — (B-47; approved behaviour is the default, so no flag) |
| BR-GEN-20 | Extra display-ID prefixes VC-, STF-, KB-, EXC-, ADJ-, FR-, AUD- | 11 (VC-), WF-059/074/082/090/098 | proposed | db | todo | — (B-33) |
| BR-GEN-22 | Status labels that spec 08 does not define: "Under Review" for a verification case (WF-062, WF-086) or a product (WF-063), and an "In review" moderation step (WF-064 history). Use the spec labels `In Review` (case) and `Pending Review` (product) | BR-GEN-01, 08 §F, 08 §G | rejected | — | — | — |
| BR-AUTH-01 | 2FA (TOTP) is mandatory for every staff account and cannot be disabled | CLAUDE.md, 12 Rules, 06 §1, §14 | approved | server | todo | — |
| BR-AUTH-02 | Staff sessions time out after 30 min of inactivity; timeout modal, sign in again, return to page | CLAUDE.md, 12 Rules, 06 §1 | approved | server, UI | todo | — |
| BR-AUTH-03 | Buyer/supplier sessions with "remember me" last 7 days | 12 Rules, 04 §6 | approved | server | todo | — |
| BR-AUTH-04 | Staff 2FA step offers recovery (backup) codes and "Trust this device for 30 days"; spec 06 §1 wins over WF-057 "every sign-in" | 06 §1 | approved | server, UI | todo | — |
| BR-AUTH-05 | 2FA is optional for buyers and suppliers | 04 §13, 05 §13 | approved | server | todo | — |
| BR-AUTH-06 | Sign-in errors are generic; forgot-password always answers "If an account exists, we've sent a link"; expired reset link has its own state | 04 §6, 06 §1 | approved | server, UI | todo | — |
| BR-AUTH-07 | An account locks after 5 failed sign-in attempts | 04 §6 | approved | server | todo | — |
| BR-AUTH-07a | Security notice (engineering control for BR-AUTH-06/07, review M-2/R2-06): locked accounts answer the generic 401; the owner receives at most one "account locked — reset your password" email per 24 h | CTO, security review M0; decision bundled with B-24 (issue #4) | proposed | server | done | — |
| BR-AUTH-08 | Lock lasts 15 min; the 5-attempt lock also applies to staff | WF-131, WF-056 | proposed | server | todo | FF_AUTH_POLICY (B-24) |
| BR-AUTH-09 | Email must be verified; resend has a 60 s cooldown; user may change email before verifying | 04 §6 | approved | server, UI | todo | — |
| BR-AUTH-10 | Buyers with unverified email may browse and send inquiries; posting RFQs and placing orders need a verified email | WF-132 | proposed | server | todo | FF_AUTH_POLICY (B-24) |
| BR-AUTH-11 | Reset link valid 60 min; email verification code 6 digits, valid 15 min | WF-131, WF-132 | proposed | server | todo | FF_AUTH_POLICY (B-24) |
| BR-AUTH-12 | Password ≥ 10 characters, not equal to email, strength meter; no remember-me → browser session, max 24 h | 06 §14 (policy setting, values missing), 04 §6 | proposed | server, UI | todo | FF_AUTH_POLICY (B-24) |
| BR-AUTH-13 | Suspended or deactivated users cannot sign in ("This account is suspended. Contact support"); suspension revokes their sessions | 06 §3, 09 User.status | approved | server | todo | — |
| BR-AUTH-14 | Staff sign in on separate routes (`/admin/sign-in`, `/support/sign-in`) with email + password + TOTP; no Google or external SSO in V1 | 03 §B, 06 §1, ADR-001 | approved | server | todo | — |
| BR-AUTH-15 | Google Workspace SSO for the support console (WF-076) | ADR-001 (Google sign-in off) | rejected | — | — | — |
| BR-AUTH-16 | A guest who triggers a gated action gets the auth modal and returns to that action after signing in | 04 §3 | approved | UI | todo | — |
| BR-AUTH-17 | After sign-in buyers land on `/buyer` and suppliers on `/supplier`; workspace chosen by membership | 03 §B–D, WF-131 | approved | server, UI | todo | — |
| BR-AUTH-18 | Admin IP allowlist is a Super Admin security setting (empty = no restriction) | 06 §14 | approved | server | todo | — |
| BR-ACC-01 | Sign-up asks for account type Buyer or Supplier | 04 §6 | approved | server, UI | todo | — |
| BR-ACC-02 | User status ∈ `pending_email`, `active`, `suspended`, `deactivated` | 09 User, 08 §G | approved | db, server | todo | — |
| BR-ACC-03 | Roles: buyer company Owner/Manager/Viewer; supplier company Owner/Manager/Sales/Logistics/Finance/Viewer; staff Super Admin/Verification/Moderator/Operations/Finance/Disputes/Support | 12, 09 Membership, StaffRole | approved | db, server | todo | — |
| BR-ACC-04 | A company always keeps ≥ 1 Owner; the last Owner cannot be removed or demoted | — (gap) | proposed | server | todo | — (B-29) |
| BR-ACC-05 | A user holds ≤ 1 buyer and ≤ 1 supplier membership; staff accounts hold no company membership | — (gap), 03 "Switch to Supplier Portal" | proposed | server | tests/api/permission-boundaries.api.test.ts ("BR-ACC-05 …" flag off / on) | FF_STAFF_NO_COMPANY (staff part, off: staff are offered buyer/supplier onboarding like any account; on: /buyer and /supplier deny staff, /onboarding/buyer and ONB-01 refuse them). The ≤ 1 membership per kind part is the existing `memberships (user_id, company_kind)` unique index (B-29) |
| BR-ACC-06 | Team invites expire after 7 days; can be resent | WF-029, WF-037 | proposed | server | todo | — (B-29) |
| BR-ACC-07 | Workspace switcher shows only workspaces the user holds a role in; never "Buyer Portal" inside Admin | 03 Portal shell, 13 gaps, D-13 | approved | server, UI | todo | — |
| BR-ACC-08 | Supplier registration saves progress per step; main categories ≤ 5; mobile number +880; duplicate company name gives a warning, not a block | 05 §1 | approved | server, UI | todo | — |
| BR-ACC-09 | Buyer business type ∈ importer, brand, retailer, wholesaler, sourcing agent, distributor; supplier company type ∈ manufacturer, trader, manufacturer + exporter, buying house | 04 §6, 05 §1, 09 | approved | db, server | todo | — |
| BR-ACC-10 | Supplier contact details show only to signed-in buyers when `contact_visibility` allows; otherwise "Contact via Tenzen" | 04 §5, 09 | approved | server, UI | todo | — |
| BR-ACC-11 | Supplier and buyer Owners invite team members by email and assign one role | 05 §13, 12, WF-029 | approved | server | todo | — |
| BR-ACC-12 | One rule decides which staff console a user may enter, and both the console page guards (`/admin/*`, `/support/*`) and the ME-01 workspace switcher use it (`consoleAccessFor`, `packages/shared/src/workspaces.ts`). Support console: staff with role Support or Super Admin, or any staff role whose spec 12 "Support tickets" capability is E or F (Verification and Moderator "E (own category)", Operations, Finance, Disputes "E"), which is all seven roles in V1. Admin console: every staff role (narrowed by BR-ACC-13 when its flag is on). Admin pages still check their own key; the Admin dashboard `/admin` needs `admin.dashboard.view`, which Support does not hold | 12 Staff roles table (rows "Support tickets" and "Dashboard: V (support)"), 07 intro ("Support Agents (and Admins)"), 03 Portal shell, D-13; CTO interpretation 29 Nov 2026 for QA-02 (guard and switcher must agree) | approved | server, UI | packages/shared/src/workspaces.test.ts; tests/api/permission-boundaries.api.test.ts (guard = switcher for all 7 roles); e2e/security/console-boundaries.spec.ts | — |
| BR-ACC-13 | A user whose only staff role is Support does not hold the Admin console (no switcher entry, `/admin/*` shows Permission Denied); Support works from the Support console | CTO ruling 29 Nov 2026 (QA-02), ME-01 contract text; spec 12 is ambiguous: it grants Support V on Users, Suppliers, Verification queue, Product moderation, Orders, Shipments and Disputes, and some of those exist only in the Admin console (03 §E) | proposed | server, UI | packages/shared/src/workspaces.test.ts; tests/api/permission-boundaries.api.test.ts (flag off / on) | FF_SUPPORT_NO_ADMIN_CONSOLE (B-46) |
| BR-SUP-01 | Suspended supplier: products hidden from all listings and search; a direct product URL shows a notice with actions hidden | 12 Rules, 04 §3 | approved | server, UI | todo | — |
| BR-SUP-02 | Suspended supplier: public profile returns 404 with search | 04 §5 | approved | server | todo | — |
| BR-SUP-03 | Suspended supplier: its open RFQ quotations (`Submitted`, `Revision Requested`, `Revised`) are withdrawn by the system with reason "Supplier suspended" | 12 Rules | approved | server | todo | — |
| BR-SUP-04 | Suspended supplier: active orders continue and are flagged "Supplier suspended" in the Ops monitor | 12 Rules, 06 §9 | approved | server, UI | todo | — |
| BR-SUP-05 | Suspend, reactivate, reject and request-info on a supplier need a reason; supplier is notified | 06 §3, §4, 08 §L | approved | server | todo | — |
| BR-SUP-06 | Members of a suspended supplier may sign in; only active orders, shipments, disputes, finance and tickets are writable | — (gap) | proposed | server | todo | FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS (B-25) |
| BR-VER-01 | Verification case follows WORKFLOWS §Verification case | 08 §G | approved | server | todo | — |
| BR-VER-02 | Document status ∈ Not Uploaded, Pending Review, Approved, Rejected, Info Requested, Expiring, Expired | 08 §G, 05 §4 | approved | db, server | todo | — |
| BR-VER-03 | Levels Unverified → Verified → Verified Exporter → Audited Factory. Verified needs Trade License, TIN/BIN, ownership proof, factory evidence; Verified Exporter adds ERC; Audited Factory adds a third-party audit report; certifications optional | 05 §4, 02 badges | approved | server | todo | — |
| BR-VER-04 | A level is granted only when every document required for it and all lower levels is Approved and not Expired | 05 §4 | approved | server | todo | — |
| BR-VER-05 | Rejecting a document needs a reason code (Illegible, Expired, Name mismatch, Wrong document, Suspected tampering, Other + note) | 06 §5 | approved | server | todo | — |
| BR-VER-06 | Request info sets the document/case to Info Requested; supplier sees the reason, uploads a new file with a note, document → Pending Review, case → Resubmitted | 05 §4, 06 §5, 08 §G | approved | server | todo | — |
| BR-VER-07 | Escalating a case needs a reason | 06 §5 | approved | server | todo | — |
| BR-VER-08 | Legal fields lock while the profile is under review; changes after approval send only the affected fields back to review | 05 §3 | approved | server | tests/api/review-m1-fixes.api.test.ts "R1 / S2: …" (5 tests), tests/api/supplier-company.api.test.ts "after approval a legal change is held …" | — (enforced on company state since review M1 R1; reject outcome B-56) |
| BR-VER-09 | The current level is kept while a re-review or resubmission is pending | WF-036, WF-087 | proposed | server | todo | — (B-21) |
| BR-VER-10 | Documents expiring within 30 days raise a supplier banner and email and appear in the Expiring docs queue | 05 §4, 06 §5, 08 §L | approved | job | todo | — |
| BR-VER-11 | Documents past expiry are auto-flagged Expired and the supplier is notified | 06 §5 | approved | job | todo | — |
| BR-VER-12 | After a 30-day grace period an Expired required document downgrades the level to the highest level still satisfied | 06 §5 (configurable, value missing) | proposed | job | todo | FF_AUTO_DOWNGRADE (B-21) |
| BR-VER-13 | Unverified suppliers may view RFQs but must be at least Verified to quote (locked CTA with reason); "Verified Exporters only" RFQs need Verified Exporter or higher | 05 §8, 04 §9 | approved | server, UI | todo | — |
| BR-VER-14 | Verification badge reflects `verification_level` (Verified, Verified Exporter, Audited Factory); none for Unverified | 02 badges, 05 §4 | approved | UI | todo | — |
| BR-VER-15 | Unverified suppliers and their products do not appear in search or discovery lists; the profile URL opens with a grey "unverified" notice | 05 §1, 04 §5 | approved | server, UI | todo | — |
| BR-VER-16 | Bank certificate is an optional document kind, not required for any level | WF-032, WF-034, WF-089 | proposed | server | todo | FF_BANK_CERT_REQUIRED (B-20) |
| BR-VER-17 | "Data match" compares supplier-entered values with reviewer-entered document values; no OCR or registry lookup | WF-086, 06 §5 | proposed | UI | todo | — (B-22) |
| BR-VER-18 | Verification queue shows case age against the 3-business-day turnaround target | 01 Success metrics, 06 §5 | approved | UI | todo | — |
| BR-VER-19 | Submitting a verification case requires every document required for the requested level and all lower levels (BR-VER-03) to be uploaded (status not `Not Uploaded` or `Rejected`); until then registration can complete and the case stays `Not Started` | 05 §1 steps 6–7 ("upload now or later"); 08 §G gives no submit precondition | proposed | server | todo | FF_VERIFICATION_SUBMIT_CHECK (B-49). Off: Submit is allowed with any documents; approval still needs BR-VER-04 |
| BR-VER-20 | A supplier whose last case is `Approved` or `Rejected` may open a new case (new VC- ID) to re-apply or to request a higher level; at most one open case per supplier; the current level is kept while the new case is open | 08 §G (no path after `Approved`/`Rejected`); 06 §5 "level requested" | proposed | server | todo | FF_VERIFICATION_NEW_CASE (B-49). Off: a `Rejected` case is final; later level changes go through Change verification level (ASUP-05, 06 §4, BR-VER-22) |
| BR-VER-21 | "Approve level" may grant a lower level than requested (still subject to BR-VER-04), with a reason shown to the supplier | 06 §5 "Approve level" (level choice not defined) | proposed | server | todo | FF_VERIFICATION_PARTIAL_APPROVE (B-49). Off: Approve grants exactly the requested level |
| BR-VER-22 | Manual "Change verification level" (06 §4) needs a reason and notifies the supplier; an upgrade only to a level BR-VER-04 satisfies; a downgrade at any time | 06 §4, BR-VER-04; reason/notify by analogy with BR-SUP-05 | proposed | server | todo | — (B-49; strictest reading, no flag, as B-15) |
| BR-VER-23 | Escalate assigns the case to a Super Admin or Verification user picked by the escalator (spec 12 has no "senior/compliance lead" role); any `admin.verification.review` holder may decide an `Escalated` case | 06 §5, 12 | proposed | server | todo | — (B-49; approved transitions unchanged, only the assignee choice) |
| BR-VER-24 | WF-089 criteria list: "Bank certificate" required for Verified, and no ownership proof | 05 §4 checklist wins (BR-VER-03, BR-VER-16) | rejected | — | — | — |
| BR-VER-25 | Rejecting a legal-field re-review of a previously approved case returns it to Approved: the held changes are discarded, the level is unchanged, the rejection is audit-logged and the supplier notified | 05 §3 (BR-VER-08 gives no reject outcome); review M1 R1 | proposed | server | tests/api/review-m1-fixes.api.test.ts "FF_VERIFICATION_REREVIEW_RESTORE on: …" / "… off: …" | FF_VERIFICATION_REREVIEW_RESTORE (B-56). Off: the case is Rejected (level kept); the next legal edit is held on a new re-review case (BR-VER-08) |
| BR-VER-26 | Renewing an approved / expiring / expired document on an approved case keeps the current document valid and opens a document-only review of the new file; approving the renewal supersedes the old document, rejecting it leaves the old one in place | 05 §4, 08 §G (renewal not specified); review M1 S1 | proposed | server | tests/api/review-m1-fixes.api.test.ts "S1 flag on: …" / "S1 FF_VERIFICATION_DOCUMENT_RENEWAL off: …" | FF_VERIFICATION_DOCUMENT_RENEWAL (B-57). Off: the document itself returns to Pending Review |
| BR-PRD-01 | Product follows WORKFLOWS §Product moderation | 08 §F | approved | server | todo | — |
| BR-PRD-02 | Only `Approved` products of `active` suppliers are public (plus BR-VER-15, BR-SUP-01) | 08 §F, 12 Rules | approved | server | todo | — |
| BR-PRD-03 | Editing an Approved product creates a ProductRevision in Pending Review; the live version stays visible until the revision is approved | 08 §F, 05 §6 | approved | server | todo | — |
| BR-PRD-04 | Images: 3–10, first is cover, drag reorder, 1:1 or 4:3, min 800 px; video ≤ 100 MB or URL | 05 §6 | approved | server, UI | todo | — |
| BR-PRD-05 | Price: currency USD/BDT; type fixed/range/tiered; min ≤ max; tiers ascending by min quantity; MOQ + unit required | 05 §6 | approved | server | todo | — |
| BR-PRD-06 | Category-driven attributes; attributes marked required must be filled before submit | 05 §6, 06 §7 | approved | server | todo | — |
| BR-PRD-07 | Product certifications are picked from the company's certifications | 05 §6 | approved | server | todo | — |
| BR-PRD-08 | Delete is allowed only for Draft products | 05 §5 | approved | server | todo | — |
| BR-PRD-09 | Reject needs a reason code (Prohibited item, Misleading claims, Insufficient images, Wrong category, Missing specs, Price unrealistic, Duplicate, IP concern); Request changes carries field-level comments | 06 §6 | approved | server | todo | — |
| BR-PRD-10 | Rejected or Changes Requested products can be fixed and resubmitted → Pending Review | 05 §5, 08 §F | approved | server | todo | — |
| BR-PRD-11 | Moderators can reassign category and mark a product featured | 06 §6 | approved | server | todo | — |
| BR-PRD-12 | Flags come only from admin-editable rules (prohibited words, brand list, duplicates, burst activity, off-platform contact); rules flag or hold for human review, never auto-ban, no scoring | D-09, 06 §6, 01 Out of scope | approved | server | todo | — |
| BR-PRD-13 | Image-similarity or AI scoring of listings (WF-064) | D-09, 01 Out of scope | rejected | — | — | — |
| BR-PRD-14 | Unarchive → Approved if archived from Approved and category active, else Draft; registration needs ≥ 4 factory photos | WF-033, 05 §5 | proposed | server | todo | FF_PRODUCT_LIFECYCLE_EXT (B-39) |
| BR-PRD-15 | HS code optional on product; category HS hint is the default | 05 §6, 06 §7 | approved | server, UI | todo | — |
| BR-PRD-16 | Moderation queue shows age against the 24 h turnaround target | 01 Success metrics, 06 §6 | approved | UI | todo | — |
| BR-PRD-17 | Unverified suppliers may create and submit products and quote on inquiries | WF-089, 05 §2 | proposed | server | todo | FF_UNVERIFIED_SUPPLIER_LISTING (B-09) |
| BR-PRD-18 | CSV import: ≤ 500 rows; required columns; valid rows create products in Pending Review; invalid rows skipped with error report | WF-042 (D-10) | proposed | server | todo | FF_PRODUCT_CSV_IMPORT |
| BR-PRD-19 | Appeal of a Rejected product with supporting documents goes back to the moderation queue as "Appeal submitted"; target decision 2 business days | WF-043 (D-10) | proposed | server | todo | FF_MODERATION_APPEALS |
| BR-PRD-20 | Editing an Approved product while its revision is `Pending Review` updates that open revision (one open revision per product) and restarts its queue age | 05 §6, 08 §F (cover one revision only) | proposed | server | todo | FF_PRODUCT_REVISION_REPLACE (B-50). Off: further edits return 409 until the open revision is decided |
| BR-PRD-21 | Moderation queue priority: `High` when the product has an open high-severity rule flag, else `Normal`; High sorts first, then age | WF-063 | proposed | server, UI | todo | FF_MODERATION_PRIORITY (B-53). Off: no Priority column; age order (BR-PRD-16) |
| BR-PRD-22 | Flag-rule extras: "Warn sender" action and "Test on last 30 days" dry run (read-only match count) | WF-090; beyond D-09 / BR-PRD-12 | proposed | server | todo | FF_FLAG_RULE_EXTRAS (B-51). Off: actions Flag and Hold for review only; no dry run |
| BR-CAT-01 | Category tree with typed attributes (text/number/select/multiselect/unit; required, filterable, shown on card), visibility and status | 06 §7, 09 | approved | server | todo | — |
| BR-CAT-02 | A category with live products cannot be archived unless they are moved; merge moves products | 06 §7 | approved | server | todo | — |
| BR-CAT-03 | Launch categories are the 12 in spec 01 | 01, 03 | approved | db (seed) | todo | — |
| BR-CAT-04 | HS code ↔ category mapping with informational duty notes | WF-066 (D-10) | proposed | server | todo | FF_HS_CODE_MAPPING |
| BR-CAT-05 | "Delete Category" (WF-065) only for a category with no products in any status and no sub-categories; otherwise Archive | WF-065; 06 §7 lists Archive only | proposed | server | todo | FF_CATEGORY_DELETE (B-52). Off: Archive only |
| BR-CAT-06 | A Hidden category (and its sub-categories) is also not selectable for new products and RFQs; existing products stay live | 06 §7 (meaning of visibility not defined) | proposed | server | todo | FF_CATEGORY_HIDDEN_RULES (B-52). Off: Hidden only removes the category from public navigation, mega menu and filters |
| BR-CAT-07 | A category cannot be archived while it has an Active sub-category; a merge target must be Active and not a descendant of the source | 06 §7, BR-CAT-02 | proposed | server | todo | — (B-52; strictest reading, no flag) |
| BR-INQ-01 | Inquiry follows WORKFLOWS §Inquiry | 08 §C | approved | server | todo | — |
| BR-INQ-02 | Sending an inquiry creates it as `Sent` and notifies the supplier | 08 §A step 4, §L | approved | server | todo | — |
| BR-INQ-03 | A supplier reply sets `Replied` and notifies the buyer | 08 §A step 5, §L | approved | server | todo | — |
| BR-INQ-04 | A quotation sent on an inquiry sets the inquiry `Quoted` | 08 §A step 7 | approved | server | todo | — |
| BR-INQ-05 | Buyer "Request quotation" in the thread notifies the supplier; status unchanged | 08 §A step 6 | approved | server | todo | — |
| BR-INQ-06 | Convert to RFQ creates a Draft RFQ prefilled from the inquiry; inquiry → `Converted to RFQ` | 04 §8, 08 §C | approved | server | todo | — |
| BR-INQ-07 | Supplier Convert to order creates a Draft order for the buyer to confirm; inquiry → `Converted to Order` | 05 §7, 08 §C | approved | server | todo | — |
| BR-INQ-08 | Either side may close an inquiry (confirm) → `Closed` | 04 §8, 05 §7 | approved | server | todo | — |
| BR-INQ-09 | Supplier internal notes are visible only to the supplier team | 05 §7 | approved | server | todo | — |
| BR-INQ-10 | Supplier may assign an inquiry to a team member of the same company | 05 §7 | approved | server | todo | — |
| BR-INQ-11 | Supplier sees a 24 h reply indicator ("reply within 24h to keep your response rate") | 05 §7, 01 metrics | approved | UI | todo | — |
| BR-INQ-12 | Admin monitoring signals: unanswered inquiries > 48 h; suspicious contact sharing | 06 §8 | approved | server | todo | — |
| BR-INQ-13 | `Sent` → `Awaiting Supplier` when a supplier member opens it; buyer follow-up after `Replied` → `Awaiting Supplier` | — (gap) | proposed | server | todo | FF_INQUIRY_STATUS_AUTOMATION (B-05) |
| BR-INQ-14 | Report on an inquiry raises a flag in admin monitoring | 04 §8, 06 §8 | approved | server | todo | — |
| BR-INQ-15 | Failed message send shows inline retry | 04 §8 | approved | UI | todo | — |
| BR-INQ-16 | Product-page "Request quotation" opens the inquiry modal flagged as a quotation request | 04 §3 (target undefined) | proposed | server, UI | todo | FF_PDP_REQUEST_QUOTE (B-04) |
| BR-RFQ-01 | RFQ follows WORKFLOWS §RFQ | 08 §D | approved | server | todo | — |
| BR-RFQ-02 | Submitting an RFQ publishes it (`Published`) and notifies matching suppliers (supplier main categories include the RFQ category and visibility allows) | 04 §9, 05 §8, 08 §A Flow 2, §L | approved | server | todo | — |
| BR-RFQ-03 | Visibility ∈ All verified / Verified Exporters only / Invite specific suppliers; invited RFQs are visible only to invited suppliers | 04 §9, 09 | approved | server | todo | — |
| BR-RFQ-04 | Default quote deadline = publish + 30 days; the buyer may set another date | D-25 J2, 04 §9 | approved | server | todo | — |
| BR-RFQ-05 | Deadline passed without award → `Expired` | 08 §D | approved | job | todo | — |
| BR-RFQ-06 | First submitted quotation moves `Published` → `Quotes Received` | 08 §D | approved | server | todo | — |
| BR-RFQ-07 | Shortlisting a quotation moves the RFQ to `Shortlisted` | 04 §9, 08 §D | approved | server | todo | — |
| BR-RFQ-08 | Accepting a quotation: RFQ → `Awarded` (awarded_quotation_id set), every other open quotation → `Not Selected`, order created in `Pending Supplier Acceptance` | 08 §A Flow 2, 04 §10, GOALS M3, D-01 | approved | server | todo | — |
| BR-RFQ-09 | Buyer cancel → `Cancelled`; admin removal for policy (reason) → `Removed` | 08 §D, 06 §8 | approved | server | todo | — |
| BR-RFQ-10 | Buyer can edit an RFQ, extend the deadline and close it | 04 §9 | approved | server | todo | — |
| BR-RFQ-11 | Edits (except deadline) only while 0 quotations; shortlist ≤ 3; one open quotation per supplier per RFQ | WF-015, WF-017 | proposed | server | todo | FF_RFQ_LIMITS (B-06) |
| BR-RFQ-12 | Close before award = `Cancelled`; `Awarded` → `Closed` when the order is Accepted; open quotations on Cancelled/Expired/Removed RFQ → `Not Selected` | — (gap) | proposed | server, job | todo | FF_RFQ_CLOSE_RULES (B-07) |
| BR-RFQ-13 | Suppliers see a buyer summary but no direct buyer contact before submitting a quote | 05 §8 | approved | server | todo | — |
| BR-RFQ-14 | Admin monitoring signal: RFQs with 0 quotes after 72 h | 06 §8 | approved | server | todo | — |
| BR-RFQ-15 | Compare takes 2–4 quotations | 04 §9, §10 | approved | server, UI | todo | — |
| BR-RFQ-16 | Save as draft at every step; unsaved-changes warning on leave | 04 §9 | approved | UI | todo | — |
| BR-RFQ-17 | Creating an RFQ needs sign-in (`/rfq/new` prompts login) | 03 §A | approved | server | todo | — |
| BR-QT-01 | Quotation follows WORKFLOWS §Quotation | 08 §E, CLAUDE.md | approved | server | todo | — |
| BR-QT-02 | Validity default = submission + 14 days; supplier may edit | D-25 J1 | approved | server | todo | — |
| BR-QT-03 | When `valid_until` passes, a `Submitted`, `Revision Requested` or `Revised` quotation → `Expired` | 08 §E | approved | job | todo | — |
| BR-QT-04 | Withdraw only from `Submitted` or `Revised`, reason required | 08 §E, 05 §9 | approved | server | todo | — |
| BR-QT-05 | Buyer request revision (fields + note) → `Revision Requested`; supplier revise creates version n+1 (parent_quotation_id) with a diff → `Revised` | 04 §10, 05 §9, 08 §E | approved | server | todo | — |
| BR-QT-06 | Buyer reject (reason select + note) → `Rejected` | 04 §10, 08 §E | approved | server | todo | — |
| BR-QT-07 | Accept is allowed from `Submitted` or `Revised`, after a confirm modal | 04 §10, 08 §E | approved | server | todo | — |
| BR-QT-08 | Total price = quantity × unit price (computed by server) | 05 §9 | approved | server | todo | — |
| BR-QT-09 | Buyers never see `Draft` quotations | 08 §E | approved | server | todo | — |
| BR-QT-10 | Comparison highlights the best value per row in blue with "Lowest"/"Fastest", never orange | 04 §10 | approved | UI | todo | — |
| BR-QT-11 | Quotation templates and an optional freight line (total = qty × unit price + freight) | WF-047 | proposed | server | todo | FF_QUOTATION_TEMPLATES (B-08) |
| BR-ORD-01 | Order follows the fixed lifecycle in WORKFLOWS §Order | 08 §B, CLAUDE.md | approved | server | todo | — |
| BR-ORD-02 | Disputed is a flag: the order keeps its status and shows a dispute badge | 08 §B, CLAUDE.md | approved | server, UI | todo | — |
| BR-ORD-03 | An order created from an accepted quotation or a direct order request starts in `Pending Supplier Acceptance` with payment terms recorded; no payment capture | D-01, 08 §A | approved | server | todo | — |
| BR-ORD-04 | An order has exactly one supplier; a multi-supplier request creates one order per supplier | 09 Order, D-01 | approved | server | todo | — |
| BR-ORD-05 | `Pending Supplier Acceptance` older than 5 days → `Cancelled` by the system, with notice to buyer and supplier | 08 §B, CLAUDE.md | approved | job | todo | — |
| BR-ORD-06 | Supplier accept → `Accepted`; reject needs a reason → `Rejected` | 08 §B, 05 §10 | approved | server | todo | — |
| BR-ORD-07 | Buyer may cancel only in `Draft` or `Pending Supplier Acceptance`, reason required | 04 §11, 08 §B | approved | server | todo | — |
| BR-ORD-08 | Operations may cancel (reason) only before `Processing` | 08 §B side exits, 06 §9 | approved | server | todo | — |
| BR-ORD-09 | Operations may extend the acceptance deadline of a `Pending Supplier Acceptance` order (reason) | 08 §B, 06 §9 | approved | server | todo | — |
| BR-ORD-10 | Operations (or Disputes) may put a non-terminal order `On Hold` with a reason; release uses force status change back to the prior status | 08 §B, 06 §9, 12 | approved | server | todo | — |
| BR-ORD-11 | Manual interventions (force status, extend, reassign shipment, hold, cancel, unlock documents) need Operations/Super Admin, a reason, and an audit row | 06 §9 | approved | server | todo | — |
| BR-ORD-12 | Supplier Start processing (`Accepted` → `Processing`) and Mark ready (`Processing` → `Ready for Shipment`) | 08 §B, 05 §10 | approved | server | todo | — |
| BR-ORD-13 | Order status follows its shipment: Ready ↔ Ready for Shipment; Picked Up/At Origin Port/Departed ↔ Shipped; In Transit…Out for Delivery ↔ In Transit; Delivered ↔ Delivered | 08 §H | approved | server | todo | — |
| BR-ORD-14 | Buyer Confirm delivery (from `In Transit` or `Delivered`), condition Good/Damaged/Short + optional photo: order `Delivered`, delivery confirmed, clearance begins | 08 §A step 13, 04 §12 | approved | server | todo | — |
| BR-ORD-15 | Operations Mark delivered needs evidence | 08 §B, 06 §10 | approved | server | todo | — |
| BR-ORD-16 | `Delivered` with no buyer confirmation for 7 days and no open dispute → delivery auto-confirmed | 08 §B, CLAUDE.md | approved | job | todo | — |
| BR-ORD-17 | Supplier "Remind buyer" becomes available 3 days after `Delivered` | 05 §10 | approved | server, UI | todo | — |
| BR-ORD-18 | Finance Clear payment → `Payment Cleared`; then the system sets `Completed` | 08 §A steps 14–15, §B | approved | server | todo | — |
| BR-ORD-19 | Completed order: buyer may Reorder (creates a new Draft with the same items) | 08 §B | approved | server | todo | — |
| BR-ORD-20 | `Completed` is set when the settlement containing the order is `Paid` | WF-091 | proposed | server | todo | FF_COMPLETE_ON_SETTLEMENT (B-12) |
| BR-ORD-21 | Documents (PI, CI, packing list, B/L/AWB, CoO, inspection report) attach to the order; buyer can download all as zip | 04 §11, 05 §10–11 | approved | server | todo | — |
| BR-ORD-22 | Each order has a scoped message thread for buyer and supplier | 04 §11, 09 Message | approved | server | todo | — |
| BR-ORD-23 | Ops exception flags: Late acceptance, Production delay, Shipment delayed, Document missing, Payment exception | 06 §9 | approved | server | todo | — |
| BR-ORD-24 | Supplier Request changes = message to buyer, status and timer unchanged; Extend ≤ 14 days | — (gap) | proposed | server | todo | FF_ORDER_CHANGE_REQUESTS (B-10) |
| BR-ORD-25 | Buyer may edit, submit or delete a `Draft` order | 08 §B | approved | server | todo | — |
| BR-ORD-26 | Supplier review (1–5 stars + comment) on a `Completed` order, one per order | 08 §B "Review supplier" | proposed | server | todo | FF_SUPPLIER_REVIEWS (B-23) |
| BR-ORD-27 | Direct order quantity < MOQ blocks that supplier's request; PO number and forwarder optional | WF-020, WF-050 | proposed | server | todo | FF_DIRECT_ORDER_MOQ_CHECK (B-40) |
| BR-ORD-28 | Award creates a Draft order confirmed at checkout (WF-018 note) | 08 §A Flow 2, D-01 | rejected | — | — | — |
| BR-ORD-29 | "Buy Now / Add to Cart" with payment (WF-004/006/007/019); labels become "Request order / Send inquiry" | D-01 | rejected | — | — | — |
| BR-ORD-30 | Return / refund requests (WF-026, WF-095, WF-096, WF-097) | D-06 | rejected | — | — | — |
| BR-ORD-31 | Order automation values (5/7/3 days) are editable in settings | 08 §B "configurable", 06 §14 vs WF-075, CLAUDE.md | proposed | server | todo | FF_EDITABLE_ORDER_RULES (B-16) |
| BR-SHP-01 | Shipment follows WORKFLOWS §Shipment | 08 §H | approved | server | todo | — |
| BR-SHP-02 | Shipment flags: Delayed (reason + new ETA), Missing Tracking, Exception (customs hold, lost, damaged) | 08 §H, 04 §12 | approved | server | todo | — |
| BR-SHP-03 | Delay reason ∈ Port congestion, Vessel delay, Customs, Weather, Production delay, Other | 05 §11 | approved | server | todo | — |
| BR-SHP-04 | Tracking is manual entry + carrier tracking links; no live carrier APIs, AWB creation or labels | 01 Out of scope, D-02 | approved | server | todo | — |
| BR-SHP-05 | A Shipped/In Transit shipment without a tracking number is flagged Missing Tracking; buyer can Remind supplier | 04 §12, 06 §10 | approved | server | todo | — |
| BR-SHP-06 | Method ∈ sea FCL, sea LCL, air, courier, road | 09 Shipment | approved | db | todo | — |
| BR-SHP-07 | Every shipment status update records a ShipmentEvent (status, location, time, note, source supplier/admin/carrier) | 09, 05 §11 | approved | server | todo | — |
| BR-SHP-08 | Ops can nudge supplier or buyer, add ops notes, mark delivered with evidence | 06 §10 | approved | server | todo | — |
| BR-SHP-09 | Shipment incident records (EXC-) with type, impact, evidence, timeline; no document required to mark Shipped | WF-098, WF-051 | proposed | server | todo | FF_SHIPMENT_INCIDENTS (B-32) |
| BR-SHP-10 | Carrier integration, AWB creation and label printing (WF-093, WF-094) | D-02 | rejected | — | — | — |
| BR-PAY-01 | Order payment status ∈ Awaiting Payment, Payment Received, Pending Clearance, Cleared, Settled (+ On Hold, Refunded, Partially Refunded); tracking records set by Finance; no funds move in the platform | 08 §I, D-24, 01 | approved | server | todo | — |
| BR-PAY-02 | No in-platform payment capture, escrow or gateway | 01 Out of scope, D-01, D-07 | approved | server | todo | — |
| BR-PAY-03 | Delivery confirmed (buyer or auto) → payment `Pending Clearance`; `clearance_eligible_at` = confirmation + 3 days | 08 §B, 04 §12, CLAUDE.md | approved | server, job | todo | — |
| BR-PAY-04 | An open dispute holds clearance: no eligibility while `has_open_dispute` | 08 §J, CLAUDE.md | approved | server | todo | — |
| BR-PAY-05 | Finance may Clear only an eligible payment (eligible_at ≤ now, no open dispute); Hold needs a reason | 08 §B, 06 §11 | approved | server | todo | — |
| BR-PAY-06 | Clearing sets payment `Cleared` and order `Payment Cleared` | 08 §B, §I | approved | server | todo | — |
| BR-PAY-07 | Refunds are recorded by Finance as payment `Refunded`/`Partially Refunded` from a dispute outcome | D-06, 08 §I, 06 §12 | approved | server | todo | — |
| BR-PAY-08 | Payment record starts at order `Accepted` as `Awaiting Payment`; instalment rows allowed; `Pending Clearance` needs full receipt + confirmed delivery | WF-026 | proposed | server | todo | FF_PAYMENT_INSTALMENTS (B-13) |
| BR-PAY-09 | Automatic clearance after N days | 06 §11, §14 | proposed | job | todo | FF_AUTO_CLEAR (B-14) |
| BR-PAY-10 | Payment preference ∈ T/T, L/C at sight, D/P, 30/70 T/T | 04 §9 | approved | server | todo | — |
| BR-PAY-11 | Card / online gateway payments (WF-103) | D-07, 01 | rejected | — | — | — |
| BR-FIN-01 | Settlement follows WORKFLOWS §Settlement | 08 §I | approved | server | todo | — |
| BR-FIN-02 | Finance creates a settlement batch for one supplier from its Cleared payments; net = gross − fees | 06 §11, 09 Settlement, 05 §12 | approved | server | todo | — |
| BR-FIN-03 | Mark Paid needs a payout bank reference; Failed can be retried | 06 §11, 08 §I | approved | server | todo | — |
| BR-FIN-04 | A settlement above $50,000 needs a second Finance approval by a different user before it is processed | CLAUDE.md, 12 Rules | approved | server | todo | — |
| BR-FIN-05 | Two-person basis: net in USD (BDT at current FX), strictly > $50,000, two distinct `admin.finance.settle` holders, creator may approve first | — (gap) | proposed | server | todo | — (B-15) |
| BR-FIN-06 | Settlement `Paid` → its payments `Settled`; buyer, supplier and Finance notified | 08 §I, §L | approved | server | todo | — |
| BR-FIN-07 | Platform fee % default 0 % in V1 | 06 §14 (setting), WF-053 | proposed | server | todo | FF_PLATFORM_FEE (B-17) |
| BR-FIN-08 | Invoice type ∈ proforma, commercial, platform_fee; INV- IDs | 09 Invoice | approved | db | todo | — |
| BR-FIN-09 | Invoices come from supplier-uploaded PI/CI; no platform PDF generation; buyer receipt upload | WF-028, WF-101 | proposed | server | todo | FF_INVOICE_PDF, FF_PAYMENT_RECEIPTS (B-19) |
| BR-FIN-10 | Finance exports settlements, clearances and invoices as CSV/XLSX by date range | 06 §11 | approved | server | todo | — |
| BR-FIN-11 | Staff without `admin.finance.amounts.view` see finance amounts masked ("M") | 12 Staff, 07 States | approved | server | todo | — |
| BR-FIN-12 | Masking applies to finance-record amounts only; order/quotation commercial values stay visible to order viewers | — (gap) | proposed | server | todo | — (B-28) |
| BR-FIN-13 | Bank account details are encrypted at the application level | D-25 J4 | approved | server | todo | — |
| BR-FIN-14 | Only the last 4 digits of a bank account are ever displayed; supplier Owner and supplier Finance may view (masked) and replace them; staff see last 4 only | D-25 J4, D-24 | approved | server, UI | todo | — |
| BR-FIN-15 | FX display rates (USD/BDT) maintained by Finance; display and reporting only | D-07 | approved | server | todo | — |
| BR-FIN-16 | Supplier finance shows settlement and payment history only | D-03, 05 §12 | approved | server, UI | todo | — |
| BR-FIN-17 | Supplier payout requests (WF-053, WF-054) | D-03 | rejected | — | — | — |
| BR-FIN-18 | Chargebacks ledger (WF-104) | D-08 | rejected | — | — | — |
| BR-FIN-19 | Manual adjustments with reason; bank-statement import and matching | WF-053, WF-071, WF-102 | proposed | server | todo | FF_BANK_RECONCILIATION (B-18) |
| BR-FIN-20 | Supplier roles without finance access see "Finance is restricted for your role" | 05 §12 | approved | server, UI | todo | — |
| BR-FIN-21 | Supplier bank details shared with the buyer after order acceptance (WF-022, 032, 091, 118) | D-25 J4 (Owner + Finance only) | rejected | — | — | — |
| BR-FIN-22 | Every change of supplier payout bank details notifies the Owner and Finance members (old and new last 4); optional step-up re-authentication before the change | security M1 L-1 (gap) | proposed | server | todo | FF_BANK_CHANGE_ALERTS (B-58; not built, settle before M5) |
| BR-DSP-01 | Dispute follows WORKFLOWS §Dispute | 08 §J | approved | server | todo | — |
| BR-DSP-02 | Opening a dispute sets `has_open_dispute`, shows the Disputed badge, holds clearance and blocks auto-confirm | 08 §B, §J | approved | server | todo | — |
| BR-DSP-03 | Disputes are opened by buyer Owner/Manager or supplier Owner/Manager of the order's companies | 12, 05 §10 | approved | server | todo | — |
| BR-DSP-04 | Buyer may open a dispute ("Report a problem") at `In Transit` or `Delivered`; supplier ("Report issue") at any non-terminal status | 08 §B, 05 §10 | approved | server | todo | — |
| BR-DSP-05 | Both parties may open from `Accepted` through `Payment Cleared`; one open dispute per order | WF-091 | proposed | server | todo | FF_DISPUTE_WINDOW_EXTENDED (B-11) |
| BR-DSP-06 | Category ∈ Not received, Quality not as described, Short shipment, Damaged, Late delivery, Wrong item, Documentation issue, Payment issue | 06 §12 | approved | server | todo | — |
| BR-DSP-07 | Both sides upload evidence; 3-way thread (buyer, supplier, Tenzen); staff internal notes are hidden from parties | 06 §12 | approved | server | todo | — |
| BR-DSP-08 | Request info (from buyer or supplier) → `Waiting for Information` | 06 §12 | approved | server | todo | — |
| BR-DSP-09 | Record resolution (Full refund, Partial refund, Replacement, Claim rejected, Mutual agreement) + notes + refund amount → `Resolved` | 06 §12, 08 §J | approved | server | todo | — |
| BR-DSP-10 | `Resolved` → `Closed` after 7 days with no appeal | 06 §12 | approved | job | todo | — |
| BR-DSP-11 | `Resolved`/`Closed` clears `has_open_dispute` and releases the clearance hold | 08 §J | approved | server | todo | — |
| BR-DSP-12 | Escalate (to senior) needs a reason | 06 §12 | approved | server | todo | — |
| BR-DSP-13 | WF-072/073 and WF-106/107 are one shared implementation | D-13 | approved | UI | todo | — |
| BR-DSP-14 | Priority + 48 h first response; party reply → `Investigating`; appeal within 7 days → `Investigating`; private mediation channels and proposals | WF-105, WF-108, 06 §12 | proposed | server | todo | FF_DISPUTE_MEDIATION, FF_DISPUTE_APPEAL (B-31) |
| BR-DSP-15 | Refunds and replacements are recorded only as dispute outcomes (no returns module) | D-06 | approved | server | todo | — |
| BR-TKT-01 | Ticket follows WORKFLOWS §Ticket | 07 Statuses, 08 §K | approved | server | todo | — |
| BR-TKT-02 | SLA by priority (first response / resolution): Urgent 1 h / 8 h; High 4 h / 24 h; Medium 8 h / 3 business days; Low 24 h / 5 business days | 07 Priority & SLA, D-25 J3 | approved | server, job | todo | — |
| BR-TKT-03 | SLA indicator green → amber at ≤ 25 % time left ("At risk") → red ("Breached"); timer pauses while `Pending` | 07 | approved | server, UI | todo | — |
| BR-TKT-04 | Resolving needs a resolution type (Answered, Fixed, Escalated & resolved, Duplicate, Won't fix) and summary | 07 Ticket detail | approved | server | todo | — |
| BR-TKT-05 | `Resolved` auto-closes after 5 days with no reply; a customer reply on `Resolved` reopens to `Assigned` | 07 Statuses | approved | job, server | todo | — |
| BR-TKT-06 | Reopen a `Closed` ticket within 30 days; after that a new linked ticket is created | 07 Statuses | approved | server | todo | — |
| BR-TKT-07 | Escalate to Ops/Finance/Verification/Disputes creates a linked case | 07 Ticket detail | approved | server | todo | — |
| BR-TKT-08 | Internal notes are never visible to the customer | 07 Ticket detail | approved | server | todo | — |
| BR-TKT-09 | Category ∈ Account & login, Verification, Product listing, Inquiry/RFQ, Quotation, Order, Shipment, Payment & settlement, Dispute-related, Technical issue, Feedback, Other | 07 | approved | db, server | todo | — |
| BR-TKT-10 | Setting an assignee on an `Open` ticket moves it to `Assigned` | 07, 08 §K | approved | server | todo | — |
| BR-TKT-11 | Support agents see finance amounts masked and cannot edit orders; escalation is their route | 07 States, 12 | approved | server | todo | — |
| BR-TKT-12 | Channel ∈ Email, Phone, Chat, Internal | 07 Create ticket | approved | db | todo | — |
| BR-TKT-13 | Business days Sun–Thu 09:00–18:00 Asia/Dhaka; customer tickets default Medium; `Pending` → `Assigned` on customer reply; requester sees own tickets only | — (gap) | proposed | server, job | todo | — (B-30) |
| BR-TKT-14 | Medium resolution 48 h (WF-081); spec 07 is 3 business days | 07, D-25 J3 | rejected | — | — | — |
| BR-TKT-15 | Bulk assign, change priority, merge, close | 07 Ticket list | approved | server | todo | — |
| BR-TKT-16 | Automatic routing (round-robin, skills, max load) | WF-080 | proposed | server | todo | FF_TICKET_AUTO_ROUTING (B-30) |
| BR-NOT-01 | New inquiry → supplier | 08 §L | approved | server | todo | — |
| BR-NOT-02 | Inquiry reply → buyer | 08 §L | approved | server | todo | — |
| BR-NOT-03 | RFQ published → matching suppliers | 08 §L | approved | server | todo | — |
| BR-NOT-04 | Quotation received / revised → buyer | 08 §L | approved | server | todo | — |
| BR-NOT-05 | Revision requested / quotation accepted / rejected → supplier | 08 §L | approved | server | todo | — |
| BR-NOT-06 | Order created / accepted / rejected → buyer and supplier; rejected also → Operations | 08 §L | approved | server | todo | — |
| BR-NOT-07 | Shipment status / delay / tracking added → buyer; delay also → Operations | 08 §L | approved | server | todo | — |
| BR-NOT-08 | Delivery confirmed → supplier and Finance | 08 §L | approved | server | todo | — |
| BR-NOT-09 | Payment cleared / settlement paid → buyer, supplier, Finance | 08 §L | approved | server | todo | — |
| BR-NOT-10 | Verification decision / info requested / document expiring → supplier and Verification | 08 §L | approved | server | todo | — |
| BR-NOT-11 | Product approved / rejected / changes requested → supplier | 08 §L | approved | server | todo | — |
| BR-NOT-12 | Dispute opened / updated / resolved → buyer, supplier, Disputes | 08 §L | approved | server | todo | — |
| BR-NOT-13 | Ticket reply / status → requester (buyer or supplier) and Support | 08 §L | approved | server | todo | — |
| BR-NOT-14 | System alerts (failed settlement, document expiries, unusual activity, job failures) → Super Admin | 08 §L, 06 §2 | approved | server | todo | — |
| BR-NOT-15 | Auto-cancel, auto-confirm and RFQ-expiry notices go to both parties | 08 §B ("auto-cancel with notice") | approved | job | todo | — |
| BR-NOT-16 | Channels: in-app + email; SMS/WhatsApp not in V1 | 05 §13 | approved | server | todo | — |
| BR-NOT-17 | Each user has an event × channel preference matrix | 04 §13, 05 §13 | approved | server | todo | — |
| BR-NOT-18 | Staging: every email is redirected to `EMAIL_SANDBOX_REDIRECT`; no real customer email or SMS | CLAUDE.md, ADR-002 | approved | server | todo | — |
| BR-NOT-19 | Extra events (auto-cancel warning 24 h before, RFQ deadline reminder); in-app always on; email opt-out except account/security | WF-055 | proposed | server | todo | FF_NOTIFY_EXTRA (B-36) |
| BR-FILE-01 | Images: jpg, png, webp, ≤ 10 MB | D-25 J5 | approved | server | todo | — |
| BR-FILE-02 | Documents: pdf ≤ 20 MB; document slots that spec 05 opens to images (JPG/PNG) take images ≤ 10 MB | D-25 J5, 05 §1 | approved | server | todo | — |
| BR-FILE-03 | Message attachments (inquiry, order, dispute, ticket): PDF, JPG, XLSX ≤ 20 MB | 04 §8 | approved | server | todo | — |
| BR-FILE-04 | Product video ≤ 100 MB (or URL); company photos ≤ 30 | 05 §6, §3 | approved | server | todo | — |
| BR-FILE-05 | No antivirus scanning in V1 (known issue); MIME type sniffed server-side; unsupported types rejected | D-25 J5, KICKOFF G-09 | approved | server | todo | — |
| BR-FILE-06 | Private files (verification, order docs, evidence, attachments) are served only through authorised short-lived signed URLs; product/company images are public | ADR-001, 09 Document.visibility, 13 Files | approved | server | todo | — |
| BR-FILE-07 | Public supplier profile shows company documents as badges only; catalogs/brochures downloadable | 04 §5 | approved | server, UI | todo | — |
| BR-FILE-08 | Documents limited to 10 MB (WF-032, WF-120 labels) | D-25 J5 | rejected | — | — | — |
| BR-IMP-01 | Only Super Admin and Support may impersonate | CLAUDE.md, 12 Rules | approved | server | todo | — |
| BR-IMP-02 | Impersonation is read-only: every write is rejected server-side during the session | CLAUDE.md, 12 Rules | approved | server | todo | — |
| BR-IMP-03 | A banner shows for the whole session with an End Session control | 12 Rules, WF-060 | approved | UI | todo | — |
| BR-IMP-04 | Start and end of every impersonation are audit-logged with actor and target | CLAUDE.md, 12 Rules | approved | server | todo | — |
| BR-IMP-05 | Staff accounts cannot be impersonated; session ends after 30 min | — (gap) | proposed | server | todo | — (B-37) |
| BR-IMP-06 | Admin and Support "View as" previews of an object are read-only | 03 Cross-linking | approved | server, UI | todo | — |
| BR-MKT-01 | GA4, Measurement Protocol, Meta Pixel, Meta CAPI, Merchant Center feed and Meta Commerce feed are not loaded in V1 | D-11 | approved | server, UI | todo | — |
| BR-MKT-02 | `MARKETING_MODE=live` is impossible unless `APP_ENV=production`; staging uses `off`/`test` | CLAUDE.md, ADR-002 | approved | server | todo | — |
| BR-MKT-03 | PostHog runs only with a test project on staging and is a no-op when not configured | D-12 | approved | server, UI | todo | — |
| BR-MKT-04 | Staging is `noindex` (robots + meta) | CLAUDE.md, ADR-002 | approved | server | todo | — |
| BR-MKT-05 | Key actions fire analytics events | 13 DoD | approved | UI, server | todo | — |
| BR-ADM-01 | Maintenance mode shows a banner/page; data stays safe | 06 §14, WF-124 | approved | server, UI | todo | — |
| BR-ADM-02 | Dashboard KPIs come from live queries; amounts masked by role | 06 §2, GOALS M5, 12 | approved | server | todo | — |
| BR-ADM-03 | Staff accounts are invited by Super Admin with a role; 2FA enrolment forced at first sign-in | 06 §14, 12 | approved | server | todo | — |
| BR-ADM-04 | Admin can manage roles via a permission-matrix editor; custom roles are composed only of existing permission keys | 06 §14 | approved | server | todo | — |
| BR-ADM-05 | Audit rows are never purged in V1 (retention ≥ 7 years) | WF-074 | proposed | db | todo | — (B-34) |
| BR-ADM-06 | Contact form creates a ticket | WF-130 | proposed | server | todo | FF_CONTACT_FORM_TICKETS (B-35) |
| BR-ADM-07 | Seed data is spec 11 fiction only, labelled; no real companies | D-20 | approved | db (seed) | todo | — |
| BR-ADM-08 | Supplier metric formulas (response rate 90 d ≤ 24 h, median response time, on-time delivery 12 mo); no composite trust score | 09 fields (no formula), WF-006, WF-009 | proposed | job | todo | FF_SUPPLIER_METRICS, FF_TRUST_SCORE (B-23) |
| BR-ADM-09 | Licence/registration numbers 3–50 chars `[A-Za-z0-9 /-]`; phones E.164 | 05 §1 (format unspecified) | proposed | server | todo | — (B-41) |
| BR-ADM-10 | Official contact details and legal/About text are labelled placeholders ("DRAFT – not legal advice") on staging | D-18, D-19 | approved | UI | todo | — |
| BR-ADM-11 | Supplier directory CSV export (WF-061 "Export") | WF-061 only | proposed | server | todo | FF_EXTRA_EXPORTS (B-53) |
| BR-ADM-12 | The verification criteria page is read-only in V1: WF-089 "Edit Policy" is not built; required documents per level are fixed by BR-VER-03; policy text is a DRAFT placeholder (D-19) | WF-089; 06 §14 Verification settings are M5 (F-ADM-33) | proposed | UI | todo | — (B-53; omission is the stricter reading, no flag) |
| BR-ADM-13 | Staff accounts: Super Admin invites (role named in the invite), assigns roles and deactivates (status `deactivated`: no sign-in, sessions revoked); TOTP enrolment before any console access | 06 §14 Staff accounts, 08 §G, 09 User.status, BR-ADM-03 | approved | server | todo | — |
| BR-ADM-14 | The last active Super Admin cannot be suspended, deactivated or lose the Super Admin role | — (gap; AUSR-03/AUSR-06 contract text) | proposed | server | todo | — (B-53; safety control, no flag) |

## Counts
| Status | Rules |
|---|---|
| approved | 236 |
| proposed | 63 (60 with a BLOCKERS row; 3 are D-10 flagged features) |
| rejected | 14 |
| **Total** | **313** |
