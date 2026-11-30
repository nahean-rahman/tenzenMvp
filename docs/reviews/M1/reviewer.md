# M1 Supply side: independent review (reviewer)

Branch `m1-supply` @ `2d34f9d`, diff `develop...HEAD` (377 files). QA S1–S3 were excluded (being fixed in parallel). Every finding comes from reading the code. Saved by the CTO from the reviewer's read-only output.

**Checked and fine:**
- **Contract:** every `/api/v1` route file in the diff has a path in `docs/api/openapi.yaml`. Paths only in the contract belong to M2–M6.
- **Server-side authorization:** every new route has a role check and loads the resource through the caller's company, so another company's ID gives 404.
- **Status changes:** go through `transition()`, which checks the shared state machine and writes the audit row in the same transaction.
- **Proposed rules:** behind flags that are off, apart from the documented no-flag ones (N3).
- **Test-support API:** 404 outside test/staging or without the secret.
- **Tests:** none weakened; conditional `test.skip` calls are remote-run guards.
- **B1 fix (`2d34f9d`):** correct; needs a recorded run (S6).

## Findings

| ID | Severity | File:line | Problem | Reproduce | Fix |
|---|---|---|---|---|---|
| R1 | **blocking** | `apps/web/src/server/services/supplier-company.ts:798-804`; `verification-review.ts:619-648` | Approved rule BR-VER-08 can be bypassed. Holding legal edits depends only on the latest case being `approved`. Rejecting a re-review moves the case to `rejected`, discards `pendingChanges` and keeps the level, so later legal edits go live with no review. Same after an ASUP-05 manual upgrade whose latest case isn't `approved`. | Verified supplier → PATCH legalName (re-review opens) → reviewer rejects → PATCH legalName again → 200, live, level still verified, `heldForReview:false`. | Hold based on company state (`verificationLevel !== "unverified"` or any approved case). Define what rejecting a re-review leaves (e.g. back to approved, change discarded); log a B-49 follow-up. API test for reject → edit again. |
| R2 | **blocking** | `apps/web/src/server/services/uploads.ts:126-140`, `:405-420`; `products.ts:678-680`; `supplier-company.ts` (`fileUrl` for logo, cover, photos) | Product images/documents and company logo/cover/photos are returned as public `/api/v1/files/<id>` URLs, which (after L-2) serve only while the owner is public. Moderators (WF-064) and suppliers (WF-039/041, WF-031–036) get 404 for draft/pending/rejected products and pending companies. UPL-05 is no fallback: `canReadAttachedEntity` only handles verification `Document` files. | Supplier submits a product with 3 images → `/admin/moderation/PRD-…` → each image 404. | Extend `canReadAttachedEntity` for `Product` (owning company with `supplier.products.view`; staff with `admin.moderation.view`) and `SupplierCompany` (members; staff with `admin.suppliers.view` / `admin.verification.view`). DTOs return `/api/v1/uploads/<id>/content` unless the owner is public. E2E asserting `naturalWidth > 0` on WF-064. |
| S1 | should-fix | `verification.ts:445-465`; `verification-review.ts:389-395` | Renewing a document after approval leads nowhere: the replacement goes `pending_review`, stops counting for BR-VER-04, and can't be decided (case approved; reopening needs `FF_VERIFICATION_NEW_CASE`). | Approved supplier, Trade License `expiring` → PUT document → pending_review, undecidable; submit → 409. | Log a blocker (spec gap) with a default, e.g. renewal opens a document-only re-review, or old file stays valid until the new one is approved. Test. |
| S2 | should-fix | `supplier-company.ts:870-888` | Reopening a case after a legal edit sends no staff notification (BR-NOT-10), keeps the old assignee and `submittedAt`, so queue age is wrong. | Legal edit on approved supplier → no `verification.*` notification. | Notify Verification, reset assignee, set a re-review timestamp. |
| S3 | should-fix | `product-moderation.ts:497-532`, `:464-476` | WF-043 appeal attachments stored but never attached or returned by `appealDto`; moderators can't see them. | Appeal with `uploadIds` → GET appeals has no attachments; UPL-05 404 for moderator. | Attach, return URLs, allow moderators in `canReadAttachedEntity`. |
| S4 | should-fix | `product-moderation.ts:490-520` | `createAppeal` skips `assertSupplierMaySubmit`; a suspended supplier can appeal and an overturn approves its product. | Suspend supplier with rejected product → POST appeal → 201. | Call `assertSupplierMaySubmit` first. |
| S5 | should-fix | `uploads.ts:348-356` | During impersonation, private-file access audit rows name the target, not the staff member (BR-IMP-04). | View-as supplier owner, open a document → `actorId` = owner. | Actor = `ctx.impersonation?.staff.user.id`, add `metadata.impersonationId` (all GET audit writes). |
| S6 | should-fix | `docs/TRACEABILITY.md` M1 rows | Rows are Done though their evidence cites the failing J3/J4 journey; the B1 fix has no recorded run; WF-062 in_progress. | — | Re-run journey and `verify.sh M1` on the fixed commit; update evidence. |
| S7 | should-fix | `docs/BUSINESS_RULES.md` (Tests column for BR-SUP/VER/PRD/CAT/IMP/ADM) | Every M1 rule still says `todo` in Tests though API tests exist. | — | Fill in test names. |
| N1 | nit | `dashboard.tsx:193`; `verification-center.tsx:174` | "In review" vs spec "In Review". | — | Fixed in `d80728b`. |
| N2 | nit | `apps/web/src/server/session.ts:15` | Server code imports from `@/components/shell/workspace-home`. | — | Move `withRoleHomes` to a shared/server module. |
| N3 | nit | `docs/BUSINESS_RULES.md` (BR-VER-22/23, BR-CAT-07, BR-IMP-05, BR-ADM-12/14) | Proposed rules enforced with no flag under a "strictest reading" policy that isn't in DECISIONS.md. | — | Founder to confirm the policy as a DECISIONS entry. |

REVIEW: BLOCKING=2 SHOULD_FIX=7

BLOCKING=2
