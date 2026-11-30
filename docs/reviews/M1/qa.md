# M1 QA report

Agent: qa · Date: 30 Nov 2026 · Branch: `m1-supply` · Tasks: T1-31, T1-32, T1-33.
Tested code: `e14d99b` (includes the backend BR-PRD-18 CSV-import change d86b14b/e14d99b), plus the QA test commits listed below. Exploratory work also ran on `37e26e3` (the app code differs only in PRD-12..14).

## Method
- **Clean worktrees.** Builds and runs used detached git worktrees of the tested commit, with the current `e2e/` copied in, so the evidence matches the commit and nothing touched the main tree's `.next`. Every run used its own throwaway database from `scripts/with-db.mjs` (migrated, then seeded). The app ran with `next start` on a spare port (3201–3222), `APP_ENV=test`.
- **Local runs** use a QA-only Playwright config that never left the worktree: the same five projects (375, 390, 768, 1280, 1440), with the app already started on the spare port. `PLAYWRIGHT_BASE_URL` stays unset, so the DB-backed tests run in full.
- **Remote simulation** follows the brief: the built app on a spare port, then `env -u DATABASE_URL PLAYWRIGHT_BASE_URL=http://localhost:<port> pnpm exec playwright test` with the repo config.
- **Roles exercised** through the real UI and API:
  - supplier owner, manager, sales, finance, viewer and logistics; a second supplier company
  - buyer; signed-out visitor
  - all seven staff roles: Super Admin, Verification, Moderator, Operations, Finance, Disputes, Support
  - a password-only staff session (no 2FA)
- **Exploratory probes** (worktree only, not committed) covered:
  - self-suspension and suspension of a user with a live session
  - rich-text XSS in the product description and company "about"
  - oversize uploads and a spoofed PNG
  - negative numbers
  - removing the last Owner

  Results: self-suspension is refused (409 `self_action`). A suspended user's live session gets 401 and is sent to sign-in. Script, `onerror` and `javascript:` are stripped and nothing executes on the page. A 25 MB document and an 11 MB image are refused at intent (422). The spoofed PNG fails `content_mismatch` (422). Negative MOQ and lead time return 422. Removing the last Owner returns 409.
- **Environment note.** During this session, `next-server` processes on this machine were killed from outside my runs: an orphaned server on :3100 with a dead DB, and several of my servers mid-run. Affected runs were re-run (`--last-failed` in the same output directory). Only the re-run results are counted below.

## Tests added or changed (all tagged)
| File | What | Tags |
|---|---|---|
| `e2e/journeys/m1-supply.spec.ts` + `e2e/journeys/harness.ts` | **T1-33 cross-role journey**, real UI, four sessions. Steps: supplier sign-up with email OTP from the outbox → 3-step registration with documents → submit → Verification starts review and requests info on Ownership → supplier resubmits → Verification starts review again, approves 4 documents and the level → audit trail → supplier adds a product and submits → Moderator requests changes → supplier fixes and resubmits → Moderator approves → Super Admin suspends a buyer (sign-in then refused) and adds, renames and archives a category. Ends with audit-row checks. Runs at 375/768/1280. Remotely it runs through TSUP-01..05 when `TEST_SUPPORT_SECRET` is in the runner environment, otherwise it skips | `@J3 @J4` + WF-132, 031–035, 038–041, 059, 062–065, 085–088 |
| `e2e/security/m1-permission-matrix.spec.ts` | **Permission matrix.** Each of the 7 staff roles × 12 M1 admin pages + list/detail APIs, against ROLES_AND_PERMISSIONS. Write APIs (AUSR-03/07/09, ASUP-03/07, VCASE assign/request-info, MOD-02, ACAT-02, HS-02, FLAG-02) for every role without the key → 403. Buyer and supplier on every M1 admin page and API → denied/403. Visitor → 401. Password-only Super Admin → held at 2FA on every page, API 403 `two_factor_required`. Supplier role limits (VER-05, TEAM-02, SUP-03/04, PRD-02/06, VER-02, SUP-02) for manager, sales, finance, viewer and logistics. Another supplier's product, history, document and team member → 404 with no change | WF-034, 036–039, 041, 042, 057, 059–066, 085, 086, 088, 090 |
| `e2e/supplier/states.spec.ts` | Skeleton → error with reference → Try Again for WF-036, 039, 041, 043, 087. Read-only on the seed, so it also runs remotely | WF-036, 039, 041, 043, 087 |
| `e2e/verification/states.spec.ts` | Error with reference → Try Again for the verification queue, case, review and audit trail | WF-085, 062, 086, 088 |
| `e2e/supplier/product-import-appeal.spec.ts` (changed, CTO request) | WF-042 journey updated to BR-PRD-18: a valid row needs description, lead time and 3 image upload ids, and valid rows land in Pending Review. A row with no images is reported on `images`. New: an unverified company gets 403 at import (BR-PRD-17). This is a legitimate behaviour change, explained in the commit | WF-042 |

