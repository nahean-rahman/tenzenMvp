# Known issues
Owner: qa / tech-writer. Last synced 30 Nov 2026 on `m1-supply` (M1 Supply side, before merge into `develop`), from the M1 review reports in `docs/reviews/M1/` and `docs/BLOCKERS.md`. None of these issues blocks M1: every M1 review report ends with `BLOCKING=0`, and the security report with `CRITICAL=0 HIGH=0`.

Findings that were fixed during the M1 review rounds are not listed here; see the fix commits named in each report.

## Open findings
| ID | Description | Severity | WF/API | Workaround | Planned fix |
|---|---|---|---|---|---|
| UX-34 | In table view, some admin tables are wider than their box and scroll horizontally inside it. Edge columns and row actions are hidden until scrolled: WF-085 queue and WF-061 suppliers at 1440 px, WF-059 users and WF-090 flag rules at 1280 px. | should-fix | WF-059, WF-061, WF-085, WF-090 | Scroll the table box sideways (it is a focusable scroll region), or narrow the window so the card list shows. | Use a wider `tableFrom`, hide lower-value columns by default and give key columns a minimum width. Add width checks at 1280 and 1440 to e2e (ux-reviewer round 3). |
| UX-35 | The seeded placeholder product images cut the "SAMPLE IMAGE n/3" label at both edges. | nit | WF-038, WF-039, WF-064 | None needed (fictional seed images). | Size the label from the text width in `packages/db/seed/product-images.ts`. |
| UX-36 | At 768 px the case page's Decision panel comes after the document viewer, about 2,100 px down. | nit | WF-062, WF-086 | Scroll down to the Decision panel. | Put the Decision card first below `@3xl`. |
| UX-37 | Top-level categories show "0 products" while their sub-categories hold products. | nit | WF-065 | Expand the category to see its children's counts. | Show the total including sub-categories, or label it "direct products". |
| UX-38 | The "Data match" table scrolls horizontally inside its card at 375 and 768 px. | nit | WF-086 | Scroll the table. | Stack it into label/value rows when narrow. |
| UX-17 | `/admin/verification/:caseId` does not accept a `VC-…` display ID. | nit (skipped by decision) | WF-062 | Open cases from the queue, which links by id. | Not planned. |
| A11Y-09 | "View <document>" and the Queue Overview buttons change content elsewhere on the page without moving focus or announcing it. | nit | WF-062, WF-085, WF-086 | None. | Focus the viewer title or the activated tab, or announce the change. |
| A11Y-10 | Some text buttons, tab triggers and small links are under 44 px at 375 px (spacing keeps them at least 24 px, so this is not an AA failure). | nit | WF-059, WF-063, WF-064, WF-085 | None. | Add `max-md:min-h-11` / `max-md:min-w-11`. |
| A11Y-13 | Search, Category and Sort on the product list have `aria-label` but no visible label. | nit | WF-038 | None (screen readers announce the labels). | Add visible labels through `FormField`. |
| Security L-1 | Replacing payout bank details (SUP-04) needs no re-authentication and notifies no one. This becomes a business-email-compromise risk once M5 payouts exist. | low | SUP-04 | Bank changes are limited to Owner and Finance and are audit-logged with the last 4 digits. | B-58: notify Owner and Finance on every change (planned flag `FF_BANK_CHANGE_ALERTS`, not built), with optional step-up re-authentication. Settle before M5. |
| Security L-3 | Company membership grants read access to all of the company's private uploads, whatever their purpose. This is harmless in M1. | low | UPL-04, UPL-05 | — | Require the purpose's view permission for company-match access before finance and dispute uploads exist (M4–M5). |
| Security L-4 | The invitation token is in the URL path (`/auth/invite/[token]`), so it can end up in logs and history. It is 256-bit, single-use and expires after 7 days. | low | TEAM-06, TEAM-08, TEAM-09 | The page sets `referrer: no-referrer` and sends the token to the API in a POST body. | Move the token to the URL fragment. |
| Security L-5 | There is no per-company invite cap, so a company could send many Tenzen-branded invitation emails. | low | TEAM-02, TEAM-07 | Staging email goes to the outbox or the sandbox (B-45), so nothing reaches real addresses. | Per-company daily cap and per-recipient de-duplication before live email. |
| Security L-6a | Public files stay CDN-cached for up to 1 hour after they are detached (for example an archived product image). | low | UPL-09 | — | Shorter `s-maxage` or a purge on detach. |
| Reviewer NF-8 | A company set to Verified before it saved the `legal_bank` step and that then changes its legal name gets 409 `locked` for its first-time legal values until the re-review is decided. | edge case | SONB-03, SUP-02 | Verification decides the re-review; registration then completes. | Fix committed in `587c370` (only real legal changes are refused; `heldForReview` notice), not yet re-reviewed. The remaining edge is logged in B-56 (proposed default: keep). |
| — | Uploads are not scanned for viruses. | known limitation | UPL-01, UPL-02 | Type and size checks (D-25 J5); images are re-encoded, and other files download as attachments. | Not planned for V1. |

## Founder items that limit staging
| Blocker | Effect today |
|---|---|
| B-54 | `TEST_SUPPORT_SECRET`, `STAGING_TEST_SUPPORT_SECRET` and `STAGING_CRON_SECRET` are not set yet. Until the founder re-runs `scripts/ops/staging-secrets.sh`, remote e2e against staging skips its database and fixture tests and `staging-cron.yml` skips. `.env.example` lacks the names `BANK_DETAILS_ENCRYPTION_KEY` and `TEST_SUPPORT_SECRET`. |
| B-45 | Staging email is in Resend test mode / outbox. |
| B-55 | Several proposed rules (BR-VER-22/23, BR-CAT-07, BR-IMP-05, BR-ADM-12/14) are enforced without a flag under a "strictest reading" policy that still needs founder confirmation. BR-ADM-09 (licence format) is checked in the forms only. |
| B-49 … B-53, B-56, B-57, B-59 | Proposed M1 defaults. Most sit behind flags that are off; see `docs/BLOCKERS.md`. |

## Earlier milestones
The M0 QA findings QA-01 to QA-07 are in `docs/reviews/M0/qa.md`. This sync did not re-check their status.
