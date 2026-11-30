# M1 Supply side: scope (milestone start)

Owner: product-analyst. Written 30 Nov 2026 on `m1-supply` (from `develop` @ `2ce13e9`). Sources: `docs/spec/05`, `06`, `08`, `09`, `12`, `13 Phase 1`; `docs/DECISIONS.md` (D-01…D-27, ADR-001…004); `docs/WIREFRAME_INVENTORY.md`; wireframes WF-031…043, 059…066, 085…090; `packages/db/prisma/schema.prisma`; M0 review reports.

This is a planning input, not a review report. It carries no `BLOCKING=` line, and `merge-milestone.sh` does not read it.

## 1. In-scope screens (27, all `in`, none deferred)
Counts match `WIREFRAME_INVENTORY.md` (M1 = 27). All 27 rows exist in `TRACEABILITY.md`, and their link columns (features, route, API, entities, roles) were filled on this branch. Status stays `todo`; qa/CTO set it after verification.

| WF-ID | Screen | Route | Primary roles | API IDs (in API_INVENTORY) | Missing / to add |
|---|---|---|---|---|---|
| WF-031 | Registration step 1 | `/auth/sign-up?type=supplier` → `/onboarding/supplier` | public → supplier:owner | AUTH-01, AUTH-05, AUTH-06, SONB-01..03, CAT-01 | invite-acceptance route (no WF, see §8) |
| WF-032 | Registration step 2 (legal, bank) | `/onboarding/supplier` | supplier:owner | SONB-02, SONB-03, SUP-03, SUP-04, VER-02, UPL-01/02 | — |
| WF-033 | Registration step 3 (factory, team, terms) | `/onboarding/supplier` | supplier:owner | SONB-02..04, TEAM-02, UPL-01/02 | — (terms consent fields: schema gap) |
| WF-034 | Verification center | `/supplier/verification` | supplier all (view); owner, manager (docs); owner (submit) | VER-01..05, VPOL-01, UPL-01/02/05, CRON-01 | — |
| WF-035 | Supplier dashboard | `/supplier` | supplier all | SUP-01, SUP-05, NTF-01 | — (M3–M5 tiles are real queries over empty tables) |
| WF-036 | Company profile edit | `/supplier/company` | owner, manager; legal fields owner | SUP-01, SUP-02, VER-02/03, UPL-01/02/09 | **SUP-06** "Submit for review" (05 §3), unless VER-05 is documented to cover it |
| WF-037 | Team & access | `/supplier/settings/team` | supplier:owner | TEAM-01..06 | **TEAM-07** resend invite (BR-ACC-06, proposed B-29) |
| WF-038 | Product list | `/supplier/products` | all view; owner/manager/sales write; owner/manager manage | PRD-01, PRD-05..11 | — |
| WF-039 | Product detail (supplier) | `/supplier/products/:id` | supplier all | PRD-03, PRD-06, PRD-09, PRD-10 | — |
| WF-040 | Add product | `/supplier/products/new` | owner, manager, sales | CAT-01, CAT-02, PRD-02, PRD-04, PRD-05, HS-06, UPL-01/02 | — |
| WF-041 | Edit product (revision) | `/supplier/products/:id/edit` | owner, manager, sales | CAT-02, PRD-03..05, HS-06, UPL-01/02 | — |
| WF-042 | CSV import (D-10) | `/supplier/products/import` | owner, manager | PRD-12..15 (proposed, `FF_PRODUCT_CSV_IMPORT`) | — |
| WF-043 | Moderation appeal (D-10) | `/supplier/products/:id` (appeal) | owner, manager, sales; staff moderator | PRD-16, MOD-08, MOD-09 (proposed, `FF_MODERATION_APPEALS`) | — |
| WF-059 | User management list | `/admin/users` | staff all view; SA/ops suspend; SA export/invite | AUSR-01, 03, 07, 08, 09, TEAM-06 | **AUSR-10** deactivate staff (06 §14, BR-ADM-13); **AUSR-11/12** list + revoke/resend staff invitations |
| WF-060 | User detail + impersonation | `/admin/users/:id` | staff all view; SA/support impersonate | AUSR-02..06, IMP-01..03 | — |
| WF-061 | Supplier management | `/admin/suppliers` | staff view; SA/verification decide | ASUP-01..08, VCASE-06..08 | **ASUP-09** export CSV (proposed, `FF_EXTRA_EXPORTS`, B-53) |
| WF-062 | Verification queue detail | `/admin/verification/:caseId` | view roles; SA/verification review | VCASE-02..09, ASUP-02, UPL-05 | — |
| WF-063 | Moderation queue | `/admin/moderation` | view roles | MOD-01, MOD-08 | — |
| WF-064 | Moderation detail | `/admin/moderation/:productId` | SA/moderator decide | MOD-02..07, MOD-09, UPL-05 | **FLAG-06** dismiss/action a flag hit (FlagStatus open/dismissed/actioned exists in schema; no API) |
| WF-065 | Category taxonomy | `/admin/categories` | SA, moderator | ACAT-01..07, CAT-01, UPL-01/02 | **ACAT-08** delete (proposed, `FF_CATEGORY_DELETE`, B-52) |
| WF-066 | HS code mapping (D-10) | `/admin/categories/hs-codes` | SA, moderator | HS-01..06 (proposed, `FF_HS_CODE_MAPPING`) | **HS-07** "Import HS List" (D-10 builds per wireframe) |
| WF-085 | Verification dashboard | `/admin/verification` | view roles | VCASE-01, VCASE-02, VCASE-12, CRON-01 | — |
| WF-086 | Company verification review | `/admin/verification/:caseId` (compliance view) | SA/verification | VCASE-03..10, ASUP-05, UPL-05 | — |
| WF-087 | Resubmission form | `/supplier/verification` (resubmit) | owner, manager; owner submits | VER-01, VER-03, VER-05, UPL-01/02 | — |
| WF-088 | Verification audit trail | `/admin/verification/:caseId?tab=history` | view roles | VCASE-11 | **VCASE-13** cross-supplier trail: the wireframe and WF-085's "Audit Trail" link show all suppliers, not one case. CTO: add route `/admin/verification/history` (inventory route change) or keep it per case only. Export CSV stays behind `FF_EXTRA_EXPORTS` (B-38) |
| WF-089 | Verification criteria (public) | `/legal/verification-criteria` | public | VPOL-01 | none ("Edit Policy" not built, BR-ADM-12) |
| WF-090 | Flagging rules editor | `/admin/settings/verification` | SA/verification view and edit (moderator denied: `admin.settings.verification`, spec 12; corrected after QA N1) | FLAG-01..04 | **FLAG-05** dry run (proposed, `FF_FLAG_RULE_EXTRAS`, B-51) |