TESTS_ADDED = 21 test cases:
- 1 journey
- 13 matrix cases
- 5 supplier state cases
- 1 verification state case
- 1 WF-042 unverified-import case

The WF-042 journey was rewritten, not added.

## Results (all run in this session)
| Run | Commit | Result |
|---|---|---|
| Baseline, full suite, local (before my tests) | 37e26e3 | 1311 passed, 6 failed, 98 skipped. The 6 were trace-file ENOENT errors caused by my own concurrent run sharing `test-results`. All passed when re-run; runs were isolated after that |
| `e2e/supplier/product-import-appeal.spec.ts`, 5 widths | e14d99b | 35 passed, 0 failed |
| `e2e/security/m1-permission-matrix.spec.ts` (1280) | 37e26e3 | 14 passed, 0 failed |
| Matrix + supplier and verification states (375 + 1280) | 37e26e3 | 25 passed, 1 failed (matrix test bug: wrong team field name, fixed before commit; the matrix then passed 14/14) |
| Full suite, local, 5 widths, all milestones | e14d99b + QA specs | **1366 passed, 3 failed, 156 skipped**. Two passes: 1148 passed, then the 218 hit by the external server kill all passed on re-run. The 3 failures are the J3/J4 journey (an old copy of the file in that run); see the journey row below |
| J3/J4 journey, current file, unpatched (375, 768, 1280) | e14d99b + fc24ab3 | **0 passed, 3 failed**: all stop at `waiting for getByTestId('assign-me')` after the resubmission (B1) |
| J3/J4 journey with only the B1 step done through the API (VCASE assign), worktree-only | 37e26e3 | **passed at 375, 768 and 1280**. Every other step of the journey works end to end through the UI |
| Remote simulation (no DATABASE_URL, no TSUP secret), 5 widths | e14d99b + fc24ab3 | **802 passed, 0 failed, 723 skipped** (DB/fixture tests and the journey skip via `e2e/remote.ts` / the harness) |
| Remote simulation with an ephemeral TEST_SUPPORT_SECRET (TSUP harness): journey with the B1 step via API, 1280 | 37e26e3 | 1 passed (8.6 s): the journey harness works against a deployed-style app |
| `./scripts/verify.sh M1` (1st) | fc24ab3 | FAIL. lint, typecheck, unit (414), migrations, api (357), docs (44) pass. e2e: 1304 passed, 50 failed, 156 skipped. Traceability: 49/50 screens done (WF-062). 47 of the 50 failures were a **test-helper bug**: `originHeader()` read `PLAYWRIGHT_BASE_URL ?? …`, and verify.sh exports it as `""`, so `new URL("")` threw. Fixed in `9bb9a41` (no assertion changed). The other 3 are the journey at B1 |
| `./scripts/verify.sh M1` (2nd) | 9bb9a41 | **VERIFY M1: FAIL (2 failed: e2e traceability)**. lint, typecheck, unit 414/414, migrations, api 357/357, docs (44) pass. e2e: **1351 passed, 3 failed, 156 skipped**. The 3 failures are the J3/J4 journey at 375/768/1280, each `waiting for getByTestId('assign-me')` (B1). Traceability: `TRACE M1: FAIL (screens 49/50 done, APIs 146/146 done)`, with WF-062 in_progress because of B1. Both gates turn green once B1 is fixed and WF-062 is re-verified |

## State coverage (spec 10) per M1 screen
Before this run, these screens had no error/loading-state test: WF-036, 039, 040/041, 042, 043, 087, 089 and the verification console (085, 062, 086, 088). The new state specs now cover 036, 039, 041 (the edit form, the same component as 040), 043, 087, 085, 062, 086 and 088.

Remaining gaps, reported rather than tested:
- **WF-040** (new product): no data-load error test. The form loads only categories, and CAT-01 failure handling is shared with WF-041.
- **WF-042**: an upload/validation server error (5xx) is not tested; only the whole-file failure is.
- **WF-089**: a server-rendered public page, so no client error state applies. The error boundary is WF-123.
- **WF-031–033**: registration loading skeleton is not tested. Server errors are tested ("server errors keep the form and show a reference").

Empty, denied and success states are covered for every M1 screen. The denied states are now systematic in the matrix.

