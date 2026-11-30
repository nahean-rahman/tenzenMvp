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

---

## Round 2: M1 re-review (reviewer): R1, R2, S1–S5, N2 and security M-1..M-4, L-2, L-6b

**Result:** one blocking problem is left. R2 is only partly fixed: a product image uploaded in the product form (WF-040/041) still shows as a broken image. Everything else in scope is fixed, and the tests that changed changed for real behaviour changes.

Branch `m1-supply`. HEAD is now `661494f`, which only adds documentation on top of `904911a` (`docs/BUSINESS_RULES.md`, S7, excluded). Diff checked: `2d34f9d..904911a`. S6, S7 and N3 were excluded as you asked.

## What I ran in this session
| Command | Result |
|---|---|
| `pnpm test:api tests/api/review-m1-fixes.api.test.ts` | 1 file, **15/15 passed** |
| `pnpm test:api` (full API suite, throwaway database) | **44 files, 374 tests passed** |
| `pnpm test:unit` | **41 files, 417 tests passed** |
| Playwright | **Not run.** It needs a production build of the app; `verify.sh M1` has to cover it. |

## Original findings
| ID | Status | Evidence |
|---|---|---|
| R1 (BR-VER-08 bypass) | **Fixed** | The hold now depends on whether the company was ever verified (`supplier-company.ts`, `everVerified`: level above Unverified, or an approved case, or a case with a granted level). The re-review opens on the approved case, reuses a Not Started case, or creates a new case after a rejected one. The onboarding legal step is locked too. Approving a re-review keeps the level. The new machine moves (`not_started→in_review`, `reject_re_review`) are permission-gated and go through `transition()`, which writes the audit row. Covered by tests: reject then edit again (flag off and flag on), and the ASUP-05 manual upgrade. A side effect is reported as NF-2. |
| R2 (images 404 for non-public owners) | **Partially fixed** | `servingUrls` and `canReadAttachedEntity` now cover Product, ProductRevision, ModerationAppeal and SupplierCompany. The product, moderation and company responses return the authorised `/api/v1/uploads/<id>/content` path unless the file is public. API tests and a new e2e test check the images load. **But the product form still builds the public URL itself**, so newly uploaded images break (NF-1). |
| S1 (renewal dead end) | Fixed as a flagged proposal | `FF_VERIFICATION_DOCUMENT_RENEWAL` is off. B-57 and BR-VER-26 are logged as `proposed`. Tests cover flag on and flag off. With the flag off the old dead end is still there, which is acceptable under the CLAUDE.md blocker procedure. |
| S2 (no notification, stale assignee and time) | **Fixed** | `openReReview` clears the assignee, sets `submittedAt` to now and notifies Verification (`verification.case_reopened`). The audit row records the assignee before and after. |
| S3 (appeal attachments) | **Fixed** | Files are attached to the appeal only if unattached and only after checking they belong to the caller's company (`product-moderation.ts:526-540`). They are returned in the appeal response, and the read check allows moderators and the supplier. |
| S4 (suspended supplier can appeal) | **Fixed** | `assertSupplierMaySubmit` runs before the appeal is created. Tested (403). |
| S5 (impersonation audit names the target) | **Fixed** | `requestActor`, `actorOf` and `auditMetadata` (`audit.ts:139-182`) name the staff member and add `impersonatorId`, `impersonationId` and `viewingAsUserId`. Used for `upload.accessed`, `upload.deleted` and the workspace switch. Other direct `writeAudit` calls are writes, which `route.ts:171` already blocks during impersonation. |
| N2 (server imports from components) | **Fixed** | `withRoleHomes` moved to `@/lib/workspace-home`. No `@/components` imports remain under `apps/web/src/server`. |
| M-1 (revision files public before moderation) | **Fixed** | Revision files are attached to the ProductRevision, moved to the product on approval and released on rejection. Tested: the public file route returns 404 for a revision-only image. A related gap that existed before is reported as NF-3. |
| M-2 | **Fixed** | Same change as S5. Tested. |
| M-3 (file swapped during review) | **Fixed** | Replacing a document (VER-03) returns 409 `case_in_review` while the case is submitted, in review, resubmitted or escalated. Info Requested is still allowed, so the request-info flow keeps working. The document decision (VCASE-05) carries `uploadId` and returns 409 `stale_version` on a mismatch; the WF-086 client sends it (`case-actions.tsx:136`). |
| M-4 (test-support can touch seed users) | **Fixed** | Fixture namespaces must start with `ns-` (`TEST_FIXTURE_NAMESPACE_RE`). Fixture addresses must have the shape `<role>.ns-…@example.test`, checked in TSUP-01/02/05, and `resetNamespace` filters on the namespace. A unit test checks the real seed addresses against this rule. The e2e harness uses `ns-` names. |
| L-2 (Finance sees too much bank data) | **Fixed** | Staff get `{ bankName, last4, updatedAt }`. Tested. There is a small contract issue (NF-7). |
| L-6b (orphan files after reset) | **Fixed** | Stored files are removed after the commit. Tested with the local storage driver. |