### API totals
- API_INVENTORY has **97** M1 rows: 94 counted, plus IMP-01..03, which moved to M1 and are not in the counts table. api-architect should fix the Counts table. The gate counts `proposed` rows as in scope, so PRD-12..16, HS-01..06 and MOD-08/09 must be Done in M1 behind their D-10 flags.
- M0 APIs reused (already Done): AUTH-01/05/06, CAT-01, NTF-01, UPL-01/02/05/09.
- **Missing (11):** SUP-06, TEAM-07, AUSR-10, AUSR-11, AUSR-12, ASUP-09 (proposed), FLAG-05 (proposed), FLAG-06, ACAT-08 (proposed), HS-07 (D-10), VCASE-13. T1-01 also needs test-support operations (see §7).

### Role mismatches: API_INVENTORY vs ROLES_AND_PERMISSIONS (api-architect to fix; the spec 12 keys win)
| API | Inventory roles | Key and holders (ROLES_AND_PERMISSIONS) |
|---|---|---|
| VER-05 submit | supplier owner, manager | `supplier.verification.submit` = **owner only** |
| PRD-06/07/08/11 (archive, unarchive, delete, bulk) and PRD-12..15 (import) | owner, manager, sales | `supplier.products.manage` = **owner, manager** |
| SUP-02 | owner, manager | legal fields need `supplier.company.legal.manage` (owner). The ownership text must say so |
| AUSR-07 export | super_admin, operations | `admin.users.export` = **super_admin only** |
| ASUP-01/02/06/08 | excludes moderator | `admin.suppliers.view` includes moderator (B-27, proposed) |
| ASUP-07 add note | all staff | "internal note" sits in `admin.suppliers.decide` = **super_admin, verification** |

