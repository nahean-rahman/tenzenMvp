# M1 UX review (ux-reviewer)

Scope: the 27 M1 screens in `docs/reviews/M1/scope.md` §1, checked against `design/wireframes/WF-*.dc.html`, spec 02, 08, 10 and 13, and `docs/DECISIONS.md`. Saved by the CTO from the reviewer's read-only output.

**Excluded as instructed** (fixed elsewhere):
- the WF-042 image-reference step and import warnings (QA S1/S2)
- the WF-039 comment labels (QA S3)
- non-public images (reviewer R2)

**Method:**
- HEAD `304486b` ran in a throwaway worktree on a fresh seeded database.
- Signed in as the seeded supplier owner, and as Super Admin and Verification staff with 2FA.
- Took full-page screenshots at 375, 768 and 1280 of every M1 route, and rendered the wireframes (structure and copy only).

**Global checks that passed:**
- Every route returns 200 for its role, with no horizontal scroll at 375, 768 or 1280.
- Status labels come from one map that matches spec 08.
- No placeholder text; dates show as `24 Nov 2026`.
- Primary buttons use the ink-on-orange variant.
- Empty, error and denied states exist in every module.

## Findings

| ID | Severity | WF-ID | Route | Problem | Expected | Fix |
|---|---|---|---|---|---|---|
| UX-1 | **blocking** | WF-038 | `/supplier/products` | At 375 a Rejected product's mobile card puts the rejection reason beside the title. The name gets about 1 character of width and renders one letter per line, so the card is about 900 px tall. | Readable at 375 (spec 10, spec 13 Definition of Done). | Badge and reason on their own row under the title; title `min-w-0 flex-1`; clamp the reason to 2 lines. Test at 375 that the title is at least 120 px wide. |
| UX-2 | should-fix | WF-035, 039, 085, 062, 034, 064, 061, 060, 090, 042 | many | `sm:` classes do nothing: `theme.css` defines only md, lg and xl breakpoints. Figure cards and filters stack at desktop. | Spec 02 §6 breakpoints 768 / 1200 / 1440. | Replace `sm:` with `md:`, also in shared `file-upload.tsx` and `buyer-onboarding-form.tsx`. Add a guard against `sm:`. |
| UX-3 | should-fix | WF-061 | `/admin/suppliers` | At 1280 Risk flags, Status and Open are off-screen; the Supplier column wraps to 3–5 lines. | All WF-061 columns visible on desktop. | Merge or narrow columns, give the name a minimum width, make the action column sticky. |
| UX-4 | should-fix | WF-064 | `/admin/moderation/:id` | The Decision select defaults to Approve, so one click publishes, even with a High flag still open. | Separate deliberate actions: Request Changes, Reject Listing, Approve. | Three buttons or radios with no default; warn or confirm on Approve while a flag is open. |
| UX-5 | should-fix | WF-036 | `/supplier/company` | Seeded suppliers show blank required Primary category and Workers fields: the seed uses category slugs and employee ranges outside `EMPLOYEE_RANGES`. | Seed data loads in the screens. | Seed maps slugs to ids and uses valid ranges; add a seed self-check. |
| UX-6 | should-fix | WF-039 | `/supplier/products/:id` | Three orange primary buttons in one view. "Submit for Review" is offered while images are missing. | One primary per region (spec 02). | One orange "Fix and Resubmit"; others outline; disable Submit with the reason while incomplete. |
| UX-7 | should-fix | WF-062 / WF-086 | `/admin/verification/:caseId` | One long column, with Decision about 2,400 px down. The seeded PDF preview was blank. | Viewer beside the checklist and decision. | Two-pane grid at lg/xl with a sticky right column; show "Preview unavailable, Download" instead of a blank area. |
| UX-8 | nit | WF-038 | `/supplier/products` | At 1280 names wrap to 4 lines, price ranges break, and the table scrolls internally (`max-h-[560px]`). | One-line names and prices. | Minimum width for the name; `whitespace-nowrap` on prices; drop the max height. |
| UX-9 | nit | WF-035 | `/supplier` | "1 quotations", "1 shipments". "All caught up" while required documents are missing. | Correct copy; document tasks shown. | Pluralise; add missing or expiring documents as tasks. |
| UX-10 | nit | WF-034 | `/supplier/verification` | The counts include optional documents. "2 of 3 levels" sits next to a 4-step ladder. "View" has a download icon. The current level is orange. | Required documents only; orange only for actions. | Fix the counts and wording; eye icon; neutral or teal for the current level. |
| UX-11 | nit | WF-085 | `/admin/verification` | "Info requested" vs "Info Requested"; level names inconsistent; orange "Review" on every row. | Spec 08 labels. | Shared labels; outline buttons on rows. |
| UX-12 | nit | WF-036 | `/supplier/company` | No "Preview Public Profile" action. Date inputs show US format above the correct hint. | As in the wireframe. | Add the link (disabled with the reason while pending). |
| UX-13 | nit | WF-037 | `/supplier/settings/team` | Owner not listed first; long emails break mid-word. | Owner first. | Sort; truncate with a tooltip. |
| UX-14 | nit | WF-063 | `/admin/moderation` | Mobile card has no status badge; flag badge reads "None". | Priority and status shown. | Add the status; hide a zero flag count. |
| UX-15 | nit | WF-039 / WF-043 | detail / appeal | History order differs between the two screens. | Consistent order. | Newest first on both. |
| UX-16 | nit | WF-059 | `/admin/users` | Staff 2FA shows "Off"; no display IDs. | 2FA mandatory; ID under the name. | Show "Not enrolled" in warning tone; add the ID line (B-33). |
| UX-17 | nit | WF-062 | `/admin/verification/:caseId` | The route doesn't accept a `VC-…` display ID. | Consistent display-ID URLs. | Accept the display ID or redirect to the UUID URL. |
| UX-18 | nit | WF-062 | `/admin/verification/:caseId` | "Audit Trail", "Full Review" and "Queue Detail" are nouns. | Verb-first buttons. | "View Audit Trail", "Open Full Review", "Open Queue Detail". |
| UX-19 | nit | WF-087 | `/supplier/verification/resubmit` | The empty state still shows "Fix the items below". | Subtitle matches the state. | Hide or change the subtitle. |
| UX-20 | nit | WF-064 | `/admin/moderation/:id` | "Mark Actioned" is a bare text button. | Spec 02 variants. | Outline variant. |

**Coverage:**
- Looked at in detail: WF-034, 035, 036, 037, 038, 039, 043, 059, 061, 062, 063, 064, 085 and 087.
- Checked only for heading, status and overflow: WF-040, 041, 042, 060, 065, 066, 088, 089 and 090.
- Registration steps WF-031–033: covered by QA's tests only.

UX: BLOCKING=1 SHOULD_FIX=6

BLOCKING=1