## Defects
| ID | Severity | WF-ID | Role | Steps | Expected | Actual |
|---|---|---|---|---|---|---|
| B1 | **blocking** | WF-062 (affects WF-086, WF-087, J3) | Verification | 1. Supplier submits. 2. A Verification officer opens the case, clicks **Start Review** (case is assigned to them) and **Request more information**. 3. Supplier resubmits on WF-087. 4. The same officer reopens the case: status **Resubmitted** | The assignee can start the review again (Resubmitted → In Review), then approve or reject | No "Start Review" button: `case-actions.tsx` hides `assign-me` when the case is already the viewer's (`mine`). The server only allows approve/reject/request_info from `in_review`, so the officer is stuck with notes and reassign-to-someone-else. The server's VCASE assign does move resubmitted → in_review for the same user (proved by the API workaround). Fix (frontend): show Start Review when `isNew` even if `mine`, or start the review automatically. Covered by `e2e/journeys/m1-supply.spec.ts`, which fails at this step |
| S1 | should-fix | WF-042 | supplier owner/manager | Open Bulk Product Upload and read the instructions; try to fill the new `images` column | A supplier can get the image references the column needs (e.g. a media picker, an upload step in the import flow, or image URLs) | The column needs product_image **upload ids** (or `/api/v1/files/<id>` links). No screen shows or lists upload ids, so a real supplier can't produce a valid row and the import is unusable outside tests (UX finding, CTO asked) |
| S2 | should-fix | WF-042 | supplier owner/manager | Upload a CSV with an unknown column, or with errors on a named product | Warnings (e.g. unknown column ignored) and the product name of each error row are shown | PRD-12/13 now return `warnings[]` and `errors[].product`, but the `ProductImport` type in `apps/web/src/components/supplier/api.ts` and the screen ignore both. Frontend change (app code, outside the QA lane; CTO offered it to QA, declined per QA rules) |
| S3 | should-fix | WF-039 | supplier owner | A moderator requests changes with a field comment; the supplier opens the product | Field comments use the field labels the moderator saw ("Description") | The Moderation Decision card prints raw API keys (`description: …`); `product-detail.tsx` renders `{k}:`. The admin side maps labels with `FIELD_LABEL` |
| N1 | nit (docs) | WF-090 | moderator | Compare docs: TRACEABILITY Roles and scope.md §1 say "moderator (view)" | Docs match ROLES_AND_PERMISSIONS (`admin.settings.verification` = Super Admin, Verification) | Code and tests deny the Moderator (correct per the permission key); the two docs say view. product-analyst to fix the Roles column |

Not defects (verified):
- server-side authorization for every M1 page and key API, with every role (matrix: 0 gaps)
- tenant isolation (404, no change)
- 2FA hold
- suspension revokes sessions
- rich-text sanitising
- upload type and size limits
- last-Owner guard
- self-suspend guard

## Traceability
- Rows set to **Done**: every M1 screen whose tagged tests passed in this run, except WF-062. WF-062 stays `in_progress` because of B1 ("every action on the screen works end to end" fails).
- The journey is red until B1 is fixed, so `verify.sh M1` fails on e2e. That is the intended signal.

QA: BLOCKING=1 SHOULD_FIX=3 TESTS_ADDED=21

BLOCKING=1

---

## Re-test after fixes (30 Nov 2026)

| ID | Fix | Re-test evidence | Status |
|---|---|---|---|
| B1 (blocking) | `2d34f9d`: the assignee sees Start Review on a resubmitted case | `pnpm e2e e2e/journeys/m1-supply.spec.ts e2e/verification` at `2d34f9d`: 56 passed / 0 failed. `./scripts/verify.sh M1` at `42860cc`: **PASS** (8 checks; e2e 1435 passed / 0 failed / 195 skipped), including the J3/J4 journey at every width. WF-062 is Done in TRACEABILITY. | **closed** |
| S1 | `16cce9e`: image upload step with copyable references (WF-042) | e2e `@WF-042` journey (upload → references → CSV import → Pending Review), passing in the `42860cc` gate | closed |
| S2 | `16cce9e`: import warnings and product names | same `@WF-042` journey | closed |
| S3 | `29056be`: field labels on moderator comments (WF-039) | `@WF-039` labelled-comments test, passing in the `42860cc` gate | closed |
| N1 | `2789dd9`: WF-090 roles in docs match ROLES_AND_PERMISSIONS | docs | closed |

Later rule tests (`1c49f42`) found five defects:
- **BR-PRD-16 queue target:** fixed in `6e9e2e9`.
- **BR-PRD-04 image size:** fixed in `d3b8fd5`.
- **BR-ADM-09:** escalated as B-55.
- **BR-PRD-04 video upload:** open under B-42.
- **BR-VER-14 badge:** coverage gap only, no defect.

None of them blocks.

QA: BLOCKING=0 SHOULD_FIX=0 (after re-test)

BLOCKING=0