## 2. Business rules for M1
**Approved (enforce):**
- General: BR-GEN-01…19
- Auth: BR-AUTH-01, 02, 05, 13, 14, 17
- Accounts: BR-ACC-01, 02, 03, 07, 08, 09, 10, 11
- Suppliers: BR-SUP-01…05 (BR-SUP-03/04 act on M3/M4 tables, which are empty in M1)
- Verification: BR-VER-01…08, 10, 11, 13, 14, 15, 18
- Products: BR-PRD-01…12, 15, 16
- Categories: BR-CAT-01…03
- Files: BR-FILE-01, 02, 04, 05, 06, 07
- Impersonation: BR-IMP-01…04, 06
- Notifications: BR-NOT-10, 11, 14
- Admin: BR-ADM-03, 07, 10, 13 (new: staff invite, roles, deactivate)
- D-25: J4 (bank details), J5 (file limits)

**Proposed (built behind a flag that stays OFF, except D-10 flags, which are on in staging):**
| BR-ID | Flag | Blocker |
|---|---|---|
| BR-ACC-04, 05, 06 | — / FF_STAFF_NO_COMPANY / — | B-29 |
| BR-ACC-13 | FF_SUPPORT_NO_ADMIN_CONSOLE | B-46 |
| BR-SUP-06 | FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS | B-25 |
| BR-VER-09 | — (level kept during re-review) | B-21 |
| BR-VER-12 | FF_AUTO_DOWNGRADE | B-21 |
| BR-VER-16 | FF_BANK_CERT_REQUIRED | B-20 |
| BR-VER-17 | — (manual data match) | B-22 |
| **BR-VER-19** submit precondition | **FF_VERIFICATION_SUBMIT_CHECK** | **B-49** |
| **BR-VER-20** new case after Approved/Rejected | **FF_VERIFICATION_NEW_CASE** | **B-49** |
| **BR-VER-21** approve a lower level | **FF_VERIFICATION_PARTIAL_APPROVE** | **B-49** |
| **BR-VER-22** manual level change: reason, BR-VER-04 | — (strictest) | **B-49** |
| **BR-VER-23** escalation assignee | — | **B-49** |
| BR-PRD-14 | FF_PRODUCT_LIFECYCLE_EXT | B-39 / B-43 |
| BR-PRD-17 | FF_UNVERIFIED_SUPPLIER_LISTING | B-09 |
| BR-PRD-18 | FF_PRODUCT_CSV_IMPORT (D-10) | — |
| BR-PRD-19 | FF_MODERATION_APPEALS (D-10) | B-43 |
| **BR-PRD-20** edit while revision pending | **FF_PRODUCT_REVISION_REPLACE** | **B-50** |
| **BR-PRD-21** queue priority | **FF_MODERATION_PRIORITY** | **B-53** |
| **BR-PRD-22** flag-rule extras | **FF_FLAG_RULE_EXTRAS** | **B-51** |
| BR-CAT-04 | FF_HS_CODE_MAPPING (D-10) | — |
| **BR-CAT-05** delete category | **FF_CATEGORY_DELETE** | **B-52** |
| **BR-CAT-06** hidden category rules | **FF_CATEGORY_HIDDEN_RULES** | **B-52** |
| **BR-CAT-07** archive/merge constraints | — (strictest) | **B-52** |
| BR-IMP-05 | — (staff not impersonable, 30 min) | B-37 |
| BR-ADM-09 | — (format validation) | B-41 |
| **BR-ADM-11** supplier export | FF_EXTRA_EXPORTS | **B-53** |
| **BR-ADM-12** criteria page read-only | — | **B-53** |
| **BR-ADM-14** last Super Admin guard | — (safety) | **B-53** |
| BR-GEN-20 | — (VC-, STF-, FR- display IDs) | B-33 |

**Rejected (do not build):**
- BR-PRD-13: image-similarity score on WF-064
- BR-FILE-08: 10 MB document labels on WF-032 and WF-087; documents are 20 MB
- **BR-GEN-22** (new): "Under Review" / "In review" labels
- **BR-VER-24** (new): WF-089 criteria that require a bank certificate and leave out ownership proof