## Tests that changed: all legitimate
- **Moderation, journey and console e2e:** they follow the new no-default decision radios (UX-4) and add focus checks (A11Y-03/08). Nothing was loosened. The `1 / 4` assertion became a regex because the position text now also carries an announcement.
- **`records.spec`, `product-form.spec` and the `ConflictBanner` unit test:** they now look for `role="region"` instead of `role="alert"` (A11Y-14), and they also assert that `alert` is absent.
- **`document-checklist.test`:** "needs action" went from 3 to 2 because an optional document nobody uploaded no longer counts as a task. New cases were added.
- **`supplier-company.api`:** a pending company's logo now uses the authorised path, and the test also checks that the company gets the public URL once it is active.
- **`test-support.api`:** it uses fixture-shaped addresses and adds negative tests for seed-shaped addresses.
- **Flag counts:** 55 → 57, with both new flags checked to be off.
- **Skips and gate scripts:** the only new `test.skip` calls are `REMOTE` guards. There is no `.only` and no change to `scripts/`. The new ESLint `no-restricted-syntax` block does not override any earlier rule.

## New findings
| ID | Severity | File:line | Problem | How to reproduce | Fix |
|---|---|---|---|---|---|
| NF-1 | **blocking** (rest of R2) | `apps/web/src/components/supplier/products/product-form.tsx:947`; fallback in `product-form-model.ts:163` | An image uploaded in the WF-040/041 form gets `url: /api/v1/files/<id>`. The public file route (`findPublicFile`, `uploads.ts:462-468`) serves only files that are attached and whose owner is public, so a freshly uploaded file returns 404. The gallery thumbnails (`media-gallery-editor.tsx:220`, `src={item.url}`) and the listing preview show broken images until the page reloads from the server. No e2e test checks that form images load. | Supplier → `/supplier/products/new` → step 3 → upload a JPG. The `<img>` has `naturalWidth` 0 and `GET /api/v1/files/<id>` returns 404. | Use `/api/v1/uploads/${uploadId}/content`; the authorised route lets the uploader read their own file. Change the fallback the same way. Add a `naturalWidth > 0` check to `@WF-040` and `@WF-041`. |
| NF-2 | should-fix | `apps/web/src/server/services/supplier-company.ts:665-673` | For a company that has ever been verified, the onboarding `legal_bank` step returns 409 `locked` on any legal difference. The fix names this case itself ("verified before finishing registration (ASUP-05)"). Such a supplier can never save `legal_bank`, so `onboardingStep` never advances and registration can't complete (SONB-04 needs company and `legal_bank`). Edits made in the profile are held and never reach the onboarding comparison. ASUP-05 (`admin-suppliers.ts:289`) has no registration check. | Supplier still on the `legal_bank` step with approved documents → ASUP-05 sets Verified → save `legal_bank` with the legal details → 409, and registration is stuck. | For a company that was ever verified, send the step's legal changes through `openReReview` (held) and still advance `onboardingStep`, or refuse ASUP-05 upgrades before registration is complete. Add an API test. |
| NF-3 | should-fix (security, related to M-1; the gap existed before this diff) | `apps/web/src/server/services/products.ts:288-312` (`writeChildren` / `attachFiles` only attach); `products.ts:1185` | (a) When an approved revision removes an image or document, the old file stays attached to the live product, so the public file route keeps serving it, even though the comment says attachments are kept "in step". (b) Archiving a product with an open revision deletes the revision row but leaves its files attached to the deleted revision. Those files stay "attached" forever and can't be reused or deleted. | Approved product → revision drops image X → moderator approves → anonymous `GET /api/v1/files/X` → 200. | In `writeState`, release `Product`-attached files the new state no longer uses. Call `releaseRevisionFiles` before deleting the revision. Add a test. |
| NF-4 | nit | `verification-review.ts` (`rejectVerificationCase`, non-restore branch) | With `FF_VERIFICATION_REREVIEW_RESTORE` off, rejecting a re-review sends "Verification was not approved" although the company keeps its Verified level. That misleads the supplier. | Reject a re-review with the flag off and read the notification. | Use re-review wording whenever `discarded.length > 0`. |
| NF-5 | nit | `verification-review.ts` (`approveVerificationCase`) | On a re-review the company level isn't changed, but the notification says "Your company is now <body.level>". If ASUP-05 changed the level after the original approval, the reopened case's `levelRequested` is stale. The message is then wrong, and the document check runs against the old level. | Approved at Verified → ASUP-05 downgrade → legal edit → approve. | Base the re-review message and `missingForLevel` on the current level. |
| NF-6 | nit | `apps/web/src/components/supplier/dashboard.tsx` (UX-9) | The "Provide N required verification documents" task is built in the browser. The server's task list doesn't include it. | — | Have the server return the task. |
| NF-7 | nit | `docs/api/openapi.yaml:18243`, `:20488` | The staff supplier detail still points `bankAccount` at `BankAccountMasked`, whose required fields include `accountName` and `branchName`. Only the description mentions `StaffBankAccountSummary`, so the contract and the response disagree. | — | Give the admin response its own schema that uses `StaffBankAccountSummary`. |

REVIEW: BLOCKING=1 SHOULD_FIX=2

BLOCKING=1