**New flags** that backend must register in `packages/shared/src/feature-flags.ts` as `PROPOSED_FLAGS` (default off):
- FF_VERIFICATION_SUBMIT_CHECK
- FF_VERIFICATION_NEW_CASE
- FF_VERIFICATION_PARTIAL_APPROVE
- FF_PRODUCT_REVISION_REPLACE
- FF_FLAG_RULE_EXTRAS
- FF_MODERATION_PRIORITY
- FF_CATEGORY_DELETE
- FF_CATEGORY_HIDDEN_RULES

**Whole-workflow blockers: none.** Every M1 goal workflow (register → profile → documents → approve/reject/info → product → moderation approve/reject; users, suppliers and categories admin) runs on approved transitions with all proposed flags off. Watch one point: with `FF_UNVERIFIED_SUPPLIER_LISTING` off, product submit needs level ≥ Verified, so the J3 e2e must verify the supplier first.

## 3. Status machines (spec 08; full tables in `docs/WORKFLOWS.md`)
### Verification case (08 §G, 06 §5)
Statuses: `Not Started → Submitted → In Review → (Info Requested ↔ Resubmitted) → Approved | Rejected`, and `Escalated` (optional).

| From | Action | To | Who |
|---|---|---|---|
| — | supplier onboarding creates the case (SONB-01) | Not Started | supplier owner |
| Not Started | Submit (level requested) | Submitted | supplier owner (`supplier.verification.submit`) |
| Submitted, Resubmitted | Assign / start review | In Review | Super Admin, Verification |
| In Review | Request info (template + message) | Info Requested | Super Admin, Verification |
| Info Requested | Resubmit (new files + note) | Resubmitted | supplier owner (docs: owner, manager) |
| In Review | Approve level (BR-VER-04) | Approved; company `active`; level set | Super Admin, Verification |
| In Review | Reject (reason) | Rejected | Super Admin, Verification |
| In Review, Info Requested | Escalate (reason) | Escalated | Super Admin, Verification |
| Escalated | Decide | Approved / Rejected | Super Admin, Verification |
| Approved | legal field changed (BR-VER-08) | In Review (affected fields) | supplier owner |

Documents: `Not Uploaded → Pending Review → Approved | Rejected | Info Requested`, then `Expiring → Expired` (system job CRON-01). Re-upload returns a document to Pending Review.

Spec is silent on these (B-49, all proposed):
- the submit precondition
- what comes after Rejected or Approved (re-apply, level upgrade)
- approving a lower level than requested
- the reason for a manual level change
- who the escalation goes to

The 08 §G arrow "`Rejected → Escalated`" is read as "Escalated is an optional side state reachable before a decision", as in WORKFLOWS.

### Product moderation (08 §F, 06 §6, 05 §5–6)
Statuses: `Draft → Pending Review → Approved (Live) | Rejected | Changes Requested`; `→ Archived`.

| From | Action | To | Who |
|---|---|---|---|
| — | Create / save draft | Draft | supplier owner, manager, sales |
| Draft | Delete | (deleted) | owner, manager |
| Draft, Rejected, Changes Requested | Submit | Pending Review (rule flags evaluated, D-09) | owner, manager, sales |
| Pending Review | Approve | Approved (`published_at`) | Super Admin, Moderator |
| Pending Review | Reject (reason code) | Rejected | Super Admin, Moderator |
| Pending Review | Request changes (field comments) | Changes Requested | Super Admin, Moderator |
| Approved | Edit → submit | Approved + ProductRevision Pending Review | owner, manager, sales |
| Revision Pending Review | Approve / Reject / Request changes | revision applied / closed | Super Admin, Moderator |
| Draft, Approved, Rejected, Changes Requested | Archive | Archived | owner, manager |
| Archived | Unarchive | Draft (Approved behind FF_PRODUCT_LIFECYCLE_EXT, B-39/B-43) | owner, manager |
| Rejected | Appeal (D-10) | Pending Review "Appeal submitted" | owner, manager, sales → Moderator decides |

Spec is silent on these:
- editing again while a revision is pending (B-50, flag)
- supplier withdrawal of a pending submission (not built)
- moderator take-down of a live product (not built)

## 4. Schema gaps (database-engineer; current `schema.prisma` already has most M1 tables)
| # | Gap | Source | Notes |
|---|---|---|---|
| S1 | `CategoryStatus` is `active \| inactive`; spec says **Active / Archived** | 06 §7, BR-CAT-01 | rename value + migrate |
| S2 | `TeamInvite` cannot hold a **staff** invite (`companyKind` required, no `staffRole`) | 06 §14, BR-ADM-13, AUSR-09, TEAM-06, review M-8 | nullable company + `staff_role` (or a `StaffInvite` table) |
| S3 | No **InternalNote** (supplier notes, case compliance notes, author, time) | 06 §4, §5; ASUP-06/07, VCASE-10 | `VerificationCase.notes` is one text field |
| S4 | No **ModerationAppeal** (product, reason, documents, status, decided_by) | WF-043 (D-10); PRD-16, MOD-08/09 | — |
| S5 | No **ProductImport** (file, rows, errors, status) | WF-042 (D-10); PRD-12..14 | — |
| S6 | Rule-flag hits only for suppliers (`SupplierFlag`); WF-063/064 need **product** flag hits, and WF-090 counts hits | D-09, BR-PRD-12, WF-064 | generic `FlagHit(target_type, target_id, rule_id, status)` or a product FK |
| S7 | `FlagRule` has no `action` (flag / hold / warn); `FlagTarget` has no `buyer` or `message` | WF-090, BR-PRD-12 | `warn` only under FF_FLAG_RULE_EXTRAS |
| S8 | Product: no **keywords/tags**, no **SKU** | 05 §6 step 1, 05 §5 table, WF-040 | — |
| S9 | Product **documents** (spec sheet, test report): `DocumentOwnerType` has no `product`; no `spec_sheet` / `test_report` kinds | 05 §6 step 2 | — |
| S10 | Product `archived_from_status` for Unarchive | B-39 (proposed) | flag-dependent |
| S11 | SupplierCompany: no **contact person** (name, designation, phone, WhatsApp, email), **main products** tags, **area / postcode**, **registration no.**, **production lines / machinery** | 05 §1 steps 3–5, 05 §3 | — |
| S12 | Supplier **terms consents** (supplier agreement, prohibited items, data processing) with timestamps | 05 §1 step 8 | only `User.termsAcceptedAt` exists |
| S13 | Onboarding **step progress** (`onboarding_step`, `onboarding_completed_at`) | 05 §1 "progress saved per step", BR-ACC-08 | — |
| S14 | **Pending legal-field changes** held until re-review (affected fields only) | 05 §3, BR-VER-08 | e.g. `pending_changes jsonb` on the case/company |
| S15 | Catalog / brochure files (`DocumentKind` has no `catalog` / `brochure`) | 05 §3, BR-FILE-07 | — |
| S16 | `HsCode` / `CategoryHsCode`: no **duty notes** (EU / US) | WF-066 (D-10) | — |
| S17 | Optimistic concurrency (BR-GEN-12): only `Quotation.version` exists; Product, SupplierCompany, Category, VerificationCase have no version | 10 §5 | CTO: add `version int` or use `updated_at` as an ETag (ADR) |
| S18 | Escalation target (`escalated_to_id`) and case-level info-request message | 06 §5, BR-VER-23 | optional; audit rows can carry them |

## 5. Carried items placed in M1
| Item | Source | M1 placement | Doc impact |
|---|---|---|---|
| **T1-00** role-specific workspace home | UX M0 N1 | WF-115 (Done in M0) is re-tested after the M1 admin pages exist. The switcher and denial CTA go to the first nav item the role holds (Support → `/admin/users`, `admin.users.view`; Finance → first Support console item it holds) | WF-115 evidence refreshed by qa; no new rule (BR-ACC-07, BR-ACC-12) |
| **T1-01** remote e2e test-support API | CTO task | Engineering harness, not a product feature, so no F-ID or BR. It needs API IDs (proposed `TSUP-*`: read outbox / latest OTP for an email, seed fixtures). Served only when `APP_ENV` ∈ {test, staging}, 404 in production, secret header from env, never in the OpenAPI public tag | api-architect adds rows; security reviews it (it touches auth) |
| **L-2** Blob download disposition + image re-encode | security M0 | M1 is where verification documents and product images arrive. UPL-05 private downloads get `Content-Disposition: attachment` (inline only for the WF-062/086 viewer, with a sniffed safe MIME type). Images are re-encoded at UPL-02 (EXIF stripped, polyglots removed) | Engineering control under BR-FILE-05/06; no new rule |
| **R2-02** nonce-based CSP `script-src` | security M0 | Must land in M1: product descriptions are rich text (05 §6) and company "about" is user-generated. Pair it with server-side HTML sanitisation of rich text | Engineering control; security review in M1 is mandatory anyway (auth/uploads/admin) |
| **M-8** staff invite flow | security M0 | **In M1 scope already**: WF-059 "Invite Staff", F-ADM-04, AUSR-09 (+ TEAM-06 accept), BR-ADM-03/13 approved. Needs S2 schema, AUSR-10..12 and an invite-acceptance route | Invite expiry 7 d is BR-ACC-06 (proposed, B-29, no flag) |
| **B-46** support-only admin access (issue #3) | founder | Keep `FF_SUPPORT_NO_ADMIN_CONSOLE` **off** in M1. Spec 12 gives Support V on Users, Suppliers, Verification, Moderation, so every M1 admin page checks its own key. With the flag on, Support would lose WF-060 and with it the impersonation entry point (IMP-01, Support is allowed). That entry point must then move to `/support/search` (M5). qa should test M1 admin pages with the flag both off and on | none until the founder rules |

## 6. Feature inventory changes
- Added proposed **F-VER-05** (FF_VERIFICATION_NEW_CASE), **F-ADM-34** (FF_FLAG_RULE_EXTRAS), **F-ADM-35** (FF_MODERATION_PRIORITY), **F-ADM-36** (FF_CATEGORY_DELETE).
- M1 now has 36 features (27 in, 9 proposed). Inventory total is 202.
- F-MISC-01 (extra exports) also covers the WF-061 and WF-088 export buttons in M1, behind FF_EXTRA_EXPORTS.

## 7. Decisions for the CTO
1. **WF-088 route.** Add `/admin/verification/history` (cross-supplier trail, VCASE-13), or keep the history per case only. This changes the WIREFRAME_INVENTORY route.
2. **SUP-06.** Add an explicit "Submit profile for review" endpoint, or document that VER-05 covers it.
3. **Concurrency token** (S17): a `version` column or `updated_at` ETag. Write an ADR.
4. **Invite acceptance route** (no wireframe; 05 §13, 06 §14), for example `/auth/invite?token=`. It serves both team and staff invites, shows all spec 10 states, and sends a new user through sign-up first.
5. Confirm that **M-8** (staff invites) ships in M1 as scoped here, with seeded staff kept for tests only.
6. Ask api-architect to fix the six role mismatches (§1) and the M1 count (97), and to add the 11 missing operations plus T1-01's test-support operations.
7. Confirm that **B-46** stays flag-off in M1.

## 8. Milestone-end check (to run before the M1 gate)
- Every WF-ID in §1 is `Done` with evidence and an `@WF-xxx` test (trace-check M1).
- Every M1 API row, including proposed ones, is `done` with tests.
- Every proposed rule in §2 runs with its flag off, and D-10 flags are on in staging.
- Nothing listed here has been silently dropped. Any descoping needs a DECISIONS entry.

## 9. CTO decisions (30 Nov 2026)
1. **WF-088** is a cross-supplier verification audit trail: route `/admin/verification/audit`, API **VCASE-13** (add to contract). Per-case history stays on WF-087.
2. **SUP-06 is not a separate endpoint.** "Submit profile for review" is VER-05 (create/submit verification case); document this in API_INVENTORY and remove SUP-06 from the missing list.
3. **Edit conflicts:** integer `version` column — ADR-005.
4. **Invite acceptance:** add `/auth/invite/[token]` (no wireframe; built from the WF-131/132 auth layout and components, all states). Covers supplier team invites (TEAM-*) and staff invites (M-8). Staff accepting an invite set a password and enrol TOTP through the existing WF-057 flow.
5. **M-8 ships in M1** through WF-059 + AUSR-09/11/12 + the invite route; seeded shared staff passwords remain only for test/staging fixtures.
6. **B-46 stays off** (founder issue #3 open).
7. **API fixes** (11 missing minus SUP-06 = 10, plus the six role mismatches, IMP-01..03 rows and T1-01 test-support operations) go to api-architect; spec 12 wins on roles.
